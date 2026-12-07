import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function viewerEntry(): Plugin {
  return {
    name: "vispaper-viewer-entry",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html
          .replace(/<script\s+defer\s+src=["']\.\/viewer\.js["']><\/script>/, '<script type="module" src="/src/viewer.ts"></script>')
          .replace(/<link\s+rel=["']stylesheet["']\s+href=["']\.\/styles\.css["']\s*\/?\s*>/, '<link rel="stylesheet" href="/src/styles.css"><link rel="stylesheet" href="/viewer/styles.css">');
      },
    },
    configureServer(server) {
      let generatedDemo: Promise<Buffer> | undefined;
      const demo = async (): Promise<Buffer> => {
        try { return await readFile(resolve(server.config.root, "dist/viewer/demo.json")); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        // A clean checkout has no dist assets. Only the explicit fictional fixture
        // is generated here; no user report, Python process or model is involved.
        generatedDemo ??= (async () => {
          const directory = await mkdtemp(join(tmpdir(), "vispaper-vite-demo-"));
          try {
            const { createComponentsDemo } = await server.ssrLoadModule("/src/components-demo.ts");
            await createComponentsDemo(directory, "json");
            return await readFile(join(directory, "report.portable.json"));
          } finally { await rm(directory, { recursive: true, force: true }); }
        })();
        return generatedDemo;
      };
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (url.pathname === "/viewer/demo.json") {
          if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD" }); response.end(); return;
          }
          void demo().then(data => {
            response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": data.length, "Cache-Control": "no-store" });
            response.end(request.method === "HEAD" ? undefined : data);
          }).catch(error => {
            server.config.logger.error(`Could not prepare the fictional viewer demo: ${String(error)}`);
            response.writeHead(500, { "Content-Type": "application/json; charset=utf-8" }); response.end(JSON.stringify({ error: "Could not prepare the fictional viewer demo" }));
          });
          return;
        }
        if (url.pathname !== "/") { next(); return; }
        response.writeHead(302, { Location: `/viewer/${url.search}` }); response.end();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [viewerEntry(), react()],
  server: { host: "127.0.0.1", open: "/viewer/" },
  preview: { host: "127.0.0.1" },
  build: {
    outDir: resolve("dist/viewer"), emptyOutDir: true, target: "es2022", cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: {
      input: resolve("viewer/index.html"),
      output: {
        codeSplitting: false,
        entryFileNames: "viewer.js",
        assetFileNames: asset => asset.names.some(name => name.endsWith(".css")) ? "styles.css" : "[name][extname]",
      },
    },
  },
});

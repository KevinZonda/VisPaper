import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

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
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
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

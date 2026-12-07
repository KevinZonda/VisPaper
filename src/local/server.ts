import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";

export async function serve(
  directory: string,
  port: number,
  json = false,
): Promise<void> {
  const root = await realpath(directory);
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".pdf": "application/pdf",
    ".css": "text/css",
    ".js": "text/javascript",
  };
  const server = createServer(async (request, response) => {
    try {
      if (!["GET", "HEAD"].includes(request.method ?? "")) {
        response.writeHead(405);
        response.end();
        return;
      }
      const path = decodeURIComponent(
        new URL(request.url ?? "/", "http://localhost").pathname,
      );
      if (
        path.includes("\0") ||
        path.split("/").some((segment) => segment.startsWith("."))
      ) {
        response.writeHead(403);
        response.end();
        return;
      }
      const file = await realpath(
        resolve(root, `.${path === "/" ? "/index.html" : path}`),
      );
      if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) {
        response.writeHead(403);
        response.end();
        return;
      }
      const data = await readFile(file);
      response.writeHead(200, {
        "Content-Type": types[extname(file)] ?? "application/octet-stream",
        "Content-Length": data.length,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : data);
    } catch {
      response.writeHead(404);
      response.end("Not found");
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}`;
  console.log(
    json ? JSON.stringify({ url, output: root }) : `VisPaper preview: ${url}`,
  );
  const close = (): void => {
    server.close();
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

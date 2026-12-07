import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inputName, inputURL, prepareInput } from "../src/ingest/input.js";

test("arXiv URLs preserve IDs and versions and normalize abstract links", () => {
  assert.equal(
    inputURL("https://arxiv.org/abs/2604.23750v3?x=y")?.href,
    "https://arxiv.org/pdf/2604.23750v3",
  );
  assert.equal(inputName("https://arxiv.org/pdf/2604.23750v3"), "2604.23750v3");
  assert.equal(inputURL("https://arxiv.org/abs/cs.AI/9901001v2")?.href, "https://arxiv.org/pdf/cs.AI/9901001v2");
  assert.equal(inputName("/tmp/my paper.pdf"), "my-paper");
  assert.equal(inputName("https://example.org/a.pdf?download=1"), "a");
  assert.throws(() => inputURL("ftp://example.org/paper.pdf"), /HTTP/);
});

test("PDF downloads retain source URL and reject HTML, failed requests and excessive sizes", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/missing") {
      response.writeHead(404);
      response.end();
      return;
    }
    if (request.url === "/huge") {
      response.writeHead(200, { "content-length": 70 * 1024 * 1024 });
      response.end();
      return;
    }
    response.end(
      request.url === "/html"
        ? "<html>Login page</html>"
        : "%PDF-1.7\nTest download",
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  const output = await mkdtemp(join(tmpdir(), "vispaper-download-"));
  try {
    const input = await prepareInput(`${base}/paper.pdf`, output);
    assert.equal(input.url, `${base}/paper.pdf`);
    assert.equal(await readFile(input.file, "utf8"), "%PDF-1.7\nTest download");
    await assert.rejects(
      prepareInput(`${base}/html`, output),
      /did not return a PDF/,
    );
    await assert.rejects(prepareInput(`${base}/missing`, output), /HTTP 404/);
    await assert.rejects(prepareInput(`${base}/huge`, output), /60 MiB/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      prepareInput(`${base}/paper.pdf`, output, controller.signal),
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(output, { recursive: true, force: true });
  }
});

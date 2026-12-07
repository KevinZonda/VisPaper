import { basename, extname, join, resolve } from "node:path";
import { mkdir, writeFile, rename, rm } from "node:fs/promises";

const MAX_BYTES = 60 * 1024 * 1024;
export function inputURL(input: string): URL | undefined {
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(input)) return undefined;
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("Paper URLs must use HTTP or HTTPS");
  if (["arxiv.org", "www.arxiv.org"].includes(url.hostname)) {
    const match = url.pathname.match(
      /^\/(?:abs|pdf)\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)(?:\.pdf)?\/?$/,
    );
    if (match) {
      url.hostname = "arxiv.org";
      url.pathname = `/pdf/${match[1]}`;
      url.search = "";
      url.hash = "";
    }
  }
  return url;
}

export function inputName(input: string): string {
  const url = inputURL(input);
  const name = url
    ? basename(decodeURIComponent(url.pathname))
    : basename(input);
  const stem = name.slice(0, name.length - extname(name).length) || name;
  // An arXiv ID such as 2604.23750 has a numeric suffix, not a file extension.
  const label = url && !/\.(pdf|md|txt|markdown)$/i.test(name) ? name : stem;
  return (
    label.replace(/[^\p{L}\p{N}._-]/gu, "-").replace(/^\.+/, "") || "paper"
  );
}

export async function prepareInput(
  input: string,
  output: string,
  signal?: AbortSignal,
): Promise<{ file: string; url?: string }> {
  const url = inputURL(input);
  if (!url) return { file: resolve(input) };
  const requestSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
    : AbortSignal.timeout(60000);
  const response = await fetch(url, {
    signal: requestSignal,
    headers: { Accept: "application/pdf" },
  });
  if (!response.ok)
    throw new Error(`PDF download failed: HTTP ${response.status}`);
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("Downloaded PDF exceeds 60 MiB");
  }
  if (!response.body) throw new Error("PDF download returned no body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error("Downloaded PDF exceeds 60 MiB");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-")))
    throw new Error("The URL did not return a PDF. Provide a direct PDF link.");
  const directory = join(output, "input");
  await mkdir(directory, { recursive: true });
  const file = join(directory, `${inputName(url.href)}.pdf`),
    temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, bytes);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  return { file, url: response.url || url.href };
}

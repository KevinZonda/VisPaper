import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { backgroundSourceSchema, type BackgroundSource, type ConceptPlan } from "../core/background-schema.js";
import { titleKey } from "../core/background.js";
import { prepareInput } from "./input.js";
import { extractSource } from "./source.js";

const unescapeXML = (value: string): string => value.replace(/&(?:amp|lt|gt|quot|apos);/g, match => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" })[match]!);
let nextRequest = 0;
// arXiv requests are sequential and spaced by at least three seconds per process.
let queue = Promise.resolve();
export async function resolveReference(reference: NonNullable<ConceptPlan["reference"]>, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ title: string; url: string; authors?: string[]; year?: number }> {
  const previous = queue;
  let release!: () => void;
  queue = new Promise<void>(resolve => { release = resolve; });
  try {
    await previous;
    signal?.throwIfAborted();
    if (nextRequest > Date.now()) await setTimeout(nextRequest - Date.now(), undefined, { signal });
    nextRequest = Date.now() + 3000;
    const endpoint = new URL("https://export.arxiv.org/api/query");
    const explicit = reference.quote.match(/(?:arxiv(?:\.org\/(?:abs|pdf)\/|\s*:\s*))(\d{4}\.\d{4,5}(?:v\d+)?)/i)?.[1];
    if (explicit) endpoint.searchParams.set("id_list", explicit);
    else endpoint.searchParams.set("search_query", `ti:"${reference.title.replace(/["\\]/g, " ")}"`);
    endpoint.searchParams.set("max_results", "5");
    const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]);
    const response = await fetcher(endpoint, { signal: requestSignal, headers: { Accept: "application/atom+xml" } });
    if (!response.ok) throw new Error(`arXiv lookup failed: HTTP ${response.status}`);
    if (!response.body) throw new Error("Empty arXiv response");
    let xml = "", size = 0;
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 1024 * 1024) throw new Error("arXiv metadata exceeds size limit");
      xml += decoder.decode(chunk, { stream: true });
    }
    xml += decoder.decode();
    const matches = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)].flatMap(match => {
      const title = unescapeXML(match[1]!.match(/<title\b[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? "").replace(/\s+/g, " ").trim();
      const id = match[1]!.match(/<id>https?:\/\/arxiv\.org\/abs\/([^<]+)<\/id>/)?.[1];
      if (!id || !/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/.test(id) || titleKey(title) !== titleKey(reference.title)) return [];
      // Preserve the cited version when the reference provides one.
      if (explicit?.match(/v\d+$/) && explicit !== id) return [];
      const authors = [...match[1]!.matchAll(/<author\b[^>]*>([\s\S]*?)<\/author>/g)]
        .map(author => unescapeXML(author[1]!.match(/<name\b[^>]*>([\s\S]*?)<\/name>/)?.[1] ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
      const published = match[1]!.match(/<published>\s*(\d{4})-/)?.[1];
      return [{ title, url: `https://arxiv.org/abs/${id}`, ...(authors.length ? { authors } : {}), ...(published ? { year: Number(published) } : {}) }];
    });
    if (matches.length !== 1) throw new Error("Reference title did not resolve to exactly one arXiv paper");
    return matches[0]!;
  } finally { release(); }
}

export async function loadBackgroundSource(plan: ConceptPlan, output: string, id: string, signal?: AbortSignal): Promise<BackgroundSource | undefined> {
  if (!plan.reference) return undefined;
  const directory = join(output, ".background", createHash("sha256").update(JSON.stringify(plan.reference)).digest("hex"));
  const file = join(directory, "source.json");
  try {
    const cached = backgroundSourceSchema.parse(JSON.parse(await readFile(file, "utf8")));
    if (titleKey(cached.title) === titleKey(plan.reference.title)) return backgroundSourceSchema.parse({ ...cached, id });
  } catch { /* Re-resolve missing or invalid source caches. */ }
  const resolved = await resolveReference(plan.reference, signal);
  await mkdir(directory, { recursive: true });
  const prepared = await prepareInput(resolved.url, directory, signal);
  const source = await extractSource(prepared.file, directory, signal);
  const result = backgroundSourceSchema.parse({ id, ...resolved, sha256: source.sha256,
    pages: source.pages.map(({ number, text }) => ({ number, text })) });
  if (result.pages.reduce((size, page) => size + page.text.length, 0) > 400000) throw new Error("Background paper exceeds text limit");
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(result));
  await rename(temp, file);
  return result;
}

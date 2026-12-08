import { readFile, readdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { parseReport } from "../core/report.js";
import { createPortableReport } from "../ingest/portable.js";
import { atomicJSON, readJSON, fileLock } from "./local-state.js";
import type { ReportVersion } from "../core/report-diff.js";
import type { Report } from "../core/schema.js";
import type { Background } from "../core/background-schema.js";
import { mergePrerequisite } from "../core/prerequisites.js";
import type { LibraryEntry, ReadingPosition } from "../core/bridge-protocol.js";

export const defaultStateDirectory = join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "vispaper");
export const readingPositionSchema = z.object({
  anchor: z.string().regex(/^[a-z][a-z0-9-]{0,100}$/),
  label: z.string().min(1).max(240).optional(),
  blockIndex: z.number().int().min(0).max(1000).optional(),
  offset: z.number().finite().min(-10000000).max(10000000),
  progress: z.number().finite().min(0).max(1),
}).strict();
export const readingUpdateSchema = z.object({
  opened: z.boolean().optional(), completed: z.boolean().optional(), position: readingPositionSchema.optional(),
}).strict();
const entrySchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/), paperId: z.string().min(1), title: z.string(), paperTitle: z.string(),
  authors: z.array(z.string()), concepts: z.array(z.string()), language: z.enum(["zh", "en"]),
  audience: z.string(), minutes: z.number(), generatedAt: z.string(), addedAt: z.string(),
  lastReadAt: z.string().optional(), position: readingPositionSchema.optional(), completed: z.boolean(), opens: z.number().int().nonnegative(),
});
const indexSchema = z.object({ version: z.literal(1), entries: z.array(entrySchema) });

export class LocalLibrary {
  constructor(readonly directory: string) {}
  private indexFile() { return join(this.directory, "library.json"); }
  private async entries(): Promise<LibraryEntry[]> {
    const raw = await readJSON(this.indexFile());
    return raw === undefined ? [] : indexSchema.parse(raw).entries;
  }
  private async update<T>(action: (entries: LibraryEntry[]) => Promise<T> | T): Promise<T> {
    const release = await fileLock(join(this.directory, "library.lock"));
    try {
      const entries = await this.entries(), result = await action(entries);
      await atomicJSON(this.indexFile(), { version: 1, entries }); return result;
    } finally { await release(); }
  }
  async add(value: unknown): Promise<LibraryEntry> {
    const report = parseReport(value, true);
    // Parent navigation belongs to a reading session, not to the shared book.
    const identity = { source: report.source.sha256, generatedAt: report.generatedAt, provider: report.provider,
      reader: report.reader, analysis: report.analysis, narrative: report.narrative, teachingPlan: report.version === 2 ? report.teachingPlan : undefined, background: report.version === 2 ? report.background : undefined };
    const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
    return this.update(async entries => {
      const existing = entries.find(entry => entry.id === id);
      if (existing) return { ...existing };
      const snapshot = structuredClone(report);
      if (snapshot.version === 2) delete snapshot.readingContext;
      await atomicJSON(join(this.directory, "reports", `${id}.json`), snapshot);
      const overview = report.analysis.overview;
      const entry: LibraryEntry = { id, paperId: report.source.sha256, title: report.narrative.title, paperTitle: report.source.title,
        authors: overview?.authors.length ? overview.authors.map(author => author.name) : report.source.attribution?.authors ?? [],
        concepts: [...new Set([...(report.analysis.concepts?.flatMap(item => [item.term, ...item.aliases]) ?? []), ...(overview?.nodes.map(item => item.term) ?? [])])],
        language: report.reader.language, audience: report.reader.audience, minutes: report.reader.minutes,
        generatedAt: report.generatedAt, addedAt: new Date().toISOString(), completed: false, opens: 0 };
      entries.push(entry); return { ...entry };
    });
  }
  async addFile(file: string): Promise<LibraryEntry> {
    const path = resolve(file);
    if ((await stat(path)).size > 100 * 1024 * 1024) throw new Error("Report exceeds 100 MiB");
    const report = parseReport(JSON.parse(await readFile(path, "utf8")));
    return this.add(await createPortableReport(report, dirname(path)));
  }
  async list(query = "", recent = false): Promise<LibraryEntry[]> {
    const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return (await this.entries()).filter(entry => (!recent || !!entry.lastReadAt) && terms.every(term =>
      [entry.title, entry.paperTitle, ...entry.authors, ...entry.concepts, entry.language, entry.generatedAt.slice(0, 4)].join(" ").toLocaleLowerCase().includes(term)))
      .sort((a, b) => (recent ? b.lastReadAt! : b.addedAt).localeCompare(recent ? a.lastReadAt! : a.addedAt));
  }
  async read(id: string): Promise<Report> {
    if (!/^[a-f0-9]{64}$/.test(id) || !(await this.entries()).some(entry => entry.id === id)) throw new Error("Book not found");
    return parseReport(await readJSON(join(this.directory, "reports", `${id}.json`)), true);
  }
  async versions(id: string): Promise<ReportVersion[]> {
    const entries = await this.entries(), current = entries.find(entry => entry.id === id);
    if (!current) throw new Error("Book not found");
    const archived = await readJSON(join(this.directory, "versions", id, "index.json")) as ReportVersion[] | undefined;
    return [...entries.filter(entry => entry.paperId === current.paperId).map(entry => ({ bookId: entry.id, title: entry.title,
      generatedAt: entry.generatedAt, audience: entry.audience, language: entry.language })), ...(archived ?? [])];
  }
  async readVersion(id: string, revision?: string): Promise<Report> {
    if (!revision) return this.read(id);
    if (!/^[a-f0-9]{64}$/.test(revision) || !(await this.versions(id)).some(entry => entry.bookId === id && entry.revision === revision)) throw new Error("Version not found");
    return parseReport(await readJSON(join(this.directory, "versions", id, `${revision}.json`)), true);
  }
  async enrich(id: string, background: Background, index: number): Promise<void> {
    await this.update(async entries => {
      const entry = entries.find(item => item.id === id);
      if (!entry) throw new Error("Book not found");
      const file = join(this.directory, "reports", `${id}.json`);
      const report = parseReport(await readJSON(file), true);
      const enriched = parseReport(mergePrerequisite(report, background, index), true);
      const revision = createHash("sha256").update(JSON.stringify(report)).digest("hex");
      const history = join(this.directory, "versions", id);
      const versions = await readJSON(join(history, "index.json")) as ReportVersion[] | undefined ?? [];
      if (!versions.some(item => item.revision === revision)) {
        await atomicJSON(join(history, `${revision}.json`), report);
        await atomicJSON(join(history, "index.json"), [...versions, { bookId: id, revision, title: report.narrative.title,
          generatedAt: new Date().toISOString(), audience: report.reader.audience, language: report.reader.language }]);
      }
      await atomicJSON(file, enriched);
      entry.concepts = [...new Set([...entry.concepts, ...background.concepts.flatMap(item => [item.term, ...item.aliases])])];
    });
  }
  async reading(id: string, raw: unknown): Promise<LibraryEntry> {
    const update = readingUpdateSchema.parse(raw);
    return this.update(entries => {
      const entry = entries.find(item => item.id === id);
      if (!entry) throw new Error("Book not found");
      if (update.opened) { entry.opens++; entry.lastReadAt = new Date().toISOString(); }
      if (update.position) { entry.position = update.position; entry.lastReadAt = new Date().toISOString(); }
      if (update.completed !== undefined) entry.completed = update.completed;
      return { ...entry };
    });
  }
  /** Scan only explicitly selected roots; never follow directory symlinks. */
  async importDirectory(directory: string): Promise<{ imported: number; errors: string[] }> {
    const result = { imported: 0, errors: [] as string[] };
    const visit = async (root: string, depth: number): Promise<void> => {
      if (depth > 8) return;
      const entries = await readdir(root, { withFileTypes: true });
      const report = entries.find(item => item.isFile() && item.name === "report.portable.json")
        ?? entries.find(item => item.isFile() && item.name === "report.json");
      if (report) {
        try { await this.addFile(join(root, report.name)); result.imported++; }
        catch (error) { result.errors.push(`${join(root, report.name)}: ${String(error)}`); }
        return;
      }
      for (const entry of entries)
        if (entry.isDirectory() && !entry.name.startsWith(".") && !["assets", "node_modules", "input"].includes(entry.name)) await visit(join(root, entry.name), depth + 1);
    };
    await visit(resolve(directory), 0); return result;
  }
}

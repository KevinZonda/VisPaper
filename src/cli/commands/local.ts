import { resolve } from "node:path";
import { stat } from "node:fs/promises";
import { serve } from "../../local/server.js";
import type { CliContext } from "../context.js";

export async function manageLibrary(context: CliContext, source?: string): Promise<void> {
  const { library, print } = context;
  if (source) {
    const path = resolve(source);
    const result = (await stat(path)).isDirectory() ? await library.importDirectory(path) : await library.addFile(path);
    print(JSON.stringify(result, null, 2), result);
  } else {
    const entries = await library.list();
    print(entries.map(entry => `${entry.title} · ${entry.language} · ${entry.completed ? "已读" : entry.lastReadAt ? "阅读中" : "未读"}`).join("\n") || "本地书架为空。", entries);
  }
}

export async function serveDirectory(context: CliContext, source?: string): Promise<void> {
  const { flags, number } = context;
  await serve(
    resolve(source ?? "output/demo"),
    number(flags.port, 4173, 0, 65535),
    !!flags.json,
  );
}

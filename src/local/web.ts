import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { startBridge, type BridgeOptions } from "./bridge.js";
import { discoverBridge, bridgeConfigHash } from "./bridge-discovery.js";
import { WorkspaceInUseError } from "./local-state.js";
import { LocalLibrary } from "./library.js";
import { connectionUrl, defaultViewerUrl } from "../core/bridge-protocol.js";

/** Opening the workspace again attaches to its scheduler; it never stops it. */
export async function startWeb(options: BridgeOptions, explicitOutput = false) {
  try { return { ...await startBridge(options), reused: false }; }
  catch (error) {
    const directory = resolve(options.stateDirectory ?? join(options.output, ".workspace"));
    if (!(error instanceof WorkspaceInUseError) || error.file !== join(directory, "queue.lock")) throw error;
    // A concurrent launch may hold the lock before its HTTP listener is published.
    const deadline = Date.now() + 2500;
    do {
      const existing = await discoverBridge(directory);
      if (existing) {
        if (existing.configHash !== bridgeConfigHash(options.config)) throw new Error(`工作区已在 ${existing.endpoint}/viewer/ 运行，但连接配置不同。请先在原终端按 Ctrl+C，再使用新配置启动；或用 --state-dir 指定另一个工作区。`);
        if (options.port && new URL(existing.endpoint).port !== String(options.port)) throw new Error(`工作区已在 ${existing.endpoint}/viewer/ 运行。省略 --port 可打开现有实例；独立启动请指定另一个 --state-dir。`);
        if (explicitOutput && existing.output !== resolve(options.output)) throw new Error(`现有工作区的任务输出目录为 ${existing.output}。省略 --out 可复用；更换目录前请先关闭原实例。`);
        if (existing.viewerOrigin !== new URL(options.viewer ?? defaultViewerUrl).origin) throw new Error("现有工作区使用另一个 Viewer 来源，请先关闭原实例再更换 --viewer。");
        const library = new LocalLibrary(directory);
        const entry = options.report ? await library.addFile(options.report) : undefined;
        for (const root of options.libraryRoots ?? []) await library.importDirectory(root);
        if (options.concurrency !== undefined) {
          const response = await fetch(`${existing.endpoint}/v1/queue`, { method: "POST", headers: { Origin: existing.endpoint,
            Authorization: `Bearer ${existing.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ concurrency: options.concurrency }), signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error("现有工作区未能更新任务并发数。");
        }
        const connection = { endpoint: existing.endpoint, token: existing.token };
        const local = new URL(`${existing.endpoint}/viewer/`), viewer = new URL(options.viewer ?? defaultViewerUrl);
        if (entry) { local.searchParams.set("book", entry.id); viewer.searchParams.set("book", entry.id); }
        return { endpoint: existing.endpoint, token: existing.token, localUrl: connectionUrl(local.href, connection),
          url: connectionUrl(viewer.href, connection), reused: true, close: async () => {} };
      }
      if (Date.now() >= deadline) break;
      await setTimeout(100);
    } while (true);
    throw new Error(`工作区已被一个正在运行的实例占用：${directory}。若原实例是旧版，请在原终端按 Ctrl+C 后重试；独立启动可使用 --state-dir 指定其他目录。`);
  }
}

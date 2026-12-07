import { resolve } from "node:path";
import { startBridge, type BridgeOptions } from "../local/bridge.js";
import { startWeb } from "../local/web.js";
import { runProcess } from "../runtime/process.js";
import type { CliContext } from "./context.js";

export function createBridgeLauncher(context: CliContext, command: string) {
  const { flags, config, pipeline, options, stateDirectory, number, print } = context;
  return async (report?: string, generate = false): Promise<void> => {
    const language = flags.language ?? config.reader.language;
    if (language !== "zh" && language !== "en") throw new Error("language must be zh or en");
    const profiles = { ...config.providers };
    for (const name of new Set([pipeline.excerpts, pipeline.analysis, pipeline.narrative])) profiles[name] = options(name);
    const bridgePipeline = { ...pipeline };
    if (pipeline.review !== null) {
      if (flags.model && [pipeline.excerpts, pipeline.analysis, pipeline.narrative].includes(pipeline.review)) {
        const alias = `${pipeline.review}_bridge_review`;
        profiles[alias] = options(pipeline.review, false); bridgePipeline.review = alias;
      } else profiles[pipeline.review] = options(pipeline.review, false);
    }
    const bridgeOptions: BridgeOptions = {
      config: { ...config, providers: profiles, pipeline: bridgePipeline, reader: { ...config.reader, language,
        audience: flags.audience ?? config.reader.audience,
        minutes: number(flags.minutes, config.reader.minutes, 3, 60) } },
      output: resolve(flags.out ?? "output/bridge"),
      stateDirectory, libraryRoots: flags.library?.map(path => resolve(path)),
      concurrency: flags.concurrency ? number(flags.concurrency, 2, 1, 8) : undefined,
      port: number(flags.port, 0, 0, 65535), viewer: flags.viewer, report, generate,
      cacheIdentity: JSON.stringify({ excerpts: options(pipeline.excerpts), analysis: options(pipeline.analysis),
        narrative: options(pipeline.narrative), review: pipeline.review === null ? null : options(pipeline.review, false) }),
    };
    const bridge = command === "web" ? await startWeb(bridgeOptions, !!flags.out) : { ...await startBridge(bridgeOptions), reused: false };
    let hostedReady = false;
    const preferLocal = flags.local || (command === "web" && !flags.viewer);
    if (!preferLocal) {
      try {
        const response = await fetch(new URL(bridge.url).origin + new URL(bridge.url).pathname,
          { signal: AbortSignal.timeout(3000), redirect: "error" });
        hostedReady = response.ok && (await response.text()).includes('<meta name="vispaper-bridge" content="2">');
      } catch { /* The packaged viewer remains available without network access. */ }
      if (!hostedReady) console.error("线上 Viewer 尚未更新或无法访问，已使用 CLI 自带的本机 Viewer。");
    }
    const url = hostedReady ? bridge.url : bridge.localUrl;
    print(`Viewer: ${url}\n${hostedReady ? `本机 Viewer: ${bridge.localUrl}\n` : ""}${bridge.reused ? "已打开现有工作区；后台实例继续运行。" : `${command === "web" ? "本地工作区" : "桥接"}已启动；保持终端运行，Ctrl+C 断开连接。`}`,
      { url, localUrl: bridge.localUrl, hostedUrl: bridge.url, endpoint: bridge.endpoint, generate, reused: bridge.reused });
    const close = (): void => {
      process.removeListener("SIGINT", close); process.removeListener("SIGTERM", close);
      void bridge.close().catch(error => { console.error(String(error)); process.exitCode = 1; });
    };
    if (!bridge.reused) { process.once("SIGINT", close); process.once("SIGTERM", close); }
    if (!flags["no-open"]) {
      try {
        const command = process.platform === "darwin" ? "/usr/bin/open" : process.platform === "win32" ? "rundll32.exe" : "xdg-open";
        const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
        const opened = await runProcess(command, args, { timeoutMs: 10000 });
        if (opened.exitCode !== 0) console.error("无法自动打开浏览器，请打开上面的 Viewer 链接。");
      } catch { console.error("无法自动打开浏览器，请打开上面的 Viewer 链接。"); }
    }
  };
 }

export type BridgeLauncher = ReturnType<typeof createBridgeLauncher>;

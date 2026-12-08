import { auditReaderLayout } from "../reader/layout-audit.js";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { Report } from "../core/schema.js";
import type { CaseResult } from "./schema.js";
import { digest } from "./corpus.js";

/** Existing Kimi Browser Extension protocol; no model, user workspace or provider call. */
export class BrowserEvaluator {
  private opened = false;
  constructor(private session: string, private signal?: AbortSignal,
    private endpoint = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086") {}
  private async call(action: string, args: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(`${this.endpoint}/command`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args, session: this.session }),
      signal: AbortSignal.any([AbortSignal.timeout(20000), ...(this.signal ? [this.signal] : [])]) });
    const result = await response.json() as any;
    if (!result.ok) throw new Error(`Browser evaluation unavailable: ${result.error?.message ?? "Unexpected WebBridge response"}`);
    return result.data;
  }
  private async evaluate(code: string): Promise<any> {
    const result = await this.call("evaluate", { code: `(() => { ${code} })()` });
    if (result.type === "error") throw new Error(String(result.value));
    return result.value;
  }
  private async wait(code: string): Promise<void> {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      this.signal?.throwIfAborted();
      if (await this.evaluate(code)) return;
      await new Promise(done => setTimeout(done, 150));
    }
    throw new Error(`Browser condition timed out: ${code.slice(0, 180)}`);
  }
  private async clickName(pattern: RegExp): Promise<string> {
    const flatten = (items: any[]): any[] => items.flatMap(item => [item, ...flatten(item.children ?? [])]);
    const snapshot = await this.call("snapshot");
    const target = flatten(snapshot.tree).find(item => item.role === "button" && item.ref && pattern.test(item.name));
    if (!target) throw new Error(`Reader control not found: ${pattern}; available buttons: ${flatten(snapshot.tree).filter(item => item.role === "button").slice(0, 24).map(item => item.name).join(" | ")}`);
    await this.call("click", { selector: target.ref });
    return target.name;
  }
  async inspect(htmlFile: string, report: Report, directory: string): Promise<NonNullable<CaseResult["browser"]>> {
    const html = await readFile(htmlFile);
    const server = createServer((request, response) => {
      if (request.url !== "/" || request.method !== "GET") { response.writeHead(404); response.end(); return; }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); response.end(html);
    });
    await new Promise<void>((done, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", done); });
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const result: NonNullable<CaseResult["browser"]> = { viewports: [], errors: [] };
    await mkdir(directory, { recursive: true });
    let script: string | undefined;
    try {
      await this.call("navigate", { url, newTab: !this.opened, group_title: "VisPaper 质量评测" });
      this.opened = true;
      const instrumentation = await this.call("cdp", { method: "Page.addScriptToEvaluateOnNewDocument", params: { source:
        'window.__vispaperEvalErrors=[];addEventListener("error",e=>window.__vispaperEvalErrors.push(String(e.message)));addEventListener("unhandledrejection",e=>window.__vispaperEvalErrors.push(String(e.reason)));' } });
      script = instrumentation.identifier;
      await this.call("cdp", { method: "Page.reload", params: {} });
      await this.wait('return !!document.querySelector("#offline-reader-root .paper-section") && document.readyState === "complete";');
      for (const viewport of [{ name: "desktop", width: 1280, height: 1000 }, { name: "mobile", width: 390, height: 844 }]) {
        await this.call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.name === "mobile" } });
        const checks: Record<string, boolean> = {
          sixSections: await this.evaluate('return document.querySelectorAll(".paper-section").length === 6;'),
          noPageOverflow: await this.evaluate('return document.documentElement.scrollWidth <= innerWidth + 1;'),
          noDuplicateIds: await this.evaluate('const ids=[...document.querySelectorAll("[id]")].map(e=>e.id);return new Set(ids).size===ids.length;'),
          noBrokenMath: await this.evaluate('return !document.querySelector(".katex-error");'),
        };
        const evidenceLabel = await this.clickName(/^(?:查看证据|View evidence) e[0-9]+$/);
        const evidence = report.analysis.evidence.find(item => item.id === evidenceLabel.match(/e[0-9]+$/)?.[0]);
        if (!evidence) throw new Error("Reader evidence control refers to an unknown source passage");
        await this.wait('return !!document.querySelector("#evidence-dialog[open]");');
        checks.exactEvidence = await this.evaluate(`return document.querySelector("#evidence-quote").textContent === ${JSON.stringify(evidence.quote)};`);
        checks.exactSourcePage = await this.evaluate(`return document.querySelector("#evidence-page-text").textContent === ${JSON.stringify(report.source.pages.find(page => page.number === evidence.page)!.text)};`);
        if (report.source.pages.find(page => page.number === evidence.page)?.image) {
          await this.wait('const image=document.querySelector("#evidence-image");return image.complete && image.naturalWidth>0;');
          checks.sourceImage = true;
        }
        const evidenceShot = resolve(directory, `${viewport.name}-evidence.png`);
        await this.call("screenshot", { path: evidenceShot });
        await this.clickName(/^(?:关闭|Close)$/);
        const method = report.narrative.sections.find(section => section.kind === "method")!;
        await this.evaluate(`document.getElementById(${JSON.stringify(method.id)}).scrollIntoView({behavior:"instant",block:"start"});return true;`);
        const guide = "walkthrough" in method ? method.walkthrough : undefined;
        if (guide) {
          // Walk every authored step, rather than checking only that a control exists.
          for (let index = 0; index < guide.steps.length - 1; index++) await this.clickName(/^(?:下一步 →|Next →)$/);
          checks.methodTraversal = await this.evaluate(`return document.querySelector(".method-step:not([hidden])").id === ${JSON.stringify("method-step-" + guide.steps.at(-1)!.id)};`);
          await this.clickName(/^(?:展开全部步骤|Show all steps)$/);
          checks.methodAllSteps = await this.evaluate(`return document.querySelectorAll(".method-step:not([hidden])").length === ${guide.steps.length};`);
          await this.clickName(/^(?:逐步阅读|Read step by step)$/);
          // Reset selection before repeating on the next viewport.
          for (let index = 0; index < guide.steps.length - 1; index++) await this.clickName(/^(?:← 上一步|← Previous)$/);
        }
        const screenshot = resolve(directory, `${viewport.name}-method.png`);
        await this.call("screenshot", { path: screenshot });
        const results = report.narrative.sections.find(section => section.kind === "results")!;
        await this.evaluate(`document.getElementById(${JSON.stringify(results.id)}).scrollIntoView({behavior:"instant",block:"start"});return true;`);
        await this.wait('return [...document.querySelectorAll(".chart")].every(e=>!!e.querySelector("svg,canvas"));');
        checks.chartRendered = true;
        checks.noPageOverflow = checks.noPageOverflow! && await this.evaluate('return document.documentElement.scrollWidth <= innerWidth + 1;');
        await this.call("screenshot", { path: resolve(directory, `${viewport.name}-results.png`) });
        const layout = await this.evaluate(`const __name=fn=>fn;return (${auditReaderLayout.toString()})(document.querySelector("#offline-reader-root"));`);
        checks.noLayoutErrors = !layout.findings.some((finding: { severity: string }) => finding.severity === "error");
        const screenshots = await Promise.all(["method", "results", "evidence"].map(async kind => {
          const file = resolve(directory, `${viewport.name}-${kind}.png`); return { kind, file, sha256: digest(await readFile(file)) };
        }));
        result.viewports.push({ ...viewport, screenshot, sha256: digest(await readFile(screenshot)), screenshots, checks, findings: layout.findings });
      }
      result.errors = await this.evaluate('return window.__vispaperEvalErrors ?? ["Browser error instrumentation unavailable"];');
      return result;
    } finally {
      if (script) await this.call("cdp", { method: "Page.removeScriptToEvaluateOnNewDocument", params: { identifier: script } }).catch(() => {});
      await this.call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
      await new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); });
    }
  }
}

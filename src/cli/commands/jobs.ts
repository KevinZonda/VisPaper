import { readFile } from "node:fs/promises";
import { packagePath } from "../../runtime/paths.js";
import type { BridgeSession } from "../../core/bridge-protocol.js";
import { setTimeout } from "node:timers/promises";
import { TaskQueue } from "../../local/task-queue.js";
import { serviceClient } from "../../local/service-client.js";
import type { BridgeJob } from "../../core/bridge-protocol.js";
import { stageLabel, runStages } from "../../core/run-events.js";
import type { CliContext } from "../context.js";

export async function manageJobs(context: CliContext, action = "list", id?: string): Promise<void> {
  if (!["list", "show", "logs", "retry", "cancel", "prioritize"].includes(action)) throw new Error("Use jobs list|show|logs|retry|cancel|prioritize [id]");
  if (action !== "list" && (!id || !/^[a-f0-9-]{36}$/.test(id))) throw new Error("Provide a job UUID");
  const client = await serviceClient(context.stateDirectory);
  const queue = new TaskQueue(context.stateDirectory, async () => { throw new Error("Read-only task inspection"); });
  if (!client) await queue.init(false);
  const read = async (): Promise<BridgeJob[]> => {
    if (client) return (await client.request("session") as { jobs: BridgeJob[] }).jobs;
    await queue.refresh(); return queue.list();
  };
  if (action === "list") {
    const jobs = await read();
    context.print(jobs.map(job => `${job.id}  ${job.status}  ${job.label ?? ""}`).join("\n") || "没有任务。", { jobs, connected: !!client }); return;
  }
  if (["retry", "cancel", "prioritize"].includes(action)) {
    if (!client) throw new Error("本机 Agent 未运行；请先运行 vispaper web --no-open。");
    const from = context.flags.from ?? "auto";
    if (!["auto", "review"].includes(from)) throw new Error("--from must be auto or review");
    const result = await client.request(action === "cancel" ? `jobs/${id}` : `jobs/${id}/${action}`, {
      method: action === "cancel" ? "DELETE" : "POST", ...(action === "retry" ? { body: JSON.stringify({ from }) } : {}) });
    context.print(JSON.stringify(result, null, 2), result); return;
  }
  const controller = new AbortController(), stop = () => controller.abort();
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  const seen = new Set<string>();
  try {
    do {
      const job = (await read()).find(job => job.id === id);
      if (!job) throw new Error("任务不存在");
      if (action === "show") {
        const stages = runStages(job.events ?? []);
        context.print(`${job.label ?? job.id} · ${job.status}\n${stages.map(stage => `${stageLabel(stage.name)}: ${stage.status}`).join("\n")}\n${job.error ?? ""}\n${job.failure?.advice ?? ""}`, { ...job, stages }); return;
      }
      const lines = job.events?.length ? job.events.map(event => ({ key: `${event.runId}:${event.sequence}`, value: event,
        text: `${event.at} ${event.type}${event.stage ? ` [${stageLabel(event.stage)}]` : ""}${event.message ? ` ${event.message}` : ""}` }))
        : job.logs.map((text, index) => ({ key: `${job.attempts}:${index}:${text}`, value: { message: text }, text }));
      for (const line of lines) if (!seen.has(line.key)) { seen.add(line.key); console.log(context.jsonOutput ? JSON.stringify(line.value) : line.text); }
      if (!context.flags.follow || !["queued", "running"].includes(job.status)) return;
      await setTimeout(1000, undefined, { signal: controller.signal });
    } while (!controller.signal.aborted);
  } finally { process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop); }
}

export async function manageAgent(context: CliContext, action = "status"): Promise<void> {
  const client = await serviceClient(context.stateDirectory);
  if (action === "status") {
    const cliVersion = (JSON.parse(await readFile(packagePath("package.json"), "utf8")) as { version: string }).version;
    const session = client ? await client.request("session") as BridgeSession : undefined;
    const needsRestart = !!session && (session.service?.version !== cliVersion || !["run-events", "reading-assistance", "versions"].every(feature => session.service?.features.includes(feature)));
    const result = session && client ? { running: true, endpoint: client.endpoint, cliVersion, service: session.service, queue: session.queue, pipeline: session.pipeline, needsRestart } : { running: false, cliVersion };
    context.print(JSON.stringify(result, null, 2), result); return;
  }
  if (action === "stop") {
    if (!client) { context.print("Agent 未运行。", { running: false }); return; }
    const result = await client.request("service/stop", { method: "POST", body: JSON.stringify({ force: !!context.flags.force }) });
    context.print("Agent 正在停止，等待任务会保留。", result); return;
  }
  throw new Error("Use agent status|stop; start with vispaper web");
}

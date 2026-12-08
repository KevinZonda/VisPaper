import { inspectReport, diffReports } from "./commands/inspect.js";
import { manageJobs, manageAgent } from "./commands/jobs.js";
import { diagnoseProvider } from "../agent/provider-factory.js";
import { classifyFailure } from "../core/run-events.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { packagePath } from "../runtime/paths.js";
import { parseCLI } from "./options.js";
import { createContext, jsonOutput, print } from "./context.js";
import { help } from "./help.js";
import { createBridgeLauncher } from "./launch.js";
import { diagnose } from "./commands/doctor.js";
import { manageLibrary, serveDirectory } from "./commands/local.js";
import { demoReport, exportReport, exportSchemas } from "./commands/artifacts.js";
import { generate } from "./commands/generate.js";
import { evaluate } from "./commands/evaluate.js";

async function main(): Promise<void> {
  const { version } = JSON.parse(await readFile(packagePath("package.json"), "utf8")) as { version: string };
  const { flags, positionals } = parseCLI();
  const [command, source] = positionals;
  if (flags.version || command === "version") {
    print(`vispaper ${version}`, { version });
    return;
  }
  if (!command || flags.help || command === "help") {
    console.log(help);
    return;
  }
  if (positionals.length > (["jobs", "providers", "diff"].includes(command) ? 3 : 2)) throw new Error("Too many arguments. Run vispaper --help.");
  const context = await createContext(flags);
  const launchBridge = createBridgeLauncher(context, command);
  switch (command) {
    case "inspect": await inspectReport(context, source); return;
    case "diff": return diffReports(context, source, positionals[2]);
    case "jobs": return manageJobs(context, source, positionals[2]);
    case "agent": return manageAgent(context, source);
    case "providers": {
      if (source !== "test" || !positionals[2]) throw new Error("Use providers test <connection>; this performs one model request");
      const name = positionals[2], result = await diagnoseProvider(context.options(name), name, true);
      print(JSON.stringify(result, null, 2), result);
      if (!result.installed || result.error) process.exitCode = 1;
      return;
    }
    case "config": {
      if (source === "validate") { print("配置有效。", { valid: true, pipeline: context.pipeline, providers: Object.keys(context.config.providers) }); return; }
      if (source) throw new Error("Use config [validate]");
      const resolved = { ...context.config, pipeline: context.pipeline };
      print(JSON.stringify(resolved, null, 2), resolved);
      return;
    }
    case "library": return manageLibrary(context, source);
    case "view":
    case "bridge":
    case "web":
      if (command === "view" && !source) throw new Error("Provide a report.json or report.portable.json path");
      return launchBridge(source ? resolve(source) : undefined, command !== "view");
    case "doctor": return diagnose(context, version);
    case "eval": return evaluate(context, source);
    case "demo": return demoReport(context, launchBridge);
    case "serve": return serveDirectory(context, source);
    case "schemas": return exportSchemas(context);
    case "render":
    case "export": return exportReport(context, command, source, launchBridge);
    case "explain":
    case "review": return generate(context, command, source, launchBridge);
    default: throw new Error(`Unknown command: ${command}\n${help}`);
  }
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(jsonOutput ? JSON.stringify({ error: message, ...classifyFailure(message) }) : `VisPaper: ${message}`);
  process.exitCode = message === "Cancelled" || error?.name === "AbortError" ? 130 : 1;
});

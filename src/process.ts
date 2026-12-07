import { spawn } from "node:child_process";

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}
export interface ProcessOptions {
  cwd?: string;
  input?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxBytes?: number;
}
export function runProcess(
  command: string,
  args: string[],
  options: ProcessOptions = {},
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new Error("Cancelled"));
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      detached: process.platform !== "win32",
    });
    let stdout = "",
      stderr = "",
      bytes = 0,
      failure: Error | undefined;
    let hardKill: NodeJS.Timeout | undefined;
    const stop = (message: string): void => {
      if (failure) return;
      failure = new Error(message);
      const kill = (signal: NodeJS.Signals): void => {
        try {
          if (process.platform !== "win32" && child.pid)
            process.kill(-child.pid, signal);
          else child.kill(signal);
        } catch {
          /* already exited */
        }
      };
      kill("SIGTERM");
      hardKill = setTimeout(() => kill("SIGKILL"), 1500);
      hardKill.unref();
    };
    const abort = (): void => stop("Cancelled");
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(
      () =>
        stop(
          `Timed out after ${Math.round((options.timeoutMs ?? 600000) / 1000)} seconds`,
        ),
      options.timeoutMs ?? 600000,
    );
    const collect = (kind: "stdout" | "stderr", chunk: Buffer): void => {
      bytes += chunk.length;
      if (bytes > (options.maxBytes ?? 16 * 1024 * 1024))
        return stop("Agent output exceeded the 16 MiB limit");
      if (kind === "stdout") stdout += chunk.toString("utf8");
      else stderr += chunk.toString("utf8");
    };
    // Decode complete UTF-8 sequences across chunks, including Chinese responses.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) =>
      collect("stdout", Buffer.from(chunk)),
    );
    child.stderr.on("data", (chunk: string) =>
      collect("stderr", Buffer.from(chunk)),
    );
    const cleanup = (): void => {
      clearTimeout(timer);
      if (hardKill) clearTimeout(hardKill);
      options.signal?.removeEventListener("abort", abort);
    };
    child.on("error", (error) => {
      cleanup();
      reject(new Error(`Cannot start ${command}: ${error.message}`));
    });
    child.on("close", (code) => {
      if (failure && process.platform !== "win32" && child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          /* group already exited */
        }
      }
      cleanup();
      if (failure) reject(failure);
      else resolve({ stdout, stderr, exitCode: code ?? -1 });
    });
    child.stdin.on("error", () => {
      /* early exit is reported by close */
    });
    child.stdin.end(options.input ?? "");
  });
}

export function redact(text: string): string {
  return text.replace(/(?:sk-|Bearer\s+)[A-Za-z0-9_.-]{12,}/gi, "[redacted]");
}

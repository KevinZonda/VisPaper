import { formatPiUsage, type PiUsageSummary } from "../core/usage.js";

interface ProgressStream { isTTY?: boolean; columns?: number; write(text: string): unknown }
/** Keep one status line on a terminal; pipes get plain, append-only stderr lines. */
export class TerminalProgress {
  private line: string | undefined;
  private painted = false;
  constructor(private stream: ProgressStream = process.stderr) {}
  log(message: string): void {
    this.clear(); this.stream.write(message + "\n"); this.paint();
  }
  usage(usage: PiUsageSummary): void {
    this.line = formatPiUsage(usage);
    if (this.stream.isTTY) { this.clear(); this.paint(); }
    else this.stream.write(this.line + "\n");
  }
  finish(): void {
    this.clear();
    if (this.line && this.stream.isTTY) this.stream.write(this.line + "\n");
    this.line = undefined;
  }
  private clear(): void {
    if (this.painted) this.stream.write("\r\x1b[2K");
    this.painted = false;
  }
  private paint(): void {
    if (!this.stream.isTTY || !this.line) return;
    const width = Math.max(1, (this.stream.columns ?? 80) - 1);
    this.stream.write(this.line.length > width ? this.line.slice(0, width) : this.line);
    this.painted = true;
  }
}

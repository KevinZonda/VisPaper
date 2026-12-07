import type { AIProvider } from "./providers.js";

export class ProviderLimiter {
  private slots = new Map<string, { running: number; waiting: (() => void)[] }>();
  constructor(private limits: Record<string, number> = {}, private fallback = 2) {}
  setDefault(limit: number): void {
    this.fallback = limit;
    for (const name of this.slots.keys()) this.drain(name);
  }
  private drain(name: string): void {
    const slot = this.slots.get(name)!;
    while (slot.running < (this.limits[name] ?? this.fallback) && slot.waiting.length) {
      slot.running++; slot.waiting.shift()!();
    }
  }
  wrap(provider: AIProvider): AIProvider {
    return { name: provider.name, runtime: provider.runtime, sourceBudgetBytes: provider.sourceBudgetBytes,
      cacheKey: provider.cacheKey, complete: async request => {
        const slot = this.slots.get(provider.name) ?? { running: 0, waiting: [] };
        this.slots.set(provider.name, slot);
        request.signal?.throwIfAborted();
        if (slot.running >= (this.limits[provider.name] ?? this.fallback)) request.log?.(`${request.stage ?? "model"}: waiting for ${provider.name} connection slot`);
        await new Promise<void>((resolve, reject) => {
          const next = () => { request.signal?.removeEventListener("abort", abort); resolve(); };
          const abort = () => { slot.waiting = slot.waiting.filter(item => item !== next); reject(request.signal?.reason ?? new Error("Cancelled")); };
          slot.waiting.push(next); request.signal?.addEventListener("abort", abort, { once: true });
          this.drain(provider.name);
        });
        try { request.signal?.throwIfAborted(); return await provider.complete(request); }
        finally {
          slot.running--; this.drain(provider.name);
        }
      } };
  }
}

export interface ChartView {
  runAsync(): Promise<unknown>;
  finalize(): unknown;
}

/** Draw offscreen and commit only the newest completed view to the live chart. */
export function createChartRuntime(root: HTMLElement, makeView: (surface: HTMLElement, width: number) => ChartView) {
  let disposed = false, generation = 0, current: ChartView | undefined;
  const pending = new Set<ChartView>(), finalized = new WeakSet<ChartView>();
  const finalize = (view: ChartView | undefined): void => {
    if (!view || finalized.has(view)) return;
    finalized.add(view); view.finalize();
  };
  return {
    async draw(): Promise<void> {
      if (disposed) return;
      const ticket = ++generation;
      for (const view of pending) finalize(view);
      let next: ChartView | undefined;
      try {
        const surface = root.ownerDocument.createElement("div");
        surface.className = "chart-surface"; surface.style.width = "100%";
        next = makeView(surface, root.clientWidth);
        pending.add(next);
        await next.runAsync();
        if (disposed || ticket !== generation) return;
        const previous = current;
        current = next;
        root.replaceChildren(surface);
        finalize(previous);
      } catch (error) {
        if (!disposed && ticket === generation) {
          finalize(current); current = undefined;
          root.textContent = `Chart unavailable; values are in the table. ${String(error)}`;
        }
      } finally {
        if (next) pending.delete(next);
        if (next !== current) finalize(next);
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true; generation++;
      finalize(current); current = undefined;
      for (const view of pending) finalize(view);
      pending.clear();
    },
  };
}

export function mountMethod(container: HTMLElement, language: "zh" | "en"): () => void {
  const root = container.querySelector<HTMLElement>("[data-method-walkthrough]");
  if (!root || root.hasAttribute("data-react-method")) return () => {};
  const controller = new AbortController(), panels = [...root.querySelectorAll<HTMLElement>("[data-method-index]")];
  const zh = language === "zh";
  let selected = 0, all = false;
  const update = (): void => {
    panels.forEach((panel, index) => { panel.hidden = !all && index !== selected; });
    root.querySelectorAll<HTMLElement>("[data-method-select]").forEach((button, index) => button.setAttribute("aria-pressed", String(index === selected)));
    root.querySelector<HTMLButtonElement>("[data-method-prev]")!.disabled = selected === 0;
    root.querySelector<HTMLButtonElement>("[data-method-next]")!.disabled = selected === panels.length - 1;
    root.querySelector("[data-method-count]")!.textContent = `${selected + 1} / ${panels.length}`;
    const toggle = root.querySelector<HTMLButtonElement>("[data-method-all]")!;
    toggle.setAttribute("aria-expanded", String(all));
    toggle.textContent = all ? zh ? "逐步阅读" : "Read step by step" : zh ? "展开全部步骤" : "Show all steps";
  };
  const reveal = (id: string): void => {
    const index = panels.findIndex(panel => panel.id === id);
    if (index < 0) return;
    selected = index; all = false; update();
  };
  container.addEventListener("click", event => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>("[data-method-select],[data-method-prev],[data-method-next],[data-method-all],[data-method-jump]");
    if (!target) return;
    if (target.dataset.methodJump) { event.preventDefault(); reveal(target.dataset.methodJump); panels[selected]!.scrollIntoView({ behavior: "instant", block: "start" }); return; }
    if (target.dataset.methodSelect !== undefined) selected = Number(target.dataset.methodSelect);
    else if (target.hasAttribute("data-method-prev")) selected = Math.max(0, selected - 1);
    else if (target.hasAttribute("data-method-next")) selected = Math.min(panels.length - 1, selected + 1);
    else all = !all;
    update();
    if (!target.hasAttribute("data-method-all")) panels[selected]!.scrollIntoView({ behavior: "instant", block: "start" });
  }, { signal: controller.signal });
  container.addEventListener("vispaper-reveal-method", event => reveal((event as CustomEvent<string>).detail), { signal: controller.signal });
  const fromHash = (): void => { reveal(location.hash.slice(1)); };
  addEventListener("hashchange", fromHash, { signal: controller.signal });
  fromHash(); update();
  return () => controller.abort();
}

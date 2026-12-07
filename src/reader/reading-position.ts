import type { ReadingPosition } from "../core/bridge-protocol.js";

export function captureReadingPosition(root: HTMLElement): ReadingPosition {
  const sections = [...root.querySelectorAll<HTMLElement>(".overview-section,.orientation,.paper-section,.method-step,#verification")].filter(section => section.getBoundingClientRect().height > 0);
  const section = sections.filter(section => section.getBoundingClientRect().top <= 110).at(-1) ?? sections[0];
  if (!section || scrollY < 100) return { anchor: "top", label: "开头", offset: 0, progress: 0 };
  const blocks = [...section.querySelectorAll<HTMLElement>(".content-block,.visual")];
  const block = blocks.filter(block => block.getBoundingClientRect().height > 0 && block.getBoundingClientRect().top <= 110).at(-1);
  const anchor = section.id || "orientation", target = block ?? section;
  const label = (section.querySelector(".section-kicker")?.textContent ?? section.querySelector("h2,h3")?.textContent ?? anchor).replace(/\s+/g, " ").trim().slice(0, 240);
  const max = document.documentElement.scrollHeight - innerHeight;
  return { anchor, label, ...(block ? { blockIndex: blocks.indexOf(block) } : {}),
    offset: Math.round(target.getBoundingClientRect().top), progress: Math.min(1, Math.max(0, max > 0 ? scrollY / max : 0)) };
}

export function restoreReadingPosition(root: HTMLElement, position: ReadingPosition): void {
  if (position.anchor === "top") { window.scrollTo({ top: 0, behavior: "instant" }); return; }
  const section = position.anchor === "orientation" ? root.querySelector<HTMLElement>(".orientation")
    : [...root.querySelectorAll<HTMLElement>("[id]")].find(element => element.id === position.anchor);
  const block = position.blockIndex !== undefined ? section?.querySelectorAll<HTMLElement>(".content-block,.visual")[position.blockIndex] : undefined;
  const target = block ?? section;
  if (target) {
    root.dispatchEvent(new CustomEvent("vispaper-reveal-method", { detail: position.anchor }));
    for (let parent = target.parentElement; parent && parent !== root; parent = parent.parentElement)
      if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  const top = target ? scrollY + target.getBoundingClientRect().top - position.offset
    : position.progress * Math.max(0, document.documentElement.scrollHeight - innerHeight);
  window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
}

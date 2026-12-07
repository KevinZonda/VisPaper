import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Report } from "../../core/schema.js";
import type { MethodWalkthrough } from "../../core/method-schema.js";
import { methodStepId } from "../method-ids.js";
import { dictionary } from "../report-labels.js";
import { EvidenceButtons, InlineMath } from "./inline.js";

export { methodStepId } from "../method-ids.js";

function ClaimSources({ claimIds, report }: { claimIds: string[]; report: Report }) {
  const ids = [...new Set(claimIds.flatMap(id => report.analysis.claims.find(claim => claim.id === id)?.evidenceIds ?? []))];
  return <div className="citations"><EvidenceButtons ids={ids} report={report} labels={dictionary[report.reader.language]} /></div>;
}

/** One reading path is shared by the web reader and the portable HTML. */
export function MethodWalkthroughView({ guide, report }: { guide: MethodWalkthrough; report: Report }) {
  const zh = report.reader.language === "zh", root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ selected: 0, all: false });
  const { selected, all } = state;
  const panel = (index: number) => root.current?.querySelectorAll<HTMLElement>("[data-method-index]")[index];
  const select = (index: number, scroll = true) => {
    const next = Math.max(0, Math.min(index, guide.steps.length - 1));
    flushSync(() => setState({ selected: next, all: false }));
    if (scroll) panel(next)?.scrollIntoView({ behavior: "instant", block: "start" });
  };

  useEffect(() => {
    const host = root.current?.closest<HTMLElement>("#reader-root,#offline-reader-root") ?? document.body;
    const controller = new AbortController();
    let frame = 0;
    const find = (id: string) => guide.steps.findIndex(step => methodStepId(step.id) === id);
    const reveal = (id: string) => {
      const index = find(id);
      if (index >= 0) flushSync(() => setState({ selected: index, all: false }));
      return index;
    };
    host.addEventListener("vispaper-reveal-method", event => { reveal((event as CustomEvent<string>).detail); }, { signal: controller.signal });
    host.addEventListener("click", event => {
      const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>("[data-method-jump]");
      if (!target?.dataset.methodJump) return;
      const index = reveal(target.dataset.methodJump);
      if (index < 0) return;
      event.preventDefault(); panel(index)?.scrollIntoView({ behavior: "instant", block: "start" });
    }, { signal: controller.signal });
    const fromHash = () => {
      const index = reveal(location.hash.slice(1));
      if (index >= 0) panel(index)?.scrollIntoView({ behavior: "instant", block: "start" });
    };
    addEventListener("hashchange", fromHash, { signal: controller.signal });
    // Initial effects must not flush another React commit synchronously.
    const initial = find(location.hash.slice(1));
    if (initial >= 0) {
      setState({ selected: initial, all: false });
      frame = requestAnimationFrame(() => { if (!controller.signal.aborted) panel(initial)?.scrollIntoView({ behavior: "instant", block: "start" }); });
    }
    return () => { controller.abort(); cancelAnimationFrame(frame); };
  }, [guide]);

  return <div ref={root} className="method-walkthrough content-block" data-method-walkthrough="" data-react-method="">
    <p className="eyebrow">{zh ? "先走一遍，再看细节" : "FOLLOW THE PROCESS"}</p>
    <InlineMath as="p" className="method-overview" text={guide.overview} />
    <aside className="method-running-example"><span>{guide.example.kind === "source" ? zh ? "论文中的例子" : "SOURCE EXAMPLE" : zh ? "教学示例" : "ILLUSTRATIVE EXAMPLE"}</span>
      <InlineMath as="h3" text={guide.example.title} /><InlineMath as="p" text={guide.example.setup} /><ClaimSources claimIds={guide.example.claimIds} report={report} />
    </aside>
    {guide.terms.length > 0 && <details className="method-terms"><summary>{zh ? "先认清这几个术语" : "Terms used below"} · {guide.terms.length}</summary><dl>
      {guide.terms.map((term, index) => <div key={index}><dt><InlineMath text={term.term} /></dt><dd><InlineMath text={term.meaning} /><ClaimSources claimIds={term.claimIds} report={report} /></dd></div>)}
    </dl></details>}
    <div className="method-step-nav" aria-label={zh ? "方法步骤" : "Method steps"}>{guide.steps.map((step, index) =>
      <button key={step.id} data-method-select={index} aria-controls={methodStepId(step.id)} aria-pressed={index === selected} onClick={() => select(index)}><span>{String(index + 1).padStart(2, "0")}</span><InlineMath text={step.title} /></button>,
    )}</div>
    {guide.steps.map((step, index) => <section key={step.id} className="method-step" id={methodStepId(step.id)} data-method-index={index} hidden={!all && index !== selected}>
      <p className="method-step-number">{zh ? "步骤" : "STEP"} {index + 1} / {guide.steps.length}</p><InlineMath as="h3" text={step.title} />
      <dl>{[[zh ? "输入" : "Input", step.input], [zh ? "操作" : "Action", step.action], [zh ? "输出" : "Output", step.output], [zh ? "为什么需要这一步" : "Why this step", step.why]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd><InlineMath text={value!} /></dd></div>,
      )}</dl>
      <div className="method-example-state"><strong>{zh ? "回到刚才的例子" : "In the running example"}</strong><InlineMath as="p" text={step.example} /></div>
      <ClaimSources claimIds={step.claimIds} report={report} />
    </section>)}
    <div className="method-controls"><button data-method-prev="" disabled={selected === 0} onClick={() => select(selected - 1)}>{zh ? "← 上一步" : "← Previous"}</button>
      <span data-method-count="" aria-live="polite">{selected + 1} / {guide.steps.length}</span>
      <button data-method-next="" disabled={selected === guide.steps.length - 1} onClick={() => select(selected + 1)}>{zh ? "下一步 →" : "Next →"}</button>
      <button data-method-all="" aria-expanded={all} onClick={() => setState(current => ({ ...current, all: !current.all }))}>{all ? zh ? "逐步阅读" : "Read step by step" : zh ? "展开全部步骤" : "Show all steps"}</button>
    </div>
  </div>;
}

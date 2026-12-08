import { LayoutCheck } from "./layout-check.js";
import { ReadingTools } from "./reading-tools.js";
import type { ConceptActions } from "../concept-reader.js";
import type { ReactNode } from "react";
import type { Report } from "../../core/schema.js";
import { sectionBlocks, sectionClaimIds, visualEntries } from "../../core/content.js";
import { dictionary, type Labels } from "../report-labels.js";
import { hasOverview, renderOverview } from "../overview-html.js";
import { MethodWalkthroughView } from "./method.js";
import { InlineMath, EvidenceButtons } from "./inline.js";
import { VisualFigure } from "./visual.js";
import { EvidenceDialogHost, EvidenceDialogMarkup } from "./evidence.js";
import { Prerequisites, ConceptList, ConceptDialogMarkup, ConceptDialogHost } from "./concepts.js";

export interface ReportViewProps {
  report: Report;
  actions?: ConceptActions;
  allowImport?: boolean;
  /** The interactive drawer owns its children in a separate React root. */
  conceptHostOnly?: boolean;
}

/** Specialized SVG and walkthrough adapters retain their own mounting boundary. */
function RendererSlot({ html, name }: { html: string; name: string }) {
  return html ? <div data-renderer-slot={name} style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: html }} /> : null;
}

function Brand() {
  return <a className="brand" href="#top"><span className="brand-mark">v<span>p</span></span>VisPaper<span className="brand-caption">PAPERS, MADE READABLE</span></a>;
}

function ReportHeader({ report, allowImport, labels }: ReportViewProps & { labels: Labels }) {
  const zh = report.reader.language === "zh";
  return <header className="topbar"><Brand /><div className="top-actions">
    {allowImport && <><button id="return-parent" hidden>{zh ? "← 返回上篇论文" : "← Back to parent paper"}</button>
      <button data-open-report="">{zh ? "打开其他讲解" : "Open another report"}</button>
      <button data-open-library="" hidden>{zh ? "书架" : "Library"}</button>
      <button data-toggle-read="" hidden>{zh ? "标记已读" : "Mark read"}</button></>}
    <button id="download-report">{labels.download} ↓</button><a href="#verification">{labels.checks} ↗</a>
  </div></header>;
}

function ReportHero({ report, labels }: { report: Report; labels: Labels }) {
  const teaching = /^(?:teaching|blocks)-paper\.(md|pdf)$/.test(report.source.fileName);
  return <section className="hero"><div className="hero-main">
    <p className="eyebrow"><span className="status-dot" />{labels.intro}</p>
    {teaching && <p className="teaching-badge">{labels.teaching}</p>}
    <InlineMath as="h1" text={report.narrative.title} />
    <InlineMath as="p" className="dek" text={report.narrative.dek} />
    <div className="hero-meta"><span>{report.reader.minutes} {labels.read}</span><span>{report.narrative.sections.length} {labels.steps}</span><span>{report.analysis.evidence.length} {report.reader.language === "zh" ? "处原文证据" : "source excerpts"}</span></div>
  </div><div className="paper-card"><span className="paper-card-top">THE PAPER / 01</span><h2>{report.source.title}</h2>
    <InlineMath as="p" text={report.analysis.oneSentence} /><span className="paper-file">↳ {report.source.fileName}</span>
  </div></section>;
}

function ReadingSidebar({ report, labels }: { report: Report; labels: Labels }) {
  return <aside className="sidebar"><p className="sidebar-label">{labels.outline}</p><nav aria-label={labels.outline}>
    {hasOverview(report) && <a href="#research-overview"><span>00</span>{report.reader.language === "zh" ? "作者与知识脉络" : "Authors & lineage"}</a>}
    {report.narrative.sections.map((section, index) => <a key={section.id} href={`#${section.id}`}><span>{String(index + 1).padStart(2, "0")}</span>{labels[section.kind]}</a>)}
  </nav><div className="reader-note"><span>{labels.onThisPage}</span><p>{report.reader.audience}</p></div></aside>;
}

function Orientation({ report, labels }: { report: Report; labels: Labels }) {
  return <section className="orientation"><p className="eyebrow">START HERE</p><h2>{labels.summary}</h2>
    <ul className="takeaways">{report.narrative.takeaways.map((item, index) => <li key={index}><InlineMath text={item} /></li>)}</ul>
    {report.version === 2 && report.teachingPlan && <details className="teaching-plan"><summary>{report.reader.language === "zh" ? "这篇讲解会回答哪些问题？" : "Questions this explanation answers"}</summary>
      <ol>{report.teachingPlan.sections.map(section => <li key={section.kind}><InlineMath text={section.question} /></li>)}</ol>
      <p>{report.teachingPlan.examplePolicy}</p>
    </details>}
    <Prerequisites report={report} />
    {!report.analysis.overview?.nodes.length && <ConceptList report={report} />}
  </section>;
}

type Section = Report["narrative"]["sections"][number];
type VisualEntries = ReturnType<typeof visualEntries>;

function ReportSection({ section, index, report, labels, visuals, actions }: { actions?: ConceptActions; section: Section; index: number; report: Report; labels: Labels; visuals: VisualEntries }) {
  const claims = sectionClaimIds(section);
  const evidenceIds = [...new Set(claims.flatMap(id => report.analysis.claims.find(claim => claim.id === id)?.evidenceIds ?? []))];
  const interpretation = claims.some(id => report.analysis.claims.find(claim => claim.id === id)?.status === "interpretation");
  const blocks: ReactNode = sectionBlocks(section).map((block, blockIndex) => block.kind === "paragraph"
    ? <div key={blockIndex} className="prose content-block"><InlineMath as="p" text={block.text} /></div>
    : <VisualFigure key={blockIndex} visual={block} id={visuals.find(entry => entry.visual === block)!.id} report={report} labels={labels} />);
  const guide = "walkthrough" in section ? section.walkthrough : undefined;
  return <section className="paper-section" id={section.id}>
    <div className="section-kicker"><span>{String(index + 1).padStart(2, "0")}</span>{labels[section.kind]}{interpretation && <small>{labels.interpretation}</small>}</div>
    <InlineMath as="h2" text={section.title} /><InlineMath as="p" className="question" text={section.question} />
    {guide ? <><MethodWalkthroughView guide={guide} report={report} /><details className="method-technical"><summary>{report.reader.language === "zh" ? "展开公式、算法细节与理论依据" : "Equations, algorithm details & theory"}</summary>{blocks}</details></> : blocks}
    <div className="takeaway"><span>↳ {labels.takeaway}</span><InlineMath as="p" text={section.takeaway} /></div>
    <ReadingTools report={report} sectionId={section.id} actions={actions} />
    <details className="section-sources"><summary>{labels.evidence} · {evidenceIds.length}</summary><div className="citations"><EvidenceButtons ids={evidenceIds} report={report} labels={labels} /></div></details>
  </section>;
}

function SourceAttribution({ report }: { report: Report }) {
  const source = report.source.attribution;
  if (!source) return null;
  if (![source.url, source.licenseUrl].every(url => /^https?:\/\//.test(url))) throw new Error("Attribution links must use HTTP(S)");
  return <div className="source-attribution"><p>{source.authors.join(" · ")}</p><p>
    <a href={source.url} target="_blank" rel="noopener noreferrer">arXiv · {source.version} ↗</a><span> · </span><a href={source.licenseUrl} target="_blank" rel="noopener noreferrer">{source.license}</a>
  </p><p>{source.adaptationNotice}</p></div>;
}

function Verification({ report, labels }: { report: Report; labels: Labels }) {
  return <section id="verification" className="verification"><p className="eyebrow">TRACE IT BACK</p><h2>{labels.checks}</h2>
    <SourceAttribution report={report} /><ul className="checks">{report.verification.checks.map((check, index) => <li key={index}><span>✓</span>{check}</li>)}</ul>
    <details><summary>{labels.caveat}</summary><ul>{report.verification.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>
    <LayoutCheck language={report.reader.language} />
    <p className="source-metadata">{report.source.fileName} · SHA-256 {report.source.sha256.slice(0, 16)}…<br />{report.generatedAt} · {report.provider}</p>
  </section>;
}

/** Shared report composition for the Viewer and the standalone HTML exporter. */
export function ReportView({ report, actions, allowImport = false, conceptHostOnly = false }: ReportViewProps) {
  const labels = dictionary[report.reader.language], visuals = visualEntries(report.narrative);
  return <><div className="reading-progress" aria-hidden="true" /><ReportHeader report={report} allowImport={allowImport} labels={labels} />
    <main id="top">
      {report.version === 2 && report.readingContext && <p className="reading-context">{report.reader.language === "zh" ? "从" : "From"} {report.readingContext.parentTitle} · {report.readingContext.conceptTerm}</p>}
      <ReportHero report={report} labels={labels} /><div className="reading-layout"><ReadingSidebar report={report} labels={labels} /><article>
        <RendererSlot name="overview" html={renderOverview(report)} /><Orientation report={report} labels={labels} />
        {report.narrative.sections.map((section, index) => <ReportSection key={section.id} section={section} index={index} report={report} labels={labels} visuals={visuals} actions={actions} />)}
        <Verification report={report} labels={labels} />
      </article></div>
    </main><footer><a className="brand" href="#top">VisPaper</a><p>{report.reader.language === "zh" ? "理解一个问题，沿着证据继续追问。" : "Understand the question. Follow the evidence."}</p><a href="#top">↑ TOP</a></footer>
    {conceptHostOnly ? <EvidenceDialogHost language={report.reader.language} /> : <EvidenceDialogMarkup language={report.reader.language} />}{conceptHostOnly ? <ConceptDialogHost report={report} /> : <ConceptDialogMarkup report={report} />}
  </>;
}

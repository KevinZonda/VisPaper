import { Fragment, type ReactNode } from "react";
import katex from "katex";
import type { Report, Visual } from "../../core/schema.js";
import type { Labels } from "../report-labels.js";
import { layoutDiagram } from "../diagram.js";
import { renderMathSymbol } from "../format.js";
import { EvidenceButtons, InlineMath } from "./inline.js";

interface VisualProps {
  visual: Visual;
  id: string;
  report: Report;
  labels: Labels;
}
type VisualOf<K extends Visual["kind"]> = Extract<Visual, { kind: K }>;
type ContentProps<K extends Visual["kind"]> = Omit<VisualProps, "visual"> & { visual: VisualOf<K> };

function Flow({ visual, id, labels }: ContentProps<"flow">) {
  return <div className="stepper" data-visual={id}>
    <div className="flow-track">{visual.steps.map((step, index) => <Fragment key={index}>
      {index > 0 && <span className="flow-arrow" aria-hidden="true">→</span>}
      <button className={`flow-step${index === 0 ? " active" : ""}`} data-step={index} aria-pressed={index === 0}>
        <span className="step-no">{String(index + 1).padStart(2, "0")}</span><InlineMath text={step.title} />
      </button>
    </Fragment>)}</div>
    <InlineMath as="p" className="step-detail" aria-live="polite" text={visual.steps[0]!.detail} />
    <div className="flow-controls">
      <button data-action="prev" disabled>{labels.previous}</button><span className="step-count">1 / {visual.steps.length}</span>
      <button data-action="next">{labels.next} →</button><button data-action="all">{labels.all}</button>
    </div>
    <ol className="full-flow" hidden>{visual.steps.map((step, index) => <li key={index}><InlineMath as="strong" text={step.title} /><InlineMath as="p" text={step.detail} /></li>)}</ol>
  </div>;
}

function Comparison({ visual }: ContentProps<"comparison">) {
  return <div className="comparison">{[visual.left, visual.right].map((side, index) => <div key={index} className={`compare-side side-${index}`}>
    <InlineMath as="p" className="compare-label" text={`${index === 0 ? "A" : "B"} / ${side.title}`} />
    <ol>{side.steps.map((step, stepIndex) => <li key={stepIndex}><InlineMath as="strong" text={step.title} /><InlineMath as="p" text={step.detail} /></li>)}</ol>
  </div>)}</div>;
}

function Chart({ visual, id, report, labels }: ContentProps<"chart">) {
  return <>
    <div className="chart" id={`chart-${id}`} role="img" aria-label={visual.label} />
    <details open className="chart-data"><summary>{labels.data}</summary><div className="table-scroll"><table>
      <thead><tr><th>{visual.xLabel}</th><th>{visual.yLabel}{visual.unit ? ` (${visual.unit})` : ""}</th><th>{labels.source}</th></tr></thead>
      <tbody>{visual.data.map((row, index) => <tr key={index}>
        <InlineMath as="td" text={row.label} /><td className="number">{row.value}</td>
        <td><EvidenceButtons ids={[row.evidenceId]} report={report} labels={labels} /></td>
      </tr>)}</tbody>
    </table></div></details>
  </>;
}

function Conditions({ text, labels }: { text: string; labels: Labels }) {
  return <p className="comparison-conditions"><strong>{labels.conditions}</strong> · <InlineMath text={text} /></p>;
}

function Table({ visual, report, labels }: ContentProps<"table">) {
  return <><Conditions text={visual.conditions} labels={labels} />
    <div className="table-scroll" tabIndex={0} aria-label={visual.label}><table className="report-table">
      <thead><tr><th scope="col"><InlineMath text={visual.rowLabel} /></th>{visual.columns.map(column =>
        <th key={column.id} scope="col"><InlineMath text={`${column.label}${column.unit ? ` (${column.unit})` : ""}`} /></th>)}</tr></thead>
      <tbody>{visual.rows.map((row, index) => <tr key={index}>
        <th scope="row"><InlineMath text={row.label} /></th>
        {visual.columns.map(column => {
          const cell = row.cells.find(item => item.columnId === column.id)!;
          return <td key={column.id}>
            <InlineMath className={`cell-value${typeof cell.value === "number" ? " number" : ""}`} text={String(cell.value)} />
            <div className="cell-sources"><EvidenceButtons ids={cell.evidenceIds} report={report} labels={labels} /></div>
          </td>;
        })}
      </tr>)}</tbody>
    </table></div>
  </>;
}

function Plot({ visual, id, report, labels }: ContentProps<"plot">) {
  return <><Conditions text={visual.conditions} labels={labels} />
    <div className={`chart plot-${visual.chartType}`} id={`chart-${id}`} role="img" aria-label={visual.label} />
    <details open className="chart-data"><summary>{labels.data}</summary><div className="table-scroll"><table>
      <thead><tr><th scope="col">{labels.series}</th><th scope="col">{visual.xLabel}{visual.xUnit ? ` (${visual.xUnit})` : ""}</th>
        <th scope="col">{visual.yLabel}{visual.yUnit ? ` (${visual.yUnit})` : ""}</th><th scope="col">{labels.source}</th></tr></thead>
      <tbody>{visual.data.map((point, index) => <tr key={index}><td>{point.series}</td><td className="number">{point.x}</td><td className="number">{point.y}</td>
        <td><EvidenceButtons ids={[point.evidenceId]} report={report} labels={labels} /></td></tr>)}</tbody>
    </table></div></details>
  </>;
}

function Diagram({ visual, id, report, labels }: ContentProps<"diagram">) {
  const layout = layoutDiagram(visual);
  return <div className="diagram" data-visual={id}>
    <p className="diagram-hint">{labels.selectNode}</p>
    <div className="diagram-scroll" tabIndex={0} aria-label={visual.label}>
      <div className="diagram-board" style={{ width: layout.width, height: layout.height }}>
        <svg className="diagram-links" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
          <defs><marker id={`arrow-${id}`} viewBox="0 0 8 8" refX={8} refY={4} markerWidth={8} markerHeight={8} orient="auto-start-reverse"><path d="M 0 0 L 8 4 L 0 8 z" /></marker></defs>
          {layout.edges.map(({ path }, index) => <path key={index} className="diagram-edge" d={path} markerEnd={`url(#arrow-${id})`} />)}
        </svg>
        {layout.nodes.map(({ node, x, y }) => {
          const index = visual.nodes.findIndex(item => item.id === node.id);
          return <button key={node.id} className={`diagram-node${index === 0 ? " active" : ""}`} data-node={index} aria-pressed={index === 0}
            style={{ left: x, top: y, width: layout.nodeWidth, height: layout.nodeHeight }}><InlineMath text={node.label} /></button>;
        })}
      </div>
    </div>
    {visual.nodes.map((node, index) => <div key={node.id} className="diagram-detail" data-node-detail={index} hidden={index !== 0}>
      <InlineMath as="h4" text={node.label} /><InlineMath as="p" text={node.detail} />
      <div className="citations"><EvidenceButtons ids={node.evidenceIds} report={report} labels={labels} /></div>
    </div>)}
    <details className="diagram-relations"><summary>{labels.relations}</summary><ol>{visual.edges.map((edge, index) => <li key={index}>
      <p><InlineMath as="strong" text={`${visual.nodes.find(node => node.id === edge.from)!.label} → ${visual.nodes.find(node => node.id === edge.to)!.label}`} /><br /><InlineMath text={edge.label} /></p>
      <div className="citations"><EvidenceButtons ids={edge.evidenceIds} report={report} labels={labels} /></div>
    </li>)}</ol></details>
  </div>;
}

function Equation({ visual }: ContentProps<"equation">) {
  const equation = katex.renderToString(visual.latex, { throwOnError: false, trust: false, displayMode: true, output: "mathml" });
  return <><div className="equation" dangerouslySetInnerHTML={{ __html: equation }} />
    <dl className="variables">{visual.variables.map((item, index) => <div key={index}>
      <dt dangerouslySetInnerHTML={{ __html: renderMathSymbol(item.symbol) }} /><dd><InlineMath text={item.meaning} /></dd>
    </div>)}</dl>
  </>;
}

/** Declarative visual markup; reader adapters own chart drawing and interaction. */
export function VisualFigure({ visual, id, report, labels }: VisualProps) {
  if (visual.kind === "none") return null;
  let content: ReactNode;
  switch (visual.kind) {
    case "flow": content = <Flow visual={visual} id={id} report={report} labels={labels} />; break;
    case "comparison": content = <Comparison visual={visual} id={id} report={report} labels={labels} />; break;
    case "chart": content = <Chart visual={visual} id={id} report={report} labels={labels} />; break;
    case "table": content = <Table visual={visual} id={id} report={report} labels={labels} />; break;
    case "plot": content = <Plot visual={visual} id={id} report={report} labels={labels} />; break;
    case "diagram": content = <Diagram visual={visual} id={id} report={report} labels={labels} />; break;
    case "equation": content = <Equation visual={visual} id={id} report={report} labels={labels} />; break;
    case "source": content = <button className="source-image-trigger" data-page={visual.page}>
      <img data-source-page={visual.page} alt={`${labels.original} ${visual.page}`} loading="lazy" /><span>{labels.original} {visual.page} ↗</span>
    </button>; break;
  }
  const kindLabel = visual.kind === "chart" || visual.kind === "plot" || visual.kind === "table" ? labels.measurement
    : visual.kind === "equation" ? labels.equation : visual.kind === "source" ? labels.original : labels.schematic;
  return <figure className={`visual visual-${visual.kind}`}>
    <figcaption><span className="visual-type">{kindLabel}</span><InlineMath as="h3" text={visual.label} /></figcaption>
    {content}<InlineMath as="p" className="visual-note" text={visual.note} />
    <div className="citations"><EvidenceButtons ids={visual.evidenceIds} report={report} labels={labels} /></div>
  </figure>;
}

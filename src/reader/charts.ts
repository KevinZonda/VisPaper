import type { TopLevelSpec } from "vega-lite";
import type { Visual } from "../core/schema.js";

type Chart = Extract<Visual, { kind: "chart" | "plot" }>;
const axisTitle = (label: string, unit: string): string => `${label}${unit ? ` (${unit})` : ""}`;

/** Only explicit reported values reach Vega; the report cannot provide a spec. */
export function chartSpec(visual: Chart, width: number): TopLevelSpec {
  const common = {
    $schema: "https://vega.github.io/schema/vega-lite/v6.json",
    width: Math.max(160, width - 90),
    config: {
      background: "transparent",
      view: { stroke: null },
      axis: {
        labelFont: "system-ui", titleFont: "system-ui", labelFontSize: 12, titleFontSize: 12,
        gridColor: "#e2e7e3", domain: false, tickColor: "#e2e7e3", labelColor: "#52625e", titleColor: "#52625e",
      },
      legend: { orient: "bottom" as const, columns: 1, labelLimit: 180, title: null },
    },
  };
  if (visual.kind === "chart") return {
    ...common,
    height: Math.max(140, visual.data.length * 42),
    data: { values: visual.data },
    mark: { type: "bar", cornerRadiusEnd: 4, color: "#416e68", size: 22 },
    encoding: {
      y: { field: "label", type: "nominal", sort: null, title: null, axis: { labelLimit: 200 } },
      x: { field: "value", type: "quantitative", title: axisTitle(visual.yLabel, visual.unit), scale: { zero: true } },
      tooltip: [{ field: "label", title: visual.xLabel }, { field: "value", title: visual.yLabel }, { field: "evidenceId", title: "Evidence" }],
    },
  };
  return {
    ...common,
    height: 240,
    data: { values: visual.data },
    mark: visual.chartType === "line"
      ? { type: "line", point: true, interpolate: "linear" }
      : { type: "point", filled: true, size: 80, opacity: 0.9 },
    encoding: {
      x: { field: "x", type: "quantitative", title: axisTitle(visual.xLabel, visual.xUnit), scale: { zero: false }, axis: { tickCount: 5 } },
      y: { field: "y", type: "quantitative", title: axisTitle(visual.yLabel, visual.yUnit), scale: { zero: false } },
      color: { field: "series", type: "nominal", scale: { range: ["#416e68", "#d8774e", "#6779a8", "#9c6b90", "#a48639", "#53869a", "#847e6b", "#7c9854"] } },
      ...(visual.chartType === "line" ? { order: { field: "x", type: "quantitative" as const, sort: "ascending" as const } } : {}),
      tooltip: [{ field: "series", title: "Series" }, { field: "x", title: axisTitle(visual.xLabel, visual.xUnit) }, { field: "y", title: axisTitle(visual.yLabel, visual.yUnit) }, { field: "evidenceId", title: "Evidence" }],
    },
  };
}

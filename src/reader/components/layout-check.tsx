import { useEffect, useRef, useState } from "react";
import { auditReaderLayout, type LayoutAudit } from "../layout-audit.js";
export function LayoutCheck({ language }: { language: "zh" | "en" }) {
  const [audit, setAudit] = useState<LayoutAudit>(), host = useRef<HTMLDetailsElement>(null);
  const zh = language === "zh";
  function inspect() {
    const root = host.current?.closest<HTMLElement>("#reader-root,#offline-reader-root");
    if (root) setAudit(auditReaderLayout(root));
  }
  useEffect(() => {
    const timer = setTimeout(inspect, 1500);
    return () => clearTimeout(timer);
  }, []);
  return <details className="layout-check" ref={host}><summary>{zh ? "当前页面的显示检查" : "Display checks for this viewport"}</summary>
    <p>{zh ? "检查公式渲染、图表、页面溢出和知识图大小。科学含义与事实审查另行记录。" : "Checks math rendering, charts, overflow and graph size. Scientific fidelity is reviewed separately."}</p>
    <button onClick={inspect}>{zh ? "重新检查当前视口" : "Check current viewport"}</button>
    {audit && <><p>{audit.width} × {audit.height} · {audit.findings.length ? (zh ? "请查看以下提示" : "See findings below") : (zh ? "当前检查未发现问题" : "No issues found by these checks")}</p>
      <ul>{audit.findings.map((finding, index) => <li key={index}>{finding.severity === "error" ? "!" : "△"} {finding.message}</li>)}</ul></>}
  </details>;
}

import katex from "katex";

export const escapeHTML = (value: string): string => value.replace(
  /[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
);

function renderLatex(latex: string): string {
  if (!latex.trim() || latex.length > 2000) throw new Error("Invalid formula length");
  let blocked = false;
  const rendered = katex.renderToString(latex, {
    output: "mathml", displayMode: false, strict: "error", throwOnError: true,
    trust: () => { blocked = true; return false; },
    maxExpand: 1000, maxSize: 10,
  });
  if (blocked) throw new Error("Untrusted math command");
  return rendered;
}

/** Equation variable symbols are LaTeX fields, including historical unwrapped values. */
export function renderMathSymbol(value: string): string {
  const trimmed = value.trim();
  const latex = /^\$([^$]+)\$$/.exec(trimmed)?.[1]
    ?? /^\\\(([\s\S]*)\\\)$/.exec(trimmed)?.[1] ?? trimmed;
  try { return renderLatex(latex); }
  catch { return escapeHTML(value); }
}

/** Typeset explicitly delimited inline math; ordinary text and invalid math stay escaped. */
export function renderInlineMath(value: string): string {
  // Dollar delimiters follow the no-inner-whitespace/no-following-digit convention,
  // so ordinary prices such as "$5 and $10" remain text. Do not infer bare subscripts.
  const pattern = /\\\(([^\n]*?)\\\)|(?<![\\$])\$(?![\s$])((?:\\[^\n]|[^\\$\n])+?)(?<!\s)\$(?![\d$])/g;
  let html = "", offset = 0;
  for (const match of value.matchAll(pattern)) {
    html += escapeHTML(value.slice(offset, match.index));
    const latex = match[1] ?? match[2]!;
    try {
      html += renderLatex(latex);
    } catch { html += escapeHTML(match[0]); }
    offset = match.index + match[0].length;
  }
  return html + escapeHTML(value.slice(offset));
}

import katex from "katex";

export const escapeHTML = (value: string): string => value.replace(
  /[&<>"']/g,
  char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
);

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
      if (!latex.trim() || latex.length > 2000) throw new Error("Invalid inline formula length");
      let blocked = false;
      const rendered = katex.renderToString(latex, {
        output: "mathml", displayMode: false, strict: "error", throwOnError: true,
        trust: () => { blocked = true; return false; },
        maxExpand: 1000, maxSize: 10,
      });
      if (blocked) throw new Error("Untrusted inline command");
      html += rendered;
    } catch { html += escapeHTML(match[0]); }
    offset = match.index + match[0].length;
  }
  return html + escapeHTML(value.slice(offset));
}

/** Locate a proposed quotation and restore the source's original typography.
 * This accepts typographic quotes and PDF line-end word breaks, never reordered
 * words, omitted sentences, a different page, or a paraphrase.
 */
function indexed(
  text: string,
  joinWordBreaks: boolean,
  foldCase = false,
): { value: string; starts: number[]; ends: number[] } {
  let value = "";
  const starts: number[] = [],
    ends: number[] = [];
  for (let i = 0; i < text.length;) {
    const start = i,
      point = String.fromCodePoint(text.codePointAt(i)!);
    i += point.length;
    if (
      joinWordBreaks &&
      point === "-" &&
      /\p{L}/u.test(text[start - 1] ?? "") &&
      /^\s*\n\s*\p{Ll}/u.test(text.slice(i))
    )
      continue;
    let normalized = point
      .normalize("NFKC")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[\s\u00ad\u200b]/g, "");
    if (foldCase) normalized = normalized.toLowerCase();
    value += normalized;
    for (let j = 0; j < normalized.length; j++) {
      starts.push(start);
      ends.push(i);
    }
  }
  return { value, starts, ends };
}

/** Search normalization keeps offsets into the original contiguous source. */
export function findSourceSpans(query: string, pageText: string, limit = 6): { start: number; end: number }[] {
  const source = indexed(pageText, true, true), needle = indexed(query, true, true).value;
  const spans: { start: number; end: number }[] = [];
  if (!needle) return spans;
  for (let from = 0; spans.length < limit;) {
    const index = source.value.indexOf(needle, from);
    if (index < 0) break;
    spans.push({ start: source.starts[index]!, end: source.ends[index + needle.length - 1]! });
    from = index + needle.length;
  }
  return spans;
}

export function groundSourceQuote(
  quote: string,
  pageText: string,
): string | undefined {
  for (const joinWordBreaks of [false, true]) {
    const source = indexed(pageText, joinWordBreaks),
      query = indexed(quote, joinWordBreaks).value;
    if (!query) return undefined;
    const index = source.value.indexOf(query);
    if (index < 0) continue;
    return pageText
      .slice(source.starts[index], source.ends[index + query.length - 1])
      .replace(/\s+/g, " ")
      .trim();
  }
  return undefined;
}

export function groundQuotes<T extends { page: number; quote: string }>(
  items: T[],
  pages: { number: number; text: string }[],
): T[] {
  return items.map((item) => {
    const page = pages.find((page) => page.number === item.page);
    const quote = page ? groundSourceQuote(item.quote, page.text) : undefined;
    return quote && quote.length <= 1000 ? { ...item, quote } : item;
  });
}

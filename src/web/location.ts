export interface ViewerLocation { book?: string; tab?: "library" | "recent" | "queue" }

export function readViewerLocation(search: string): ViewerLocation {
  const params = new URLSearchParams(search), book = params.get("book"), tab = params.get("tab");
  return {
    ...(book && /^[a-f0-9]{64}$/.test(book) ? { book } : {}),
    ...(tab === "library" || tab === "recent" || tab === "queue" ? { tab } : {}),
  };
}

/** Keep the selected view in the URL; connection credentials stay in memory. */
export function replaceViewerLocation(view: ViewerLocation, hash = location.hash): void {
  const url = new URL(location.href);
  url.searchParams.delete("book"); url.searchParams.delete("tab");
  if (view.book) url.searchParams.set("book", view.book);
  else if (view.tab) url.searchParams.set("tab", view.tab);
  url.hash = hash;
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

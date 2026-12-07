import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Report } from "./schema.js";
import type { MethodWalkthrough } from "./method-schema.js";
import { MethodWalkthroughView } from "./react/method.js";

export { methodStepId } from "./method-ids.js";

/** Server-only compatibility entry; browser components import the JSX view. */
export function renderMethodWalkthrough(guide: MethodWalkthrough, report: Report): string {
  return renderToStaticMarkup(createElement(MethodWalkthroughView, { guide, report }));
}

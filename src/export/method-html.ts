import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Report } from "../core/schema.js";
import type { MethodWalkthrough } from "../core/method-schema.js";
import { MethodWalkthroughView } from "../reader/components/method.js";

export { methodStepId } from "../reader/method-ids.js";

/** Server-only compatibility entry; browser components import the JSX view. */
export function renderMethodWalkthrough(guide: MethodWalkthrough, report: Report): string {
  return renderToStaticMarkup(createElement(MethodWalkthroughView, { guide, report }));
}

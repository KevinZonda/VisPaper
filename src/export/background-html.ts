import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Report } from "../core/schema.js";
import type { Concept } from "../core/background-schema.js";
import { Prerequisites, PrerequisiteCard, ConceptList, ConceptDialogMarkup, ConceptCard } from "../reader/components/concepts.js";

export const renderPrerequisites = (report: Report): string => renderToStaticMarkup(createElement(Prerequisites, { report }));
export const renderPrerequisiteCard = (report: Report, index: number): string => renderToStaticMarkup(createElement(PrerequisiteCard, { report, index }));
export const renderConceptList = (report: Report): string => renderToStaticMarkup(createElement(ConceptList, { report }));
export const renderConceptDialog = (report: Report): string => renderToStaticMarkup(createElement(ConceptDialogMarkup, { report }));
export const renderConceptCard = (report: Report, concept: Concept): string => renderToStaticMarkup(createElement(ConceptCard, { report, concept }));

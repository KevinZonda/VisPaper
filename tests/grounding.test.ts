import { test } from "node:test";
import assert from "node:assert/strict";
import { groundSourceQuote, groundQuotes } from "../src/core/grounding.js";
import { normalize } from "../src/core/validation.js";

test("restores PDF typography instead of editing the source quotation", () => {
  const source = "The model’s answer depends on its “prior”.";
  assert.equal(
    groundSourceQuote('model\'s answer depends on its "prior"', source),
    "model’s answer depends on its “prior”",
  );
});
test("restores a line-broken word as an exact source span", () => {
  const source = "Documents can con-\ntradict pretraining knowledge.";
  const quote = groundSourceQuote(
    "can contradict pretraining knowledge",
    source,
  );
  assert.equal(quote, "can con- tradict pretraining knowledge");
  assert.ok(normalize(source).includes(normalize(quote!)));
});
test("cannot invent words, join nonadjacent passages or borrow a different page", () => {
  assert.equal(
    groundSourceQuote("raises accuracy to 99%", "raises accuracy to 71%"),
    undefined,
  );
  assert.equal(groundSourceQuote("first last", "first middle last"), undefined);
  const quote = {
    page: 2,
    quote: "The original adapter carries useful information.",
  };
  assert.deepEqual(groundQuotes([quote], [{ number: 1, text: quote.quote }]), [
    quote,
  ]);
});

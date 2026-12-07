VISPAPER / FICTIONAL TEACHING MATERIAL

Windowed Evidence Retrieval: A Teaching Example

This is a fictional teaching paper authored for the VisPaper demo. All methods, measurements, and
experimental conditions below are illustrative. They are not findings from a published research study.

Background

The teaching task is to answer a question using a short document collection and attach the source
passage to the answer. A retrieval system splits documents into passages and ranks passages
against the question. In this task an answer is acceptable only if its cited passage includes both the
answer and its qualifying condition.

Problem

A relevant sentence can depend on a condition stated in the preceding sentence. Retrieving the
answer sentence alone can remove that condition. The running example is a policy document: "For
members with an annual plan, refunds are available within 30 days. Monthly plans are
non-refundable." The question is whether a monthly member can receive a refund. Returning "refunds
are available within 30 days" without its condition is insufficient.





Teaching example - all measurements are fictional | Page 1
<!-- page -->
VISPAPER / FICTIONAL TEACHING MATERIAL

Prior approach

The baseline divides each document into independent passages, scores each passage against the
question, and returns the three highest-ranked passages. It preserves a passage identifier but does
not attach neighboring passages. This makes the retrieved context compact, but a condition in a
neighboring passage can be absent.

Proposed method

The windowed method uses the same passage splitter and the same ranking scores as the baseline. It
retrieves the same three seed passages, attaches one neighboring passage on each side of each
seed within the same document, and merges overlapping windows. The combined context is returned
with the identifiers of all included passages. No trained model weights are changed in this teaching
example.

The pipeline has four steps: rank passages, select three seeds, attach same-document neighbors, and
merge overlapping windows while preserving passage identifiers. The example window size is fixed at
one passage on each side. It is not an optimized hyperparameter.





Teaching example - all measurements are fictional | Page 2
<!-- page -->
VISPAPER / FICTIONAL TEACHING MATERIAL

Illustrative experiment

The illustrative evaluation uses the same fixed set of 100 questions for both methods. Each question
has an annotated answer passage and a qualifying condition. Success is the number of questions for
which the retrieved context contains both. All values are fictional and exist only to demonstrate faithful
chart rendering.

Baseline independent passages: 72 successful questions out of 100.
Windowed retrieval: 84 successful questions out of 100.
Baseline independent passages: mean retrieved context length 180 tokens.
Windowed retrieval: mean retrieved context length 420 tokens.

Both methods use the same document collection, question set, ranking function, and three seed
passages. Context length increases when neighbors are added. The numbers do not establish
statistical significance, production performance, or superiority on other collections. No confidence
interval or repeated-run variance is reported.





Teaching example - all measurements are fictional | Page 3
<!-- page -->
VISPAPER / FICTIONAL TEACHING MATERIAL

Limitations

The teaching method assumes that a useful qualifying condition occurs within one neighboring
passage in the same document. It cannot recover a condition that is farther away or in another
document. Neighbors may add irrelevant text, and a larger retrieved context can exceed a
downstream context budget. The example does not test latency, answer-generation accuracy, or
robustness to contradictory documents.

This teaching paper supports only a demonstration of evidence-linked explanation. Its fictional
evaluation cannot support a claim about an actual retrieval system.





Teaching example - all measurements are fictional | Page 4
<!-- page -->
VISPAPER / FICTIONAL COMPONENT DEMONSTRATION

Additional illustrative study - all measurements are fictional

This separate fictional extension supplies exact observations for the component demo. It does not
change the fixed-window experiment on pages 1-4 and makes no claim about a real retrieval system.
All observations below use the same document collection, the same 100 teaching questions, and the
same ranking function. A successful question requires both the answer and its qualifying condition.

With window radius 0, windowed retrieval returned complete evidence for 72 of the same 100 teaching questions.
With window radius 1, windowed retrieval returned complete evidence for 84 of the same 100 teaching questions.
With window radius 2, windowed retrieval returned complete evidence for 86 of the same 100 teaching questions.

At window radius 0, the mean retrieved context length was 180 tokens and 72 questions succeeded.
At window radius 1, the mean retrieved context length was 420 tokens and 84 questions succeeded.
At window radius 2, the mean retrieved context length was 650 tokens and 86 questions succeeded.

These observations illustrate coordinate pairing and a larger-context trade-off. No confidence intervals,
repeat-run variance, latency or answer-generation accuracy were measured. Straight segments connect
observed points in the demonstration; they do not supply measurements between those points.

"""Create a visibly labeled fictional PDF for end-to-end integration checks."""
from pathlib import Path
import re
import pymupdf

root = Path(__file__).resolve().parent.parent
source = (root / 'tests/fixtures/teaching-paper.md').read_text()
doc = pymupdf.open()
for i, text in enumerate(re.split(r'\n<!--\s*page\s*-->\n', source), 1):
    page = doc.new_page(width=595, height=842)
    page.insert_text((48, 35), 'VISPAPER / FICTIONAL TEACHING MATERIAL', fontsize=9, color=(.25, .43, .39))
    clean = re.sub(r'^#+\s*', '', text.strip(), flags=re.M)
    remaining = page.insert_textbox(pymupdf.Rect(48, 60, 547, 780), clean, fontsize=11, lineheight=1.45, fontname='helv', color=(.12, .2, .17))
    if remaining < 0:
        raise RuntimeError(f'Teaching page {i} overflowed by {-remaining} points')
    page.insert_text((48, 810), f'Teaching example - all measurements are fictional | Page {i}', fontsize=9, color=(.4, .45, .4))
doc.set_metadata({'title': 'Windowed Evidence Retrieval: A Teaching Example', 'author': 'VisPaper teaching fixture'})
doc.save(root / 'tests/fixtures/teaching-paper.pdf')

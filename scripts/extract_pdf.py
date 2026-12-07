"""Local extraction only. Emit text + page renders; no model credentials required."""
import json
import sys
from pathlib import Path

try:
    import pymupdf
except ImportError:
    print('Missing PyMuPDF. Install with: python3 -m pip install pymupdf', file=sys.stderr)
    sys.exit(2)

source, destination = Path(sys.argv[1]), Path(sys.argv[2])
destination.mkdir(parents=True, exist_ok=True)
with pymupdf.open(source) as doc:
    if doc.needs_pass:
        raise RuntimeError('Encrypted PDF: provide an unlocked copy.')
    if len(doc) > 250:
        raise RuntimeError('PDF exceeds the 250-page limit. Split the relevant paper first.')
    pages = []
    for number, page in enumerate(doc, 1):
        text = page.get_text(sort=True)
        image = f'page-{number}.jpg'
        scale = min(1.6, 1400 / max(page.rect.width, page.rect.height))
        page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False).save(destination / image, jpg_quality=78)
        pages.append({'number': number, 'text': text, 'image': image})
    print(json.dumps({'pages': pages, 'title': doc.metadata.get('title') or source.stem}, ensure_ascii=False))

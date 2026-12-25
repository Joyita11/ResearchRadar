"""Extract text from local uploads and select relevant passages for a run."""
from __future__ import annotations
import base64
import binascii
from io import BytesIO
import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .models import ProjectDocument

MAX_BYTES = 5 * 1024 * 1024
MAX_TEXT = 150_000
STOP_WORDS = {
    "about", "after", "and", "are", "for", "from", "how", "into", "market",
    "that", "the", "their", "this", "what", "when", "where", "which", "with",
}


def extract_text(name: str, encoded: str) -> tuple[str, str]:
    name = name.replace("\\", "/").split("/")[-1].strip()
    if not name or len(name) > 200:
        raise ValueError("Provide a file name of up to 200 characters.")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("The file could not be decoded.") from exc
    if len(raw) > MAX_BYTES:
        raise ValueError("Files must be 5 MB or smaller.")
    suffix = name.rsplit(".", 1)[-1].lower()
    if suffix in {"txt", "md"}:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("Text files must use UTF-8 encoding.") from exc
    elif suffix == "pdf":
        from pypdf import PdfReader
        try:
            reader = PdfReader(BytesIO(raw))
            if reader.is_encrypted:
                raise ValueError("Encrypted PDFs are not supported.")
            if len(reader.pages) > 100:
                raise ValueError("PDFs must contain at most 100 pages.")
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError("The PDF could not be read.") from exc
    else:
        raise ValueError("Use a .txt, .md or .pdf file.")
    text = text.replace("\x00", "").strip()
    if not text:
        raise ValueError("No readable text found. Scanned PDFs need OCR first.")
    if len(text) > MAX_TEXT:
        raise ValueError("Extracted text exceeds the 150,000 character limit.")
    return name, text


def words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]{3,}", text.lower())) - STOP_WORDS


def document_evidence(documents: list[ProjectDocument], question: str) -> list[dict]:
    terms = words(question)
    evidence = []
    for document in documents:
        chunks = [document.text[i:i + 1600] for i in range(0, len(document.text), 1400)]
        ranked = sorted(
            ((len(words(chunk) & terms), i, chunk) for i, chunk in enumerate(chunks)),
            key=lambda item: (-item[0], item[1]),
        )
        for score, index, chunk in ranked[:2]:
            if score:
                evidence.append({
                    "source_type": "Document", "title": document.name,
                    "reference": f"document:{document.id}#passage-{index + 1}",
                    "excerpt": chunk, "published": None,
                })
    return evidence

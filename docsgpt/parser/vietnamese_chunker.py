"""Structure-aware Vietnamese administrative document chunking."""

import re
from pathlib import PurePath
from typing import TYPE_CHECKING

from docsgpt.parser.chunking_creator import ChunkerCreator
from docsgpt.parser.chunking_strategies import (
    _BaseStrategyChunker,
    RecursiveChunker,
)
from docsgpt.parser.schema.base import Document
from docsgpt.parser.vietnamese_text import (
    normalize_vietnamese,
    detect_structure,
)
from docsgpt.parser.vietnamese_metadata import extract_metadata
from docsgpt.vectorstore.vietnamese_tokenizer import remove_accents

if TYPE_CHECKING:
    from docsgpt.storage.db.source_config import ChunkingConfig


def is_vietnamese_regulation_pdf(document: Document) -> bool:
    """Recognize a regulation using both front matter and repeated legal headings."""
    source = (document.extra_info or {}).get("source") or ""
    if not isinstance(source, str) or PurePath(source).suffix.lower() != ".pdf" or not document.text:
        return False
    text = normalize_vietnamese(document.text)
    front_matter = remove_accents(" ".join(text.splitlines()[:60])).casefold()
    if not re.search(r"\bquy (?:che|dinh)\b", front_matter):
        return False
    headings = detect_structure(text)
    articles = {item["identifier"] for item in headings if item["type"] == "article"}
    return len(articles) >= 3 and any(item["type"] == "chapter" for item in headings)


def chunk_local_upload(documents: list[Document], cfg: "ChunkingConfig", *, campus: bool) -> list[Document]:
    """Keep the selected strategy, upgrading conventional campus PDF uploads when identifiable."""
    classic = cfg.strategy == "classic_chunk" and not cfg.duplicate_headers

    def make_chunker(strategy: str):
        return ChunkerCreator.create_chunker(
            strategy,
            chunking_strategy=strategy,
            max_tokens=cfg.max_tokens,
            min_tokens=cfg.min_tokens,
            chunk_overlap=cfg.chunk_overlap,
            duplicate_headers=cfg.duplicate_headers,
        )

    default_chunker = make_chunker(cfg.strategy)
    if not campus or not classic:
        return default_chunker.chunk(documents=documents)
    regulation_chunker = None
    output = []
    for document in documents:
        if is_vietnamese_regulation_pdf(document):
            if regulation_chunker is None:
                regulation_chunker = make_chunker("vietnamese_legal_chunk")
            output.extend(regulation_chunker.chunk(documents=[document]))
        else:
            output.extend(default_chunker.chunk(documents=[document]))
    return output


class VietnameseLegalChunker(_BaseStrategyChunker):
    """Split Vietnamese regulations along legal structure boundaries."""

    def chunk(self, documents: list[Document]) -> list[Document]:
        output = []

        for doc in documents:
            if not doc.text or not doc.text.strip():
                continue

            text = normalize_vietnamese(doc.text)
            metadata = extract_metadata(text)
            structures = detect_structure(text)

            has_articles = any(
                item["type"] == "article"
                for item in structures
            )

            extra = dict(doc.extra_info or {})

            for key in (
                "document_number",
                "issued_date",
                "document_type",
            ):
                if metadata[key] is not None:
                    extra[f"vn_candidate_{key}"] = metadata[key]

            extra["vn_metadata_verified"] = False
            extra["vn_chunking_strategy"] = "vietnamese_legal_chunk"

            if not has_articles:
                fallback = RecursiveChunker(
                    max_tokens=self.max_tokens,
                    min_tokens=self.min_tokens,
                    chunk_overlap=self.chunk_overlap,
                )

                output.extend(fallback.chunk([
                    Document(
                        text=text,
                        doc_id=doc.doc_id,
                        extra_info=extra,
                    )
                ]))
                continue

            headings = {
                item["line"]: item
                for item in structures
            }

            levels = [
                "chapter",
                "section",
                "article",
                "clause",
                "point",
            ]

            context = {}
            buffer = []
            part_index = 0

            def flush():
                nonlocal part_index

                body = "\n".join(buffer).strip()

                if not body:
                    buffer.clear()
                    return

                for piece in self._split_by_tokens(body):
                    if not piece.strip():
                        continue

                    output.append(
                        Document(
                            text=piece,
                            doc_id=(
                                f"{doc.doc_id}-{part_index}"
                                if doc.doc_id else None
                            ),
                            extra_info={
                                **extra,
                                **{
                                    f"vn_{key}": value
                                    for key, value in context.items()
                                },
                                "token_count": self._token_count(piece),
                            },
                        )
                    )
                    part_index += 1

                buffer.clear()

            for line_number, line in enumerate(
                text.splitlines(), 1
            ):
                heading = headings.get(line_number)

                if heading:
                    kind = heading["type"]

                    if kind == "clause" and "article" not in context:
                        heading = None

                    if kind == "point" and "clause" not in context:
                        heading = None

                if heading:
                    flush()

                    kind = heading["type"]
                    level = levels.index(kind)

                    for lower in levels[level + 1:]:
                        context.pop(lower, None)

                    context[kind] = heading["identifier"]

                buffer.append(line)

            flush()

        return output


ChunkerCreator.register(
    "vietnamese_legal_chunk",
    VietnameseLegalChunker,
)

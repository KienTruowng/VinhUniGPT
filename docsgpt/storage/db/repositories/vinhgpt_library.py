"""Persistence helpers shared by library publication, review and source permissions."""

import json
import re
import unicodedata
from uuid import UUID

from sqlalchemy import Connection, case, func, select
from sqlalchemy.dialects.postgresql import insert

from docsgpt.security.vinhgpt_acl import AccessLevel
from docsgpt.storage.db.models import (
    sources_table as sources,
    vinhgpt_library_proposals_table as proposals,
    vinhgpt_source_acl_table as acl,
)
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository


def default_library_sources(conn: Connection, user_id: str) -> list[str]:
    """Return published campus-wide PDFs for a new personal university chat."""
    if not VinhGPTACLRepository(conn).get_role(user_id):
        return []
    ids = conn.execute(select(sources.c.id).join(acl, acl.c.source_id == sources.c.id).where(
        acl.c.in_library, acl.c.access_level == AccessLevel.PUBLIC, sources.c.type == "local",
        func.left(sources.c.user_id, 8) != "__team__",
    ).order_by(acl.c.updated_at.desc(), sources.c.id).limit(10)).scalars().all()
    return [str(source_id) for source_id in ids]


def catalog_facts(conn: Connection, source_ids: list[str], *, extended: bool = False) -> dict[str, dict]:
    """Return the checked identifying fields of already authorized publications."""
    if not source_ids:
        return {}
    rows = conn.execute(select(sources.c.id, sources.c.name, acl.c.library_metadata)
                        .join(sources, sources.c.id == acl.c.source_id)
                        .where(acl.c.in_library, acl.c.source_id.in_([UUID(sid) for sid in source_ids]))).all()
    facts = {}
    for source_id, name, metadata in rows:
        keys = ("number", "issuer", "issued_on", "effective_on", "document_type", "description")
        if extended:
            keys += ("signatory", "expires_on", "effective_state", "audience", "program", "level", "scope",
                     "cohorts", "publication_url", "version_label", "verification_notes")
        fields = {key: metadata[key] for key in keys
                  if metadata.get(key)}
        if fields:
            facts[str(source_id)] = {"title": metadata.get("title") or name, **fields}
    return facts


_IDENTIFIER_TAIL = re.compile(r"\s*/\s*((?:[0-9]{2,4}\s*/\s*)?[A-ZĐ]+(?:\s*[-‐‑‒–—−]\s*[A-ZĐ0-9]+)*)(?![\w-])", re.I)
_OCR_NUMBER_FIELD = re.compile(r"(?im)^[ \t]*s[ốóo][ \t]*:\s*(\$?[0-9]+)")


def _identifier_tail(value: str) -> str:
    """Normalize layout, spacing and dash glyphs without changing digits."""
    return re.sub(r"[‐‑‒–—−]", "-", re.sub(r"\s+", "", value))


def catalog_identity_for_prompt(facts: dict[str, dict]) -> dict[str, dict]:
    """Keep structured identifiers and dates from authorized publications for user-turn context."""
    output = {}
    for source_id, metadata in facts.items():
        identity = {
            key: value for key in ("issued_on", "effective_on")
            if isinstance(value := metadata.get(key), str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)
        }
        number = metadata.get("number")
        if isinstance(number, str) and len(number) <= 80:
            digits, slash, tail = number.strip().partition("/")
            if re.fullmatch(r"[0-9]+", digits.strip()) and (not slash or _IDENTIFIER_TAIL.fullmatch(slash + tail)):
                identity["number"] = _identifier_tail(number)
        if identity:
            output[source_id] = identity
    return output


def _suffix_key(value: str) -> str:
    """Compare accented and OCR ASCII spellings of a Vietnamese suffix."""
    folded = unicodedata.normalize("NFD", _identifier_tail(value).casefold()).replace("đ", "d")
    return "".join(char for char in folded if not unicodedata.combining(char))


def _normalize_ocr_heading(content: str, verified: str) -> str:
    """Normalize one heading field and resolve an explicit OCR glyph against verified evidence."""
    field = _OCR_NUMBER_FIELD.search(content)
    if not field or field.start() >= 320:
        return content
    tail = _IDENTIFIER_TAIL.match(content, field.end())
    if not tail:
        return content
    observed_digits = field[1]
    observed_tail = _identifier_tail(tail[1])
    key = _suffix_key(observed_tail)
    end = tail.end()
    while (duplicate := _IDENTIFIER_TAIL.match(content, end)) and _suffix_key(duplicate[1]) == key:
        end = duplicate.end()

    normalized = f"{observed_digits}/{observed_tail}"
    verified_digits, _, verified_tail = verified.partition("/")
    verified_digits = verified_digits.strip()
    if verified_digits.isascii() and verified_digits.isdecimal() and key == _suffix_key(verified_tail):
        same_digits = observed_digits == verified_digits
        explicit_missing_digit = observed_digits.startswith("$") and observed_digits[1:] == verified_digits[1:]
        if same_digits or explicit_missing_digit:
            normalized = f"{verified_digits}/{_identifier_tail(verified_tail)}"
    return content[:field.start(1)] + normalized + content[end:]


def add_catalog_identity_to_passages(docs: list[dict], facts: dict[str, dict]) -> list[dict]:
    """Use checked identifiers in model context while preserving original chunks and citation keys."""
    output = []
    seen = set()
    for doc in docs:
        if doc.get("withheld"):
            output.append(doc)
            continue
        source_id = str(doc.get("source_id") or (doc.get("metadata") or {}).get("source_id") or "")
        fields = facts.get(source_id)
        if not fields:
            output.append(doc)
            continue
        content = doc.get("text") or ""
        if fields.get("number"):
            # A signed document's heading may contain handwritten digits that
            # OCR confused. Only correct its leading number field, never a
            # reference to another decision in the body of a regulation.
            issuer = fields.get("issuer", "")
            if issuer and issuer.casefold() in content[:320].casefold():
                content = _normalize_ocr_heading(content, fields["number"])
        if source_id not in seen:
            heading = (
                "Thông tin văn bản đã xác minh trong kho. Khi hỏi số hiệu hoặc ngày ký của chính văn bản này, "
                "ưu tiên metadata sau thay cho dòng tiêu đề OCR: " + json.dumps(fields, ensure_ascii=False)
            )
            content = f"{heading}\n\n{content}"
            seen.add(source_id)
        output.append({**doc, "text": content})
    return output


def publish_source(conn: Connection, source_id: UUID, level: AccessLevel, metadata: dict) -> None:
    """Store explicit publication and its classification together."""
    values = {"access_level": level, "in_library": True, "library_metadata": metadata}
    conn.execute(insert(acl).values(source_id=source_id, **values).on_conflict_do_update(
        index_elements=[acl.c.source_id], set_={
            **values, "updated_at": func.now(),
            "pre_library_level": case((acl.c.in_library, acl.c.pre_library_level), else_=acl.c.access_level),
        },
    ))


def unpublish_source(conn: Connection, source_id: UUID, actor: str) -> None:
    """Stop library access and return approved proposals to their authors."""
    conn.execute(acl.delete().where(acl.c.source_id == source_id, acl.c.in_library, acl.c.pre_library_level.is_(None)))
    conn.execute(acl.update().where(acl.c.source_id == source_id, acl.c.in_library)
                 .values(in_library=False, access_level=acl.c.pre_library_level, pre_library_level=None,
                         updated_at=func.now()))
    conn.execute(proposals.update().where(proposals.c.source_id == source_id, proposals.c.status == "approved")
                 .values(status="unpublished", reviewer_id=actor, reviewed_at=func.now()))


def reviewed_publication(conn: Connection, source_id: UUID) -> bool:
    """Check whether a staff-owned source was approved into the managed catalog."""
    return conn.execute(select(proposals.c.source_id).join(acl, acl.c.source_id == proposals.c.source_id)
                        .join(sources, sources.c.id == proposals.c.source_id)
                        .where(proposals.c.source_id == source_id, proposals.c.status == "approved",
                               proposals.c.author_id == sources.c.user_id, acl.c.in_library)).scalar_one_or_none() is not None


def under_review(conn: Connection, source_id: UUID) -> bool:
    """Whether a pending or published staff document is protected from owner edits."""
    return conn.execute(select(proposals.c.source_id).join(sources, sources.c.id == proposals.c.source_id).where(
        proposals.c.source_id == source_id, proposals.c.status.in_(("pending", "approved")),
        proposals.c.author_id == sources.c.user_id,
    )).scalar_one_or_none() is not None

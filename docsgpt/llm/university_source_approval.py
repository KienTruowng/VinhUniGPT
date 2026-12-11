"""Document-version approvals for the exact passages sent to Gemini."""

import json
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import Connection, select

from docsgpt.core.settings import settings
from docsgpt.llm.university import content_digest, passage_digest
from docsgpt.storage.db.models import sources_table, vinhgpt_source_acl_table as acl
from docsgpt.storage.db.repositories.app_metadata import AppMetadataRepository
from docsgpt.storage.db.repositories.vinhgpt_library import add_catalog_identity_to_passages, catalog_facts
from docsgpt.vectorstore.vector_creator import VectorCreator

_SCOPE = "gemini_document_passages"
_KEY_PREFIX = "vinhgpt.gemini.source."
# Versions below were measured on the FAISS indexes built from the matching
# official publications. The manifest binds the passage text and catalog facts.
OFFICIAL_PUBLICATIONS = {
    "3299": ("86faa9d1b97128997eb93adf4b016f06357f97395337cb780f6ebdc6cdd4fab6",
             "2920ad410ee4d638364e184f79c81dafdf7e30a95be8e9ccd941f2135d264593"),
    "3596": ("5747ab2168020050a9d2757d0b785359eb3342289ccaae8578df6cc5dc9c3302",
             "3be7ff84a8a21f578cab21927f596e2c08ecde7c94706d6d031d8b52149417c7"),
}


def automatic_public_version(version: str | None) -> bool:
    """Recognize an exact, verified pilot publication snapshot."""
    return any(version == expected for _, expected in OFFICIAL_PUBLICATIONS.values())


def manifest(conn: Connection, source_id: str) -> tuple[str, frozenset[str]] | None:
    """Hash a public library index and every exact outbound context representation."""
    if settings.VECTOR_STORE != "faiss":
        return None
    published = conn.execute(select(sources_table.c.updated_at, acl.c.updated_at).select_from(
        acl.join(sources_table, sources_table.c.id == acl.c.source_id),
    ).where(
        acl.c.source_id == UUID(source_id), acl.c.in_library, acl.c.access_level == "public",
    )).one_or_none()
    if not published:
        return None
    store = VectorCreator.create_vectorstore("faiss", source_id, settings.EMBEDDINGS_KEY)
    if not 0 < len(store.index_to_docstore_id) <= 4096:
        return None
    facts = catalog_facts(conn, [source_id])
    hashes = set()
    for chunk in store.get_chunks():
        passage = {"source_id": source_id, "text": chunk["text"]}
        if passage["text"]:
            hashes.add(passage_digest(passage))
            enriched = add_catalog_identity_to_passages([passage], facts)[0]
            hashes.add(passage_digest(enriched))
            normalized = add_catalog_identity_to_passages([{"source_id": source_id, "text": ""}, passage], facts)[1]
            hashes.add(passage_digest(normalized))
    if not hashes:
        return None
    # Metadata changes and changed text both invalidate the approval.
    version = content_digest(json.dumps([list(published), facts, sorted(hashes)], sort_keys=True, default=str))
    return version, frozenset(hashes)


def read_approval(conn: Connection, source_id: str) -> dict:
    """Read source approval state, treating a malformed record as absent."""
    value = AppMetadataRepository(conn).get(_KEY_PREFIX + source_id)
    if not isinstance(value, str):
        return {}
    try:
        record = json.loads(value)
    except ValueError:
        return {}
    return record if isinstance(record, dict) and record.get("scope") == _SCOPE else {}


def write_approval(conn: Connection, source_id: str, actor: str, version: str | None) -> dict:
    """Store an explicit source approval or revocation with actor and UTC timestamp."""
    old = read_approval(conn, source_id)
    now = datetime.now(timezone.utc).isoformat()
    state = (
        {"version": version, "approved_by": actor, "approved_at": now, "status": "approved"}
        if version else {**old, "revoked_by": actor, "revoked_at": now, "status": "revoked", "block_automatic": True}
    )
    state["scope"] = _SCOPE
    AppMetadataRepository(conn).set(_KEY_PREFIX + source_id, json.dumps(state))
    return state


def version_passage_hashes(conn: Connection, sources: set[str] | frozenset[str]) -> set[str]:
    """Return hashes only when the published index still matches the approved version."""
    hashes: set[str] = set()
    for source_id in sources:
        approval = read_approval(conn, source_id)
        try:
            current = manifest(conn, source_id)
        except (OSError, ValueError, KeyError):
            continue
        if current and (
            (approval.get("status") == "approved" and current[0] == approval.get("version"))
            or (automatic_public_version(current[0]) and not approval.get("block_automatic"))
        ):
            hashes.update(current[1])
    return hashes

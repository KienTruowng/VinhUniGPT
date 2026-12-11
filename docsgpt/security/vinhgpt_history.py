"""Recheck document access before displaying or reusing saved university turns."""

from collections.abc import Sequence

from sqlalchemy import Connection, text

from docsgpt.security.vinhgpt_authorization import filter_authorized_sources, university_mode

WITHHELD_HISTORY_MESSAGE = "Nội dung lượt này đã được ẩn do quyền truy cập tài liệu thay đổi."


def readable_history_prefix(conn: Connection, reader: str | None, messages: Sequence[dict]) -> int:
    """Return the length of the prefix whose document dependencies remain readable.

    Once a turn is withheld, later replies may have reused its text. Keep
    those replies out of replay until the conversation has a separate,
    independently verifiable history.
    """
    if not university_mode():
        return len(messages)
    dependencies = []
    for message in messages:
        sources = message.get("sources") or []
        if not isinstance(sources, list):
            dependencies.append(None)
            continue
        ids = set()
        for source in sources:
            sid = source.get("source_id") if isinstance(source, dict) else None
            if not sid:
                ids = None
                break
            ids.add(str(sid).lower())
        if not ids and message.get("tool_calls"):
            ids = None
        dependencies.append(ids)

    allowed = set(filter_authorized_sources(
        conn, reader, {sid for ids in dependencies if ids for sid in ids},
    ))
    return next(
        (index for index, ids in enumerate(dependencies) if ids is None or not ids.issubset(allowed)),
        len(messages),
    )


def history_placeholder(message: dict) -> dict:
    """Keep message positions and terminal status without exposing saved content."""
    return {
        key: message.get(key) for key in ("id", "timestamp", "position", "status")
    } | {"response": WITHHELD_HISTORY_MESSAGE}


def saved_turn_is_replayable(conn: Connection, reader: str | None, message_id: str) -> bool:
    """Check a journal target and its earlier provenance before returning any event."""
    if not university_mode():
        return True
    rows = conn.execute(text("""
        SELECT id, sources, tool_calls, status FROM conversation_messages
        WHERE conversation_id = (SELECT conversation_id FROM conversation_messages WHERE id = CAST(:id AS uuid))
          AND position <= (SELECT position FROM conversation_messages WHERE id = CAST(:id AS uuid))
        ORDER BY position
    """), {"id": message_id}).mappings().all()
    return bool(
        rows and rows[-1]["status"] not in {"pending", "streaming"}
        and readable_history_prefix(conn, reader, rows) == len(rows)
    )

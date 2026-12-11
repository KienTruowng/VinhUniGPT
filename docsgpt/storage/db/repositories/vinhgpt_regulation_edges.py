"""Persist regulation edges without copying indexed text or source metadata."""

from uuid import UUID

from sqlalchemy import Connection, text


def materialize_regulation_edges(conn: Connection, edges: list[dict]) -> None:
    """Store generated references idempotently and preserve any existing review."""
    values = [{
        "id": edge["id"], "origin_id": UUID(edge["from"]), "target_id": UUID(edge["to"]),
        "origin_version": edge["from_version"], "target_version": edge["to_version"],
        "chunk_key": edge["evidence"]["chunk_key"], "relation": edge["relation"],
    } for edge in edges]
    if values:
        conn.execute(text("""
            INSERT INTO vinhgpt_regulation_edges
                (id, origin_id, target_id, origin_version, target_version, chunk_key, relation)
            VALUES (:id, :origin_id, :target_id, :origin_version, :target_version, :chunk_key, :relation)
            ON CONFLICT (id) DO NOTHING
        """), values)


def load_regulation_reviews(conn: Connection, edges: list[dict]) -> None:
    """Attach persisted decisions to exact current edge IDs without exposing reviewers."""
    if not edges:
        return
    result = conn.execute(text("""
        SELECT id, status, review_revision FROM vinhgpt_regulation_edges WHERE id = ANY(:ids)
    """), {"ids": [edge["id"] for edge in edges]}).mappings()
    reviews = {row["id"]: row for row in result}
    for edge in edges:
        if review := reviews.get(edge["id"]):
            edge.update(status=review["status"], review_revision=review["review_revision"])


def review_regulation_edge(conn: Connection, edge_id: str, current: int, decision: str, reviewer: str) -> bool:
    """Write a review only if its optimistic revision still matches."""
    result = conn.execute(text("""
        UPDATE vinhgpt_regulation_edges SET status = :decision, reviewer_id = :reviewer,
            review_revision = review_revision + 1, reviewed_at = now()
        WHERE id = :id AND review_revision = :current RETURNING review_revision
    """), {"id": edge_id, "current": current, "decision": decision, "reviewer": reviewer})
    return result.scalar_one_or_none() is not None

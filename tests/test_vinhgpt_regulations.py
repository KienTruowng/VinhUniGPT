"""Verify citable comparisons and prevent links to documents outside the selection."""

from datetime import date

import pytest
from sqlalchemy import Connection, text

from docsgpt.core.vinhgpt_regulations import compare_regulations, document_applicability, reference_graph, regulation_view
from docsgpt.retriever import campus_workflow
from docsgpt.retriever.campus_workflow import _graph_scope
from docsgpt.retriever.labels import chunk_key
from docsgpt.storage.db.repositories.vinhgpt_regulation_edges import (
    load_regulation_reviews,
    materialize_regulation_edges,
    review_regulation_edge,
)


def clause(article: str, number: str, text: str, *, chapter: str = "I") -> dict:
    """Create a test clause from an indexed regulation."""
    return {"text": text, "metadata": {"vn_chapter": chapter, "vn_article": article, "vn_clause": number}}


def test_comparison_returns_numeric_change_and_both_original_passages() -> None:
    old = regulation_view("old", [clause("3", "1", "Giới hạn 10 tín chỉ.")], {"number": "1/QĐ-ĐHV"})
    new = regulation_view("new", [clause("3", "1", "Giới hạn 12 tín chỉ."), clause("4", "1", "Điều kiện mới.")], {})
    result = compare_regulations(old, new, offset=0, limit=1)
    assert result["counts"] == {"changed": 1, "added": 1}
    assert result["total"] == 2
    change = result["changes"][0]
    assert change["numeric_change"] is True
    assert change["before"]["evidence"][0]["source_id"] == "old"
    assert change["after"]["evidence"][0]["source_id"] == "new"


def test_graph_reports_only_references_resolved_inside_authorized_selection() -> None:
    text = "Văn bản thay thế Quyết định số 72/QĐ-ĐHV và viện dẫn Thông tư 21/2026/TT-BGDĐT."
    article = regulation_view("new", [clause("1", "1", text)], {"number": "75/QĐ-ĐHV"})
    old = regulation_view("old", [], {"number": "72/QĐ-ĐHV"})
    assert reference_graph([article])["edges"] == []
    edges = reference_graph([article, old])["edges"]
    assert len(edges) == 1
    assert edges[0]["from"] == "new" and edges[0]["to"] == "old"
    assert edges[0]["relation"] == "replaces"
    assert edges[0]["status"] == "proposed"


def test_graph_does_not_guess_between_duplicate_document_numbers() -> None:
    """Resolve a legal reference only to a unique authorized document."""
    text = "Văn bản thay thế Quyết định số 72/QĐ-ĐHV."
    new = regulation_view("new", [clause("1", "1", text)], {"number": "75/QĐ-ĐHV"})
    old = regulation_view("old", [], {"number": "72/QĐ-ĐHV"})
    duplicate = regulation_view("copy", [], {"number": "72/QĐ-ĐHV"})
    assert reference_graph([new, old, duplicate])["edges"] == []


@pytest.mark.parametrize(("number", "cohort", "expected"), [
    ("3596/QĐ-ĐHV", 2023, "other_cohort"),
    ("3596/QĐ-ĐHV", 2024, "other_cohort"),
    ("3596/QĐ-ĐHV", 2026, "in_force"),
    ("3299/QD-DHV", 2025, "in_force"),
    ("3596/QĐ-XYZ", 2023, "unverified"),
])
def test_applicability_preserves_cohort_scope_without_catalog_years(number, cohort, expected) -> None:
    catalog = {"number": number, "effective_state": "in_force"}
    assert document_applicability(catalog, date(2026, 12, 9), cohort) == expected


def test_graph_traversal_uses_human_verified_edges_only() -> None:
    """Changing a reviewer decision controls which citations can expand the search."""
    new = regulation_view(
        "new", [clause("1", "1", "Văn bản thay thế Quyết định số 72/QĐ-ĐHV.")], {"number": "75/QĐ-ĐHV"},
    )
    old = regulation_view("old", [], {"number": "72/QĐ-ĐHV"})
    graph = reference_graph([new, old])
    question = "Quyết định 75 quy định những gì?"
    sources = {"old": [], "new": []}
    assert _graph_scope(sources, graph, question) == ["new"]
    graph["edges"][0]["status"] = "verified"
    assert _graph_scope(sources, graph, question) == ["new", "old"]
    graph["edges"][0]["status"] = "rejected"
    assert _graph_scope(sources, graph, question) == ["new"]


def test_graph_review_survives_rebuild_but_not_source_version_changes(pg_conn: Connection) -> None:
    """Exercise the migration, review revision, and generation safety with PostgreSQL."""
    user = "regulation-graph-reviewer"
    pg_conn.execute(text("INSERT INTO users(user_id) VALUES (:user)"), {"user": user})
    before, after = [str(pg_conn.execute(text(
        "INSERT INTO sources(user_id, name) VALUES (:user, :name) RETURNING id"
    ), {"user": user, "name": name}).scalar_one()) for name in ("old", "new")]
    old = regulation_view(before, [clause("1", "1", "Văn bản tiền nhiệm.")], {"number": "72/QĐ-ĐHV"})
    latest = regulation_view(
        after, [clause("1", "1", "Văn bản thay thế Quyết định số 72/QĐ-ĐHV.")], {"number": "75/QĐ-ĐHV"},
    )
    edges = reference_graph([latest, old])["edges"]
    materialize_regulation_edges(pg_conn, edges)
    first = edges[0]["id"]
    assert review_regulation_edge(pg_conn, first, 0, "verified", user)
    assert not review_regulation_edge(pg_conn, first, 0, "rejected", user)
    rebuilt = reference_graph([latest, old])["edges"]
    materialize_regulation_edges(pg_conn, rebuilt)
    load_regulation_reviews(pg_conn, rebuilt)
    assert [(edge["status"], edge["review_revision"]) for edge in rebuilt] == [("verified", 1)]
    amended = regulation_view(before, [clause("1", "1", "Bản khác của văn bản tiền nhiệm.")], {"number": "72/QĐ-ĐHV"})
    changed = reference_graph([latest, amended])["edges"]
    materialize_regulation_edges(pg_conn, changed)
    load_regulation_reviews(pg_conn, changed)
    assert changed[0]["id"] != first
    assert changed[0]["status"] == "proposed" and changed[0]["review_revision"] == 0


def test_workflow_rejects_altered_numbers_even_with_a_valid_citation(monkeypatch) -> None:
    """Check the actual quoted statement, rather than only the citation address."""
    original = "1. Điều kiện cần đủ 12 tín chỉ."
    corpus = {"rules": [clause("3", "1", original)]}
    graph = {"nodes": [], "edges": []}
    evidence = [{"source_id": "rules", "chunk_key": chunk_key(original), "text": original}]

    monkeypatch.setattr(campus_workflow, "make_legal_brief", lambda *_: (r"- 1\. Điều kiện cần đủ 21 tín chỉ. [1]", evidence))
    result = campus_workflow.answer_regulation("Điều kiện tín chỉ là gì?", corpus, graph)
    assert result["status"] == "insufficient_evidence" and result["citations"] == []

    monkeypatch.setattr(campus_workflow, "make_legal_brief", lambda *_: (r"- 1\. Điều kiện cần đủ 12 tín chỉ. [1]", evidence))
    result = campus_workflow.answer_regulation("Điều kiện tín chỉ là gì?", corpus, graph)
    assert result["status"] == "cited" and result["citations"] == evidence
    assert result["verification"] == {"checked_excerpts": 1, "status": "matched"}

"""Analyze and compare an explicit, authorized set of Vietnamese legal documents."""

from datetime import date, datetime
from itertools import combinations
import re
from uuid import UUID
from zoneinfo import ZoneInfo

from flask import request
from flask_restx import Resource

from docsgpt.api.user.vinhgpt import _lock_local_admin, _university_user_id, vinhgpt_ns
from docsgpt.core.settings import settings
from docsgpt.core.vinhgpt_regulations import (
    campus_decision_number,
    compare_regulations,
    document_applicability,
    reference_graph,
    regulation_view,
)
from docsgpt.llm.university_public_questions import admission_cohorts, cohort_exception_lookup
from docsgpt.retriever.campus_query import requested_document_number
from docsgpt.retriever.campus_workflow import answer_regulation
from docsgpt.security.vinhgpt_authorization import filter_authorized_sources
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository
from docsgpt.storage.db.repositories.vinhgpt_library import catalog_facts
from docsgpt.storage.db.repositories.vinhgpt_regulation_edges import (
    load_regulation_reviews,
    materialize_regulation_edges,
    review_regulation_edge,
)
from docsgpt.storage.db.session import db_readonly, db_session
from docsgpt.vectorstore.vector_creator import VectorCreator


@vinhgpt_ns.route("/vinhgpt/regulations/analyze")
class RegulationAnalysis(Resource):
    """Build a deterministic citation report, comparison, or graph for selected sources."""

    def post(self) -> tuple[dict, int]:
        """Check every selected source before opening legal chunks."""
        if not (user_id := _university_user_id()):
            return {"code": "authentication_required"}, 401
        if not request.content_length or request.content_length > 16 * 1024:
            return {"code": "invalid_regulation_request"}, 400
        try:
            body = request.get_json(silent=True)
            raw = body["source_ids"]
            operation = body.get("operation", "outline")
            limit, offset = body.get("limit", 20), body.get("offset", 0)
            on_date = date.fromisoformat(body["date"]) if body.get("date") else datetime.now(
                ZoneInfo("Asia/Ho_Chi_Minh"),
            ).date()
            cohort, question = body.get("cohort"), body.get("question")
            if cohort is not None and (type(cohort) is not int or not 2000 <= cohort <= 2100):
                raise ValueError
            if operation == "answer" and (not isinstance(question, str) or not 3 <= len(question.strip()) <= 500):
                raise ValueError
            if not isinstance(raw, list) or not 1 <= len(raw) <= 4 or operation not in {
                "outline", "compare", "graph", "answer", "graph_review",
            }:
                raise ValueError
            if operation == "graph_review":
                edge_id, decision, revision = body["edge_id"], body["decision"], body["review_revision"]
                if (not isinstance(edge_id, str) or not re.fullmatch(r"[a-f0-9]{64}", edge_id)
                        or decision not in {"proposed", "verified", "rejected"}
                        or type(revision) is not int or not 0 <= revision < (1 << 31) - 1):
                    raise ValueError
            source_ids = list(dict.fromkeys(str(UUID(item)) for item in raw))
            if len(source_ids) != len(raw) or operation == "compare" and len(source_ids) < 2:
                raise ValueError
            if type(limit) is not int or not 1 <= limit <= 50 or type(offset) is not int or not 0 <= offset <= 4096:
                raise ValueError
        except (ValueError, AttributeError, TypeError, KeyError):
            return {"code": "invalid_regulation_request"}, 400
        if settings.VECTOR_STORE != "faiss":
            return {"code": "regulation_index_unavailable"}, 409
        with db_readonly() as conn:
            if operation == "graph_review" and VinhGPTACLRepository(conn).get_role(user_id) != "admin":
                return {"code": "admin_required"}, 403
            if set(filter_authorized_sources(conn, user_id, source_ids)) != set(source_ids):
                return {"code": "source_not_found"}, 404
            metadata = catalog_facts(conn, source_ids, extended=True)
        needs_cohort = False
        exception_lookup = None
        if operation == "answer":
            named = admission_cohorts(question)
            if cohort is None and len(named) == 1:
                cohort = next(iter(named))
            campus_decisions = {campus_decision_number(facts.get("number")) for facts in metadata.values()} - {None}
            needs_cohort = bool(named and named != {cohort}) or (
                cohort is None and len(campus_decisions) > 1 and not requested_document_number(question)
            )
            if not needs_cohort and cohort is not None:
                exception_lookup = cohort_exception_lookup(question, {cohort})
        documents = []
        corpora = {}
        for source_id in source_ids:
            try:
                index = VectorCreator.create_vectorstore("faiss", source_id, settings.EMBEDDINGS_KEY)
                chunks = index.ordered_legal_chunks()
            except (AttributeError, OSError, KeyError, ValueError):
                return {"code": "regulation_index_unavailable"}, 409
            if not chunks:
                return {"code": "regulation_index_unavailable"}, 409
            catalog = metadata.get(source_id, {})
            document = regulation_view(source_id, chunks, catalog)
            document["applicability"] = document_applicability(catalog, on_date, cohort)
            documents.append(document)
            if exception_lookup:
                if (campus_decision_number(catalog.get("number")) == "3596"
                        and document_applicability(catalog, on_date, None) not in {"expired", "upcoming", "superseded"}):
                    corpora[source_id] = chunks
                continue
            has_cohort_scope = bool(catalog.get("cohorts") or campus_decision_number(catalog.get("number")))
            if (not needs_cohort and (cohort is None or has_cohort_scope)
                    and document["applicability"] not in {"expired", "upcoming", "superseded", "other_cohort"}):
                corpora[source_id] = chunks
        with db_readonly() as conn:
            if set(filter_authorized_sources(conn, user_id, source_ids)) != set(source_ids):
                return {"code": "source_not_found"}, 404
        if operation == "compare":
            return {"comparisons": [compare_regulations(left, right, offset=offset, limit=limit)
                                    for left, right in combinations(documents, 2)]}, 200
        if operation == "graph_review":
            return self._review(user_id, source_ids, reference_graph(documents), edge_id, revision, decision)
        if operation == "graph":
            graph = reference_graph(documents)
            with db_session() as conn:
                if set(filter_authorized_sources(conn, user_id, source_ids)) != set(source_ids):
                    return {"code": "source_not_found"}, 404
                materialize_regulation_edges(conn, graph["edges"])
                load_regulation_reviews(conn, graph["edges"])
            return graph, 200
        if operation == "answer":
            graph = reference_graph(documents)
            with db_readonly() as conn:
                load_regulation_reviews(conn, graph["edges"])
            try:
                result = answer_regulation(question, corpora, graph, lookup=exception_lookup)
            except ValueError:
                return {"code": "unsafe_instruction"}, 400
            if needs_cohort:
                result["answer"] = "Bạn đang hỏi theo khóa tuyển sinh nào hoặc theo văn bản nào?"
            result["applicability"] = {doc["source_id"]: doc["applicability"] for doc in documents}
            return result, 200
        for item in documents:
            item["total_provisions"] = len(item["provisions"])
            item["provisions"] = item["provisions"][offset:offset + limit]
            item["references"] = item["references"][offset:offset + limit]
        return {"documents": documents}, 200

    @staticmethod
    def _review(user_id: str, sources: list[str], graph: dict, edge_id: str,
                revision: int, decision: str) -> tuple[dict, int]:
        """Review an edge only if it is still derivable from both current indexes."""
        edge = next((edge for edge in graph["edges"] if edge["id"] == edge_id), None)
        if edge is None:
            return {"code": "edge_not_found"}, 404
        with db_session() as conn:
            if settings.AUTH_TYPE == "local":
                admin = _lock_local_admin(conn)
            else:
                admin = VinhGPTACLRepository(conn).get_role(user_id) == "admin"
            if not admin:
                return {"code": "admin_required"}, 403
            if set(filter_authorized_sources(conn, user_id, sources)) != set(sources):
                return {"code": "source_not_found"}, 404
            materialize_regulation_edges(conn, [edge])
            if not review_regulation_edge(conn, edge_id, revision, decision, user_id):
                return {"code": "review_revision_changed"}, 409
            AuthEventsRepository(conn).insert(user_id, "vinhgpt_regulations.edge_reviewed", metadata={
                "edge_id": edge_id,
                "decision": decision,
                "review_revision": revision + 1,
            })
            load_regulation_reviews(conn, graph["edges"])
        return graph, 200

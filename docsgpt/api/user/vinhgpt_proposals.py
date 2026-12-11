"""Submission and administrative review of staff-owned documents."""

from uuid import UUID

from flask import request
from flask_restx import Resource
from sqlalchemy import Connection, func, select
from sqlalchemy.dialects.postgresql import insert

from docsgpt.api.user.resource_access import AccessDenied
from docsgpt.api.user.sources.access import load_source
from docsgpt.api.user.vinhgpt import _admin_denied, _lock_local_admin
from docsgpt.api.user.vinhgpt_library import (
    DRAFT_METADATA_KEY,
    _identity,
    _private_json,
    library_ns,
    parse_library_metadata,
    pdf_originals,
    ready_library_source,
    serve_library_original,
    word_files,
)
from docsgpt.core.settings import settings
from docsgpt.security.vinhgpt_acl import AccessLevel
from docsgpt.security.vinhgpt_authorization import vinhgpt_admin_required
from docsgpt.storage.db.models import sources_table as sources, vinhgpt_library_proposals_table as proposals
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.sources import SourcesRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository
from docsgpt.storage.db.repositories.vinhgpt_library import publish_source
from docsgpt.storage.db.session import db_readonly, db_session

_STAFF_SCOPES = {"public", "staff_only"}
_STATES = {"pending", "approved", "rejected", "withdrawn", "unpublished"}
_NOT_FOUND = "Không tìm thấy đề xuất tài liệu."


def _proposal_row(conn: Connection, source_id: UUID) -> dict | None:
    """Return a proposal only while the document still belongs to its author."""
    row = conn.execute(select(proposals).join(sources, sources.c.id == proposals.c.source_id).where(
        proposals.c.source_id == source_id, proposals.c.author_id == sources.c.user_id,
    )).mappings().one_or_none()
    return dict(row) if row is not None else None


def _lock_source(conn: Connection, source_id: UUID) -> bool:
    """Serialize changes to the source, publication and proposal in that order."""
    return conn.execute(select(sources.c.id).where(sources.c.id == source_id).with_for_update()).scalar_one_or_none() is not None


def _list_proposals(conn: Connection, author: str | None) -> dict:
    """List only an author's own proposals, or the administrator's review queue."""
    status = request.args.get("status")
    limit = min(max(request.args.get("limit", 25, type=int), 1), 100)
    offset = min(max(request.args.get("offset", 0, type=int), 0), 2**31 - 1)
    stmt = select(
        proposals, sources.c.name, sources.c.file_path, sources.c.file_name_map, sources.c.type,
        sources.c.metadata[DRAFT_METADATA_KEY].label("draft_metadata"),
    )
    stmt = stmt.join(sources, sources.c.id == proposals.c.source_id).where(proposals.c.author_id == sources.c.user_id)
    if author:
        stmt = stmt.where(proposals.c.author_id == author)
    if status:
        stmt = stmt.where(proposals.c.status == status)
    rows = conn.execute(stmt.order_by(proposals.c.submitted_at.desc(), proposals.c.source_id)
                        .limit(limit + 1).offset(offset)).mappings().all()
    output = []
    for row in rows[:limit]:
        entry = {field: row[field] for field in ("name", "status", "scope", "author_note", "review_note")}
        entry["source_id"] = str(row["source_id"])
        entry["submitted_at"] = row["submitted_at"].isoformat()
        entry["reviewed_at"] = row["reviewed_at"].isoformat() if row["reviewed_at"] else None
        if not author and row["status"] == "pending":
            entry["draft_metadata"] = row["draft_metadata"] or {}
            entry["word_files"] = word_files(dict(row))
            entry["pdfs"] = [{"id": key, "name": name} for key, (_, name) in pdf_originals(dict(row)).items()]
        output.append(entry)
    return {"proposals": output, "has_more": len(rows) > limit}


def _audit(conn: Connection, actor: str, source_id: UUID, status: str) -> None:
    """Record the outcome without including proposal text or document content."""
    AuthEventsRepository(conn).insert(actor, "vinhgpt_library_proposal_changed", metadata={
        "source_id": str(source_id), "status": status,
    })


@library_ns.route("/library/proposals")
class MyLibraryProposals(Resource):
    def get(self):
        """Return the signed-in staff member's own review history."""
        actor = _identity()
        if not actor:
            return _private_json({"message": "Vui lòng đăng nhập."}, 401)
        if request.args.get("status") not in {None, *_STATES}:
            return _private_json({"message": "Trạng thái đề xuất không hợp lệ."}, 400)
        with db_readonly() as conn:
            if VinhGPTACLRepository(conn).get_role(actor) != "staff":
                return _private_json({"message": "Cần quyền giảng viên hoặc cán bộ."}, 403)
            return _private_json(_list_proposals(conn, actor))


@library_ns.route("/library/proposals/<uuid:source_id>")
class MyLibraryProposal(Resource):
    def post(self, source_id: UUID):
        """Submit an owned and processed personal document for review."""
        actor = _identity()
        if not actor:
            return _private_json({"message": "Vui lòng đăng nhập."}, 401)
        body = request.get_json(silent=True)
        scope = body.get("scope") if isinstance(body, dict) else None
        note = body.get("note", "") if isinstance(body, dict) else ""
        if not isinstance(scope, str) or scope not in _STAFF_SCOPES or not isinstance(note, str) or len(note) > 2000:
            return _private_json({"message": "Thông tin đề xuất không hợp lệ."}, 400)
        with db_session() as conn:
            if VinhGPTACLRepository(conn).get_role(actor) != "staff":
                return _private_json({"message": "Cần quyền giảng viên hoặc cán bộ."}, 403)
            if not _lock_source(conn, source_id):
                return _private_json({"message": _NOT_FOUND}, 404)
            try:
                source, access = load_source(conn, str(source_id), actor, "use")
            except AccessDenied:
                return _private_json({"message": _NOT_FOUND}, 404)
            if access.owner_id != actor or access.is_team_item:
                return _private_json({"message": _NOT_FOUND}, 404)
            current = _proposal_row(conn, source_id)
            if current and current["status"] in {"pending", "approved"}:
                return _private_json({"message": "Tài liệu đã có đề xuất đang xử lý hoặc đã công bố."}, 409)
            if not ready_library_source(conn, source):
                return _private_json({"message": "Cần có PDF hoặc DOCX đã xử lý xong để đề xuất."}, 409)
            values = {"author_id": actor, "scope": scope, "author_note": note.strip(), "status": "pending"}
            conn.execute(insert(proposals).values(source_id=source_id, **values).on_conflict_do_update(
                index_elements=[proposals.c.source_id], set_={**values, "reviewer_id": None, "review_note": "",
                                                               "reviewed_at": None, "submitted_at": func.now()},
            ))
            _audit(conn, actor, source_id, "pending")
        return _private_json({"status": "pending"}, 201)

    def delete(self, source_id: UUID):
        """Withdraw the author's pending request without deleting the document."""
        actor = _identity()
        if not actor:
            return _private_json({"message": "Vui lòng đăng nhập."}, 401)
        with db_session() as conn:
            if VinhGPTACLRepository(conn).get_role(actor) != "staff":
                return _private_json({"message": "Cần quyền giảng viên hoặc cán bộ."}, 403)
            if not _lock_source(conn, source_id):
                return _private_json({"message": _NOT_FOUND}, 404)
            row = _proposal_row(conn, source_id)
            if row is None or row["author_id"] != actor:
                return _private_json({"message": _NOT_FOUND}, 404)
            if row["status"] != "pending":
                return _private_json({"message": "Chỉ có thể rút đề xuất đang chờ duyệt."}, 409)
            conn.execute(proposals.update().where(proposals.c.source_id == source_id).values(status="withdrawn"))
            _audit(conn, actor, source_id, "withdrawn")
        return _private_json({"status": "withdrawn"})


@library_ns.route("/admin/library/proposals")
class AdminLibraryProposals(Resource):
    @vinhgpt_admin_required
    def get(self):
        """List submissions created specifically for university review."""
        if request.args.get("status") not in {None, *_STATES}:
            return _private_json({"message": "Trạng thái đề xuất không hợp lệ."}, 400)
        with db_readonly() as conn:
            return _private_json(_list_proposals(conn, None))


@library_ns.route("/admin/library/proposals/<uuid:source_id>/<any(pdf,docx):kind>/<string:file_id>")
class ReviewLibraryPDF(Resource):
    @vinhgpt_admin_required
    def get(self, source_id: UUID, kind: str, file_id: str):
        """Allow a reviewer to read only an original attached to a pending proposal."""
        with db_readonly() as conn:
            row = _proposal_row(conn, source_id)
            if row is None or row["status"] != "pending":
                return _private_json({"message": _NOT_FOUND}, 404)
            source = SourcesRepository(conn).get_by_id(str(source_id))
        return serve_library_original(source, kind, file_id)


@library_ns.route("/admin/library/proposals/<uuid:source_id>")
class ReviewLibraryProposal(Resource):
    @vinhgpt_admin_required
    def put(self, source_id: UUID):
        """Approve at the requested scope or reject a pending submission."""
        body = request.get_json(silent=True)
        action = body.get("action") if isinstance(body, dict) else None
        note = body.get("note", "") if isinstance(body, dict) else ""
        if action not in ("approve", "reject") or not isinstance(note, str) or len(note) > 2000:
            return _private_json({"message": "Thông tin duyệt tài liệu không hợp lệ."}, 400)
        try:
            metadata = parse_library_metadata(body.get("metadata", {})) if action == "approve" else {}
        except (ValueError, TypeError):
            return _private_json({"message": "Thông tin công bố tài liệu không hợp lệ."}, 400)
        with db_session() as conn:
            if settings.AUTH_TYPE == "local" and not _lock_local_admin(conn):
                return _admin_denied()
            if not _lock_source(conn, source_id):
                return _private_json({"message": _NOT_FOUND}, 404)
            row = _proposal_row(conn, source_id)
            if row is None:
                return _private_json({"message": _NOT_FOUND}, 404)
            if row["status"] != "pending":
                return _private_json({"message": "Đề xuất đã được xử lý."}, 409)
            reviewer = request.decoded_token["sub"]
            status = "approved" if action == "approve" else "rejected"
            if action == "approve":
                source = SourcesRepository(conn).get_by_id(str(source_id))
                if not ready_library_source(conn, source):
                    return _private_json({"message": "Cần có PDF hoặc DOCX đã xử lý xong để công bố."}, 409)
                publish_source(conn, source_id, AccessLevel(row["scope"]), metadata)
            conn.execute(proposals.update().where(proposals.c.source_id == source_id).values(
                status=status, review_note=note.strip(), reviewer_id=reviewer, reviewed_at=func.now(),
            ))
            _audit(conn, reviewer, source_id, status)
        return _private_json({"status": status})

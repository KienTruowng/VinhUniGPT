"""Role-scoped university library and authenticated delivery of source documents."""

from datetime import date
from hashlib import sha256
from pathlib import PurePosixPath
from typing import BinaryIO
from uuid import UUID
from zipfile import BadZipFile, ZipFile

from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException
from flask import make_response, request, send_file
from flask_restx import Namespace, Resource
from sqlalchemy import Connection, String, case, func, or_, select

from docsgpt.api.user.resource_access import AccessDenied
from docsgpt.api.user.sources.access import denied_response, load_source
from docsgpt.api.user.vinhgpt import _admin_denied, _lock_local_admin
from docsgpt.core.settings import settings
from docsgpt.security.vinhgpt_acl import AccessLevel, document_access_levels
from docsgpt.security.vinhgpt_authorization import vinhgpt_admin_required
from docsgpt.storage.db.models import (
    ingest_chunk_progress_table,
    sources_table,
    vinhgpt_library_proposals_table,
    vinhgpt_source_acl_table,
)
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.sources import SourcesRepository, ingest_status_case
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository
from docsgpt.storage.db.repositories.vinhgpt_library import (
    publish_source,
    reviewed_publication,
    under_review,
    unpublish_source,
)
from docsgpt.storage.db.session import db_readonly, db_session
from docsgpt.storage.storage_creator import StorageCreator

library_ns = Namespace("vinhgpt-library", description="VinhUniGPT university library", path="/api/vinhgpt")

CATEGORIES = frozenset({
    "training", "student_affairs", "tuition_scholarships", "assessment", "graduation", "faculty",
    "administrative", "internal", "other",
})
EFFECTIVE_STATES = frozenset({"in_force", "expired", "upcoming", "unknown", "partially_amended", "superseded"})
_TEXT_FIELDS = {
    "title": 250, "number": 100, "document_type": 100, "issuer": 200, "description": 2000,
    "signatory": 150, "audience": 250, "program": 150, "level": 150, "scope": 300,
    "publication_url": 500, "version_label": 100, "verification_notes": 500,
}
_DATE_FIELDS = ("issued_on", "signed_on", "effective_on", "expires_on")
_NOT_FOUND = "Không tìm thấy tài liệu."
_DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_WORD_PREVIEW_PART_LIMIT = 4 * 1024 * 1024
_WORD_PREVIEW_TEXT_LIMIT = 100_000
DRAFT_METADATA_KEY = "vinhgpt_library_draft"


def parse_library_metadata(body: object) -> dict:
    """Normalize and validate fields in a draft or reviewed publication."""
    keys = {*_TEXT_FIELDS, *_DATE_FIELDS, "category", "effective_state", "keywords", "pages", "cohorts"}
    if not isinstance(body, dict) or body.keys() - keys:
        raise ValueError("invalid metadata")
    data = {}
    for field, limit in _TEXT_FIELDS.items():
        value = body.get(field)
        if value is not None:
            if not isinstance(value, str) or len(value.strip()) > limit:
                raise ValueError(field)
            if value.strip():
                data[field] = value.strip()
    for field in _DATE_FIELDS:
        if body.get(field) not in (None, ""):
            if not isinstance(body[field], str):
                raise ValueError(field)
            data[field] = date.fromisoformat(body[field]).isoformat()
    if data.get("expires_on") and data.get("effective_on") and data["expires_on"] < data["effective_on"]:
        raise ValueError("expires_on")
    if data.get("publication_url"):
        from urllib.parse import urlsplit

        url = urlsplit(data["publication_url"])
        if url.scheme != "https" or not url.hostname or url.username or url.password:
            raise ValueError("publication_url")
    cohorts = body.get("cohorts", [])
    if not isinstance(cohorts, list) or len(cohorts) > 30 or any(type(y) is not int or not 2000 <= y <= 2100 for y in cohorts):
        raise ValueError("cohorts")
    if cohorts:
        data["cohorts"] = sorted(set(cohorts))
    for field, options in (("category", CATEGORIES), ("effective_state", EFFECTIVE_STATES)):
        value = body.get(field)
        if value not in (None, ""):
            if not isinstance(value, str) or value not in options:
                raise ValueError(field)
            data[field] = value
    pages = body.get("pages")
    if pages is not None:
        if type(pages) is not int or not 1 <= pages <= 100_000:
            raise ValueError("pages")
        data["pages"] = pages
    keywords = body.get("keywords", [])
    if not isinstance(keywords, list) or len(keywords) > 20:
        raise ValueError("keywords")
    if any(not isinstance(word, str) or not 0 < len(word.strip()) <= 80 for word in keywords):
        raise ValueError("keywords")
    if keywords:
        data["keywords"] = list(dict.fromkeys(word.strip() for word in keywords))
    return data


def _safe_relative(value: str) -> bool:
    """Require a normalized storage key without ambiguous path segments."""
    return (
        bool(value) and not value.startswith("/") and "\\" not in value and "\x00" not in value
        and all(part not in {"", ".", ".."} for part in value.split("/"))
    )


def library_originals(source: dict, kind: str) -> dict[str, tuple[str, str]]:
    """Resolve an opaque ID to a supported original in the source's storage directory."""
    files, base = source.get("file_name_map"), source.get("file_path")
    if source.get("type") != "local" or not isinstance(files, dict) or not isinstance(base, str):
        return {}
    if not _safe_relative(base) or not base.startswith("inputs/"):
        return {}
    if kind not in {"pdf", "docx"} or (kind == "docx" and len(files) != 1):
        return {}
    originals = {}
    for stored, original in files.items():
        if not isinstance(stored, str) or not _safe_relative(stored) or not stored.lower().endswith("." + kind):
            continue
        display = PurePosixPath(original.replace("\\", "/")).name if isinstance(original, str) else ""
        if not display or any(ord(char) < 32 or ord(char) == 127 for char in display):
            display = PurePosixPath(stored).name
        if kind == "docx" and not display.lower().endswith(".docx"):
            display = PurePosixPath(stored).name
        originals[sha256(stored.encode()).hexdigest()[:32]] = (f"{base}/{stored}", display)
    return originals


def pdf_originals(source: dict) -> dict[str, tuple[str, str]]:
    """Return PDFs that can be shown in the citation viewer."""
    return library_originals(source, "pdf")


def word_files(source: dict) -> list[dict[str, str]]:
    """Return download descriptors for a single-document Word submission."""
    return [{"id": key, "name": name, "kind": "docx"} for key, (_, name) in library_originals(source, "docx").items()]


def _word_document(stream: BinaryIO) -> bool:
    """Check the OOXML main part and reject macro-enabled packages before publication or download."""
    try:
        with ZipFile(stream) as package:
            manifest = package.getinfo("[Content_Types].xml")
            if manifest.file_size > 128 * 1024 or "word/document.xml" not in package.namelist():
                return False
            if any(name.lower().endswith("vbaproject.bin") for name in package.namelist()):
                return False
            types = ElementTree.fromstring(package.read(manifest))
            return any(
                part.get("PartName") == "/word/document.xml" and part.get("ContentType") == _DOCX_MIME + ".main+xml"
                for part in types
            )
    except (BadZipFile, KeyError, OSError, RuntimeError, ValueError, ElementTree.ParseError, DefusedXmlException):
        return False


def _word_preview(stream: BinaryIO) -> dict | None:
    """Extract bounded plain text from the main part of a validated DOCX without loading links."""
    try:
        with ZipFile(stream) as package:
            part = package.getinfo("word/document.xml")
            if part.file_size > _WORD_PREVIEW_PART_LIMIT:
                return None
            root = ElementTree.fromstring(package.read(part))
    except (BadZipFile, OSError, RuntimeError, ValueError, ElementTree.ParseError, DefusedXmlException):
        return None
    paragraphs = []
    size = 0
    for paragraph in root.iter(_WORD_NS + "p"):
        text = "".join(node.text or "" for node in paragraph.iter(_WORD_NS + "t")).strip()
        if text:
            left = max(0, _WORD_PREVIEW_TEXT_LIMIT - size - (2 if paragraphs else 0))
            paragraphs.append(text[:left])
            if len(text) >= left:
                return {"text": "\n\n".join(paragraphs)[:_WORD_PREVIEW_TEXT_LIMIT], "truncated": True}
            size += len(text) + (2 if len(paragraphs) > 1 else 0)
    return {"text": "\n\n".join(paragraphs), "truncated": False}


def ready_library_source(conn: Connection, source: dict) -> bool:
    """Require completed ingestion and a reviewable PDF or single standard DOCX."""
    progress = ingest_chunk_progress_table
    status = conn.execute(select(ingest_status_case()).where(progress.c.source_id == UUID(str(source["id"]))))
    if status.scalar_one_or_none() not in {None, "ready"}:
        return False
    files = source.get("file_name_map") or {}
    if len(files) > 1 and any(str(name).lower().endswith(".docx") for name in files):
        return False
    if pdf_originals(source):
        return True
    for key, _ in library_originals(source, "docx").values():
        try:
            with StorageCreator.get_storage().get_file(key) as stream:
                return _word_document(stream)
        except (FileNotFoundError, ValueError):
            return False
    return False


def _identity() -> str | None:
    """Identify a signed-in university account based on the enabled provider."""
    claims = getattr(request, "decoded_token", {}) or {}
    if (settings.AUTH_TYPE == "local" and claims.get("local_session_id")) or (
        settings.AUTH_TYPE == "oidc" and claims.get("oidc_sub")
    ):
        return claims.get("sub")
    return None


def _private_json(data: dict, status: int = 200):
    """Send user-specific catalog data without caching it in shared clients."""
    response = make_response(data, status)
    response.headers["Cache-Control"] = "private, no-store"
    return response


def _catalog(conn: Connection, owner: str, role: str, scope: str | None, source_id: UUID | None = None) -> dict:
    """Apply the scope before filtering or paginating and return display fields only."""
    limit = min(max(request.args.get("limit", 20, type=int), 1), 100)
    offset = min(max(request.args.get("offset", 0, type=int), 0), 2**31 - 1)
    query = request.args.get("q", "").strip().lower()[:150]
    sources, acl, progress = sources_table, vinhgpt_source_acl_table, ingest_chunk_progress_table
    published = acl.c.in_library.is_(True) & acl.c.access_level.in_(document_access_levels(role))
    personal = (sources.c.user_id == owner) & acl.c.in_library.is_not(True) & or_(
        acl.c.access_level.in_(document_access_levels(role)),
        acl.c.access_level.is_(None) & (role in {"staff", "admin"}),
    )
    status = func.coalesce(ingest_status_case(), "ready").label("status")
    metadata = case(
        (acl.c.in_library.is_(True), acl.c.library_metadata),
        else_=sources.c.metadata[DRAFT_METADATA_KEY],
    ).label("library_metadata")
    proposals = vinhgpt_library_proposals_table
    pending = select(proposals.c.source_id).where(
        proposals.c.source_id == sources.c.id,
        proposals.c.author_id == sources.c.user_id,
        proposals.c.status == "pending",
    ).exists()
    stmt = select(
        sources.c.id.cast(String).label("id"), sources.c.name, sources.c.type, sources.c.file_path,
        sources.c.file_name_map, sources.c.created_by, sources.c.retriever,
        acl.c.in_library, acl.c.access_level, metadata, status,
        (personal & ~pending & (role in {"staff", "admin"})).label("can_edit_metadata"),
    ).select_from(sources.outerjoin(acl, sources.c.id == acl.c.source_id).outerjoin(
        progress, sources.c.id == progress.c.source_id,
    )).where(sources.c.type == "local", func.left(sources.c.user_id, 8) != "__team__")
    if scope == "personal":
        stmt = stmt.where(personal)
    elif scope:
        stmt = stmt.where(published, acl.c.access_level == scope)
    else:
        stmt = stmt.where(or_(personal, published))
    if source_id is not None:
        stmt = stmt.where(sources.c.id == source_id)
        limit, offset = 1, 0
    elif request.args.get("category"):
        stmt = stmt.where(metadata["category"].astext == request.args["category"])
    document_type = request.args.get("document_type", "").strip().lower()
    if source_id is None and document_type:
        stmt = stmt.where(func.lower(metadata["document_type"].astext) == document_type)
    if source_id is None and request.args.get("status"):
        stmt = stmt.where(status == request.args["status"])
    if source_id is None and query:
        stmt = stmt.where(or_(
            func.strpos(func.lower(sources.c.name), query) > 0,
            func.strpos(func.lower(metadata.cast(String)), query) > 0,
        ))
    rows = conn.execute(stmt.order_by(sources.c.created_at.desc(), sources.c.id).limit(limit + 1).offset(offset))
    records = rows.mappings().all()
    return {"role": role, "sources": [{
        "id": row["id"], "name": (row["library_metadata"] or {}).get("title") or row["name"],
        "scope": row["access_level"] if row["in_library"] else "personal",
        "metadata": row["library_metadata"] or {}, "status": row["status"],
        "can_edit_metadata": bool(row["can_edit_metadata"]),
        "retriever": row["retriever"],
        "uploaded_by": row["created_by"] if row["created_by"] == owner else None,
        "pdfs": [{"id": key, "name": name} for key, (_, name) in pdf_originals(dict(row)).items()],
        "word_files": word_files(dict(row)),
    } for row in records[:limit]], "has_more": len(records) > limit}


@library_ns.route("/library")
class Library(Resource):
    def get(self):
        """List published sources within the user's access and their personal sources."""
        user_id = _identity()
        if not user_id:
            return _private_json({"message": "Vui lòng đăng nhập bằng tài khoản VinhUniGPT."}, 401)
        scope = request.args.get("scope")
        source_arg = request.args.get("source_id")
        try:
            source_id = UUID(source_arg) if source_arg is not None else None
        except ValueError:
            return _private_json({"message": "Mã tài liệu không hợp lệ."}, 400)
        if (
            scope not in {None, "personal", *AccessLevel}
            or request.args.get("category") not in {None, *CATEGORIES}
            or request.args.get("status") not in {None, "ready", "processing", "failed"}
            or len(request.args.get("document_type", "").strip()) > _TEXT_FIELDS["document_type"]
        ):
            return _private_json({"message": "Bộ lọc tài liệu không hợp lệ."}, 400)
        with db_readonly() as conn:
            role = VinhGPTACLRepository(conn).get_role(user_id)
            if not role:
                return _private_json({"message": "Bạn chưa được cấp quyền vào kho tri thức."}, 403)
            return _private_json(_catalog(conn, user_id, role, scope, source_id))


@library_ns.route("/library/<uuid:source_id>/metadata")
class LibraryDraftMetadata(Resource):
    def put(self, source_id: UUID):
        """Save an owner's unreviewed metadata without changing source ACL or catalog facts."""
        actor = _identity()
        if not actor:
            return _private_json({"message": "Vui lòng đăng nhập."}, 401)
        try:
            metadata = parse_library_metadata(request.get_json(silent=True))
        except ValueError:
            return _private_json({"message": "Thông tin tài liệu không hợp lệ."}, 400)
        with db_session() as conn:
            if VinhGPTACLRepository(conn).get_role(actor) not in {"staff", "admin"}:
                return _private_json({"message": "Cần quyền giảng viên hoặc cán bộ."}, 403)
            sources, acl = sources_table, vinhgpt_source_acl_table
            owned = conn.execute(select(sources.c.id).where(
                sources.c.id == source_id, sources.c.user_id == actor, sources.c.type == "local",
            ).with_for_update()).scalar_one_or_none()
            if owned is None:
                return _private_json({"message": _NOT_FOUND}, 404)
            try:
                _, access = load_source(conn, str(source_id), actor, "use")
                if access.is_team_item:
                    return _private_json({"message": _NOT_FOUND}, 404)
                published = conn.execute(select(acl.c.in_library).where(acl.c.source_id == source_id)).scalar_one_or_none()
                if published or under_review(conn, source_id):
                    return _private_json({"message": "Tài liệu đang chờ duyệt hoặc đã công bố."}, 409)
                load_source(conn, str(source_id), actor, "edit")
            except AccessDenied as error:
                return _private_json({"message": _NOT_FOUND}, error.status)
            SourcesRepository(conn).set_metadata_key(str(source_id), actor, DRAFT_METADATA_KEY, metadata)
            AuthEventsRepository(conn).insert(actor, "vinhgpt_library_draft_metadata_changed", metadata={
                "source_id": str(source_id), "fields": sorted(metadata),
            })
        return _private_json({"metadata": metadata})


@library_ns.route("/library/<uuid:source_id>/<any(pdf,docx):kind>/<string:file_id>")
class LibraryPDF(Resource):
    def get(self, source_id: UUID, kind: str, file_id: str):
        """Stream and range-serve one authorized original without accepting a filename or path."""
        user_id = _identity()
        if not user_id:
            return _private_json({"message": "Vui lòng đăng nhập bằng tài khoản VinhUniGPT."}, 401)
        with db_readonly() as conn:
            try:
                source, _ = load_source(conn, str(source_id), user_id, "use")
            except AccessDenied as error:
                return _private_json({"message": _NOT_FOUND}, error.status)
        return serve_library_original(source, kind, file_id)


def serve_library_original(source: dict, kind: str, file_id: str):
    """Serve authorized PDFs inline and Word documents as downloads."""
    original = library_originals(source, kind).get(file_id)
    if original is None:
        return _private_json({"message": _NOT_FOUND}, 404)
    key, filename = original
    storage = StorageCreator.get_storage()
    try:
        size = storage.get_file_size(key)
        stream = storage.get_file(key)
    except (FileNotFoundError, ValueError):
        return _private_json({"message": _NOT_FOUND}, 404)
    try:
        valid = _word_document(stream) if kind == "docx" else stream.read(5) == b"%PDF-"
        if not valid:
            stream.close()
            return _private_json({"message": _NOT_FOUND}, 404)
        if kind == "docx" and request.args.get("preview") == "1":
            with stream:
                preview = _word_preview(stream)
            if preview is None:
                return _private_json({"message": "Không thể tạo bản xem trước Word."}, 422)
            return _private_json(preview)
        stream.seek(0)
        mime = _DOCX_MIME if kind == "docx" else "application/pdf"
        response = send_file(stream, mimetype=mime, download_name=filename,
                             as_attachment=kind == "docx" or request.args.get("download") == "1", conditional=False)
        response.content_length = size
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response.make_conditional(request, accept_ranges=True, complete_length=size)
    except Exception:
        stream.close()
        raise


@library_ns.route("/admin/library/<uuid:source_id>")
class LibraryPublication(Resource):
    @vinhgpt_admin_required
    def put(self, source_id: UUID):
        """Publish, update or unpublish a document an administrator may already manage."""
        body = request.get_json(silent=True)
        try:
            if not isinstance(body, dict) or type(body.get("published")) is not bool:
                raise ValueError("published")
            published = body["published"]
            level = AccessLevel(body["access_level"]) if published else None
            metadata = parse_library_metadata(body.get("metadata", {})) if published else None
        except (KeyError, ValueError, TypeError):
            return _private_json({"message": "Thông tin công bố tài liệu không hợp lệ."}, 400)
        with db_session() as conn:
            if settings.AUTH_TYPE == "local" and not _lock_local_admin(conn):
                return _admin_denied()
            owner = request.decoded_token["sub"]
            source_row = conn.execute(select(sources_table.c.id).where(sources_table.c.id == source_id)
                                      .with_for_update()).scalar_one_or_none()
            if source_row is None:
                return _private_json({"message": _NOT_FOUND}, 404)
            if reviewed_publication(conn, source_id):
                source = SourcesRepository(conn).get_by_id(str(source_id))
            else:
                try:
                    source, access = load_source(conn, str(source_id), owner, "edit")
                except AccessDenied as error:
                    return denied_response(error)
                if access.is_team_item:
                    return _private_json({"message": "Tài liệu thuộc nhóm cần được chuyển giao trước khi công bố."}, 409)
            if published:
                if not ready_library_source(conn, source):
                    return _private_json({"message": "Cần có PDF hoặc DOCX đã xử lý xong để công bố."}, 409)
                publish_source(conn, source_id, level, metadata)
            else:
                unpublish_source(conn, source_id, owner)
            AuthEventsRepository(conn).insert(owner, "vinhgpt_library_publication_changed", metadata={
                "source_id": str(source_id), "published": published, "access_level": level,
            })
        return _private_json({"success": True, "published": published})

"""Access, publication and file-delivery tests for the VinhUniGPT library."""

from contextlib import contextmanager
from unittest.mock import Mock

import pytest

from docsgpt.api.user.resource_access import AccessDenied, require
from docsgpt.security.vinhgpt_authorization import authorize_source
from docsgpt.storage.db.repositories.sources import SourcesRepository
from docsgpt.storage.db.repositories.vinhgpt_library import (
    add_catalog_identity_to_passages,
    catalog_facts,
    catalog_identity_for_prompt,
    default_library_sources,
)
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.local import LocalStorage


@pytest.fixture()
def library(pg_conn, tmp_path, monkeypatch):
    from docsgpt.api.user import authz, vinhgpt, vinhgpt_library, vinhgpt_proposals
    from docsgpt.api.user.sources import chunks
    from docsgpt.app import app
    from docsgpt.security import vinhgpt_authorization, vinhgpt_local_auth

    @contextmanager
    def database():
        yield pg_conn

    for module in (authz, chunks, vinhgpt, vinhgpt_library, vinhgpt_proposals, vinhgpt_authorization, vinhgpt_local_auth):
        for name in ("db_session", "db_readonly"):
            if hasattr(module, name):
                monkeypatch.setattr(module, name, database)
    settings = vinhgpt_library.settings
    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(settings, "JWT_SECRET_KEY", "library-tests-signing-key-not-for-production")
    monkeypatch.setattr(vinhgpt_local_auth, "_login_budget", lambda _: None)
    monkeypatch.setattr(vinhgpt_library.StorageCreator, "get_storage", lambda: LocalStorage(str(tmp_path)))
    client = app.test_client()
    actors = {}
    for role in ("student", "staff", "admin"):
        username, password = f"library-{role}", "long-password-for-tests"
        user_id = LocalAuthRepository(pg_conn).create(username, password, role)
        login = client.post("/api/auth/local/login", json={"username": username, "password": password})
        assert login.status_code == 200
        actors[role] = (user_id, {"Authorization": f"Bearer {login.json['token']}"})

    contents = b"%PDF-1.7\nSynthetic catalog fixture\n%%EOF"
    base = "inputs/library-qa/fixture"
    (tmp_path / base).mkdir(parents=True)
    (tmp_path / base / "fixture.pdf").write_bytes(contents)

    def source(name, role, *, config=None, filename="fixture.pdf"):
        display = "Tệp PDF.pdf" if filename == "fixture.pdf" else filename
        return SourcesRepository(pg_conn).create(
            name, user_id=actors[role][0], type="local", file_path=base, file_name_map={filename: display},
            config=config,
        )["id"]

    return client, actors, source, contents


def test_word_publication_rechecks_package_scope_and_withdrawal(library, tmp_path):
    from zipfile import ZipFile

    client, actors, source, _ = library
    student, staff, admin = (actors[role][1] for role in ("student", "staff", "admin"))
    filename = "appendix.docx"
    sid = source("Word fixture", "staff", filename=filename)
    path = tmp_path / "inputs/library-qa/fixture" / filename
    path.write_bytes(b"invalid package")
    submit = f"/api/vinhgpt/library/proposals/{sid}"
    review = f"/api/vinhgpt/admin/library/proposals/{sid}"
    assert client.post(submit, headers=staff, json={"scope": "public"}).status_code == 409
    with ZipFile(path, "w") as package:
        package.writestr("[Content_Types].xml", '<Types><Override PartName="/word/document.xml" '
                         'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.'
                         'document.main+xml"/></Types>')
        from docsgpt.api.user.vinhgpt_library import _WORD_NS

        package.writestr("word/document.xml", f'<w:document xmlns:w="{_WORD_NS[1:-1]}"><w:body>'
                         '<w:p><w:r><w:t>Nội dung Word</w:t></w:r></w:p></w:body></w:document>')
    assert client.post(submit, headers=staff, json={"scope": "public"}).status_code == 201
    pending, = client.get("/api/vinhgpt/admin/library/proposals?status=pending", headers=admin).json["proposals"]
    item, = pending["word_files"]
    original = f"/api/vinhgpt/library/{sid}/docx/{item['id']}"
    assert client.get(original, headers=student).status_code == 404
    assert client.get(original + "?preview=1", headers=student).status_code == 404
    assert client.get(original + "?preview=1", headers=staff).json == {"text": "Nội dung Word", "truncated": False}
    preview = client.get(f"{review}/docx/{item['id']}", headers=admin)
    assert preview.data == path.read_bytes() and preview.headers["Content-Disposition"].startswith("attachment")
    preview = client.get(f"{review}/docx/{item['id']}?preview=1", headers=admin)
    assert preview.json["text"] == "Nội dung Word" and preview.headers["Cache-Control"] == "private, no-store"
    valid = path.read_bytes()
    with ZipFile(path, "a") as package:
        package.writestr("word/vbaProject.bin", "")
    assert client.put(review, headers=admin, json={"action": "approve"}).status_code == 409
    path.write_bytes(valid)
    assert client.put(review, headers=admin, json={"action": "approve"}).status_code == 200
    assert client.get(original, headers=student).data == valid
    assert client.get(f"{review}/docx/{item['id']}?preview=1", headers=admin).status_code == 404
    assert client.put(f"/api/vinhgpt/admin/library/{sid}", headers=admin, json={"published": False}).status_code == 200
    assert client.get(original, headers=student).status_code == 404
    assert client.get(original + "?preview=1", headers=student).status_code == 404


def test_library_publication_permissions_and_file_range(library, pg_conn):
    client, actors, source, contents = library
    sid = source("Quy chế thử nghiệm", "admin")
    private = source("Không hiển thị với quản trị", "staff")
    admin, staff, student = (actors[role][1] for role in ("admin", "staff", "student"))
    admin_api = "/api/vinhgpt/admin/library/"
    library_api = "/api/vinhgpt/library"

    def catalog(headers, suffix=""):
        response = client.get(library_api + suffix, headers=headers)
        assert response.status_code == 200 and "no-store" in response.headers["Cache-Control"]
        return response.json["sources"]

    def publish(level, target=sid, headers=admin):
        return client.put(admin_api + str(target), headers=headers, json={
            "published": True, "access_level": level,
            "metadata": {"category": "training", "number": "02/QA", "document_type": "Quyết định"},
        })

    assert client.get(library_api).status_code == 401
    assert {row["id"] for row in catalog(staff)} == {str(private)}
    assert {row["id"] for row in catalog(admin)} == {str(sid)}
    assert catalog(student) == []
    assert publish("public", target=private).status_code == 404
    assert publish("public", headers=staff).status_code == 403

    assert publish("staff_only").status_code == 200
    assert default_library_sources(pg_conn, actors["staff"][0]) == []
    row, = catalog(staff, "?category=training&q=02%2FQA&document_type=QUY%E1%BA%BET%20%C4%90%E1%BB%8ANH&limit=1")
    assert row["id"] == str(sid) and row["metadata"]["number"] == "02/QA"
    assert row["scope"] == "staff_only" and "file_path" not in row
    assert catalog(staff, "?document_type=Thong%20tu") == []
    assert catalog(student, "?document_type=Quy%E1%BA%BFt%20%C4%91%E1%BB%8Bnh") == []
    pdf = f"{library_api}/{sid}/pdf/{row['pdfs'][0]['id']}"
    assert client.get(pdf, headers=student).status_code == 404
    assert not authorize_source(pg_conn, actors["student"][0], sid)
    assert authorize_source(pg_conn, actors["staff"][0], sid)
    with pytest.raises(AccessDenied) as denied:
        require(pg_conn, "source", str(sid), actors["staff"][0], "edit")
    assert denied.value.status == 403

    response = client.get(pdf, headers={**staff, "Range": "bytes=0-4"})
    assert response.status_code == 206 and response.data == b"%PDF-"
    assert response.headers["Content-Range"] == f"bytes 0-4/{len(contents)}"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    response = client.get(pdf + "?download=1", headers=staff)
    assert response.data == contents and response.headers["Content-Disposition"].startswith("attachment;")
    assert client.get(pdf + "-unknown", headers=staff).status_code == 404

    assert publish("admin_only").status_code == 200
    assert client.get(pdf, headers=staff).status_code == 404
    assert client.get(pdf, headers=admin).status_code == 200
    assert publish("public").status_code == 200
    assert default_library_sources(pg_conn, actors["student"][0]) == [str(sid)]
    assert client.get(pdf, headers=student).status_code == 200
    assert client.put(admin_api + str(sid), headers=admin, json={"published": False}).status_code == 200
    assert catalog(student) == [] and client.get(pdf, headers=student).status_code == 404
    assert not authorize_source(pg_conn, actors["student"][0], sid)
    assert default_library_sources(pg_conn, actors["student"][0]) == []


def test_library_metadata_and_original_keys():
    from docsgpt.api.user.vinhgpt_library import parse_library_metadata, pdf_originals

    assert parse_library_metadata({"issued_on": "2026-01-02", "issuer": "  Đại học Vinh  "}) == {
        "issued_on": "2026-01-02", "issuer": "Đại học Vinh",
    }
    with pytest.raises(ValueError):
        parse_library_metadata({"pages": True})
    with pytest.raises(ValueError):
        parse_library_metadata({"issued_on": "2026-02-31"})
    assert not pdf_originals({"type": "local", "file_path": "inputs", "file_name_map": {"a.pdf": "a.pdf"}})
    assert len(pdf_originals({"type": "local", "file_path": "inputs/source", "file_name_map": {
        "notes.txt": "notes.txt", "docs/appendix.pdf": "Phụ lục.pdf",
    }})) == 1


def test_citation_uses_single_published_pdf_number_with_source_permission(library, monkeypatch):
    from docsgpt.api.user.sources import chunks

    client, actors, source, _ = library
    admin = actors["admin"][1]
    student = actors["student"][1]
    sid = source("Published fixture", "admin")
    publish = f"/api/vinhgpt/admin/library/{sid}"
    citation = f"/api/sources/{sid}/chunk?chunk_key={'a' * 32}"
    store = Mock()
    store.get_chunk_by_key.return_value = {"doc_id": "fixture", "text": "Original passage.", "metadata": {}}
    monkeypatch.setattr(chunks, "get_vector_store", lambda _: store)

    assert client.get(citation, headers=student).status_code in {403, 404}
    store.get_chunk_by_key.assert_not_called()
    assert client.put(publish, headers=admin, json={
        "published": True, "access_level": "public", "metadata": {"number": "02/QA"},
    }).status_code == 200
    response = client.get(citation, headers=student)
    assert response.status_code == 200
    assert response.json["source"]["document_number"] == "02/QA"
    assert response.json["chunk"]["text"] == "Original passage."
    assert client.put(publish, headers=admin, json={"published": False}).status_code == 200
    assert client.get(citation, headers=student).status_code in {403, 404}


def test_processing_status_filter_keeps_catalog_permissions(library, pg_conn):
    from docsgpt.storage.db.repositories.ingest_chunk_progress import IngestChunkProgressRepository

    client, actors, source, _ = library
    admin = actors["admin"][1]
    student = actors["student"][1]
    ready = str(source("Ready fixture", "admin"))
    processing = str(source("Processing fixture", "admin"))
    failed = str(source("Failed fixture", "admin"))
    base = "/api/vinhgpt/library"
    published = client.put(f"/api/vinhgpt/admin/library/{ready}", headers=admin, json={
        "published": True, "access_level": "public", "metadata": {"signed_on": "2026-01-02"},
    })
    assert published.status_code == 200
    progress = IngestChunkProgressRepository(pg_conn)
    progress.init_progress(processing, 4)
    progress.init_progress(failed, 4)
    assert progress.mark_failed(failed)

    for status, expected in (("ready", ready), ("processing", processing), ("failed", failed)):
        response = client.get(f"{base}?status={status}&limit=1", headers=admin)
        assert response.status_code == 200
        row, = response.json["sources"]
        assert (row["id"], row["status"]) == (expected, status)
        assert response.json["has_more"] is False

    visible, = client.get(f"{base}?status=ready", headers=student).json["sources"]
    assert visible["metadata"] == {"signed_on": "2026-01-02"}
    assert client.get(f"{base}?status=processing", headers=student).json["sources"] == []
    assert client.get(f"{base}?status=failed", headers=student).json["sources"] == []
    assert client.get(f"{base}?status=missing", headers=admin).status_code == 400


def test_revoked_source_is_withheld_from_conversation_and_model_history(library, pg_conn, monkeypatch):
    from docsgpt.api import async_sse
    from docsgpt.api.answer.services import conversation_service
    from docsgpt.api.user.conversations import routes
    from docsgpt.api.user.sharing import routes as sharing
    from docsgpt.storage.db.repositories.conversations import ConversationsRepository
    from docsgpt.storage.db.repositories.shared_conversations import SharedConversationsRepository
    from docsgpt.streaming import event_replay

    @contextmanager
    def database():
        yield pg_conn

    monkeypatch.setattr(routes, "db_readonly", database)
    monkeypatch.setattr(conversation_service, "db_readonly", database)
    monkeypatch.setattr(async_sse, "db_readonly", database)
    monkeypatch.setattr(event_replay, "db_readonly", database)
    monkeypatch.setattr(sharing, "db_readonly", database)
    monkeypatch.setattr(sharing, "db_session", database)
    client, actors, source, _ = library
    source_id = str(source("Nguồn kiểm thử", "admin"))
    admin, student = actors["admin"][1], actors["student"][1]
    student_id = actors["student"][0]
    endpoint = f"/api/vinhgpt/admin/library/{source_id}"
    assert client.put(endpoint, headers=admin, json={
        "published": True, "access_level": "public", "metadata": {},
    }).status_code == 200

    repo = ConversationsRepository(pg_conn)
    chat_id = str(repo.create(student_id, name="Kiểm tra lịch sử")["id"])
    repo.append_message(chat_id, {"prompt": "Xin chào", "response": "Chào bạn"})
    saved = repo.append_message(chat_id, {
        "prompt": "Hỏi về tài liệu",
        "response": "Nội dung kiểm thử có nguồn",
        "thought": "Suy luận kiểm thử",
        "sources": [{"source_id": source_id, "text": "Trích đoạn kiểm thử", "chunk_key": "fixture"}],
        "metadata": {"answer_origin": {"provider": "qwen", "model": "qwen3.5:2b"}},
    })
    repo.append_message(chat_id, {"prompt": "Nhắc lại", "response": "Nội dung lặp lại từ lượt trước"})
    chat_path = f"/api/get_single_conversation?id={chat_id}"
    tail_path = f"/api/messages/{saved['id']}/tail"
    assert "Nội dung kiểm thử có nguồn" in client.get(chat_path, headers=student).json["queries"][1]["response"]
    initial_tail = client.get(tail_path, headers=student).json
    assert "Trích đoạn kiểm thử" in initial_tail["sources"][0]["text"]
    assert initial_tail["answer_origin"] == {"provider": "qwen", "model": "qwen3.5:2b"}
    assert async_sse._user_owns_message(str(saved["id"]), student_id)
    snapshot = SharedConversationsRepository(pg_conn).get_or_create(
        chat_id, student_id, is_promptable=False, first_n_queries=3,
    )
    assert client.get(f"/api/shared_conversation/{snapshot['uuid']}").status_code == 404
    assert client.post("/api/share?isPromptable=false", headers=student, json={
        "conversation_id": chat_id,
    }).status_code == 403

    assert client.put(endpoint, headers=admin, json={"published": False}).status_code == 200
    for path in (chat_path, tail_path):
        response = client.get(path, headers=student)
        assert response.status_code == 200
        payload = str(response.json)
        for protected in ("Nội dung kiểm thử có nguồn", "Trích đoạn kiểm thử", "Suy luận kiểm thử",
                          "Nội dung lặp lại từ lượt trước", source_id, "qwen3.5:2b"):
            assert protected not in payload
    assert client.get(tail_path, headers=student).json["access_withheld"] is True
    history = conversation_service.ConversationService().get_conversation(chat_id, student_id)
    assert [row["response"] for row in history["queries"]] == ["Chào bạn"]
    assert not async_sse._user_owns_message(str(saved["id"]), student_id)
    lines, _, terminal = event_replay.read_snapshot_lines(str(saved["id"]), None, student_id)
    assert terminal and "document_access_changed" in lines[0]
    assert len(repo.get_messages(chat_id)) == 3


def test_catalog_identity_for_default_prompt_accepts_only_structured_fields():
    assert catalog_identity_for_prompt({
        "published": {
            "number": " 03596 / QĐ – ĐHV ", "issued_on": "2026-10-07",
            "title": "Tựa đề", "description": "Tóm tắt", "issuer": "Tên cơ quan",
        },
        "unstructured": {"number": "25/QĐ-ĐHV changed", "effective_on": "unknown"},
    }) == {"published": {"number": "03596/QĐ-ĐHV", "issued_on": "2026-10-07"}}


def test_verified_identity_corrects_ocr_in_model_context_only():
    original = {"source_id": "source-a", "chunk_key": "original-key",
                "text": "TRƯỜNG ĐẠI HỌC VINH\nSó: $500/QD-DHV\nThay thế Quyết định số 234/QĐ-ĐHV."}
    unknown = {"source_id": "source-b", "text": "Só: $600/QD-DHV"}
    withheld = {"source_id": "source-a", "text": "Withheld", "withheld": "policy"}
    facts = {"source-a": {"number": "5500/QĐ-ĐHV", "issued_on": "2026-10-07", "issuer": "Trường Đại học Vinh"}}
    enriched, untouched, blocked = add_catalog_identity_to_passages([original, unknown, withheld], facts)
    assert "Só: 5500/QĐ-ĐHV" in enriched["text"]
    assert "2026-10-07" in enriched["text"] and "234/QĐ-ĐHV" in enriched["text"]
    assert enriched["chunk_key"] == "original-key" and "Só: $500/QD-DHV" in original["text"]
    assert untouched == unknown
    assert blocked == withheld


@pytest.mark.parametrize(("observed", "verified", "expected"), [
    ("596 /QD-DHV", "3596/QĐ-ĐHV", "596/QD-DHV"),
    ("3596 /QD – DHV /QĐ-ĐHV", "3596/QĐ-ĐHV", "3596/QĐ-ĐHV"),
    ("$596 /\n QD‑DHV", "3596/QĐ-ĐHV", "3596/QĐ-ĐHV"),
    ("$596 /QD-DHV", "3597/QĐ-ĐHV", "$596/QD-DHV"),
    ("$596 /QD-UBND", "3596/QĐ-ĐHV", "$596/QD-UBND"),
    ("12 / 2026 / NĐ – CP /2026/ND-CP", "12/2026/NĐ-CP", "12/2026/NĐ-CP"),
    ("12/QĐ-ĐHV /QĐ-UBND", "12/QĐ-ĐHV", "12/QĐ-ĐHV /QĐ-UBND"),
    ("0005/QĐ-ĐHV", "5/QĐ-ĐHV", "0005/QĐ-ĐHV"),
    ("12/2026", "12/2026/NĐ-CP", "12/2026"),
])
def test_catalog_identifier_normalization(observed, verified, expected):
    text = f"TRƯỜNG ĐẠI HỌC VINH\nSố: {observed}\nNghệ An\nĐiều 3. Dẫn Quyết định số 536/QĐ-ĐHV."
    original = {"source_id": "a", "text": text, "metadata": {"number": observed}}
    facts = {"a": {"issuer": "Trường Đại học Vinh", "number": verified}}
    enriched, = add_catalog_identity_to_passages([original], facts)
    assert f"Số: {expected}\nNghệ An" in enriched["text"]
    assert enriched["text"].endswith("Điều 3. Dẫn Quyết định số 536/QĐ-ĐHV.")
    assert original["text"] == text and enriched["metadata"]["number"] == observed


def test_agentic_catalog_context_checks_reader_and_keeps_citation(library, pg_conn, monkeypatch):
    from docsgpt.agents.tools.internal_search import InternalSearchTool
    from docsgpt.api.user.resource_access import run_reader
    from docsgpt.storage.db import session

    @contextmanager
    def database():
        yield pg_conn

    monkeypatch.setattr(session, "db_readonly", database)

    client, actors, source, _ = library
    source_id = str(source("Tài liệu nội bộ", "admin"))
    admin_id, headers = actors["admin"]
    result = client.put(f"/api/vinhgpt/admin/library/{source_id}", headers=headers, json={
        "published": True, "access_level": "staff_only",
        "metadata": {"number": "25/QĐ-ĐHV", "issuer": "Trường Đại học Vinh"},
    })
    assert result.status_code == 200
    doc = {"source_id": source_id, "text": "TRƯỜNG ĐẠI HỌC VINH\nSố: 25 /QD-DHV", "chunk_key": "original"}
    tool = InternalSearchTool({"decoded_token": {"sub": admin_id}})
    with run_reader(actors["student"][0]):
        assert tool._catalog_context([doc]) == [doc]
    with run_reader(actors["staff"][0]):
        enriched, = tool._catalog_context([doc])
    assert "Số: 25/QĐ-ĐHV" in enriched["text"] and enriched["chunk_key"] == doc["chunk_key"]
    assert doc["text"].endswith("25 /QD-DHV")


def test_agentic_search_rechecks_publication_before_reusing_retriever(library, pg_conn, monkeypatch):
    from docsgpt.agents.tools.internal_search import InternalSearchTool
    from docsgpt.api.user.resource_access import run_reader
    from docsgpt.storage.db import session

    @contextmanager
    def database():
        yield pg_conn

    monkeypatch.setattr(session, "db_readonly", database)
    client, actors, source, _ = library
    source_id = str(source("Nguồn kiểm thử thu hồi", "admin"))
    admin_id, admin_headers = actors["admin"]
    endpoint = f"/api/vinhgpt/admin/library/{source_id}"
    assert client.put(endpoint, headers=admin_headers, json={
        "published": True, "access_level": "public", "metadata": {"title": "Nguồn kiểm thử thu hồi"},
    }).status_code == 200

    retriever = Mock()
    retriever.search.return_value = [{"text": "Nội dung kiểm thử", "source_id": source_id, "source": "fixture.pdf"}]
    tool = InternalSearchTool({
        "source": {"active_docs": [source_id]},
        "sources": [{"id": source_id}],
        "decoded_token": {"sub": admin_id},
    })
    monkeypatch.setattr(tool, "_get_retriever", Mock(return_value=retriever))
    with run_reader(actors["student"][0]):
        assert "Nội dung kiểm thử" in tool.execute_action("search", query="Kiểm tra quyền")

    assert client.put(endpoint, headers=admin_headers, json={"published": False}).status_code == 200
    with run_reader(actors["student"][0]):
        assert tool.execute_action("search", query="Kiểm tra lại quyền") == "Không có nguồn tài liệu được phép truy cập."
        assert tool.execute_action("list_files") == "Không có nguồn tài liệu được phép truy cập."
    retriever.search.assert_called_once_with("Kiểm tra quyền")


@pytest.mark.parametrize(
    "explicit,agent_type,revoked,followup",
    [
        (False, "classic", False, False),
        (True, "classic", False, False),
        (False, "agentic", False, False),
        (False, "classic", True, False),
        (False, "classic", False, True),
    ],
)
def test_campus_catalog_prefetch_preserves_explicit_selection_and_nonclassic_exposure(
    library, pg_conn, monkeypatch, explicit, agent_type, revoked, followup,
):
    from docsgpt.api.answer.services import stream_processor
    from docsgpt.storage.db import session

    @contextmanager
    def database():
        yield pg_conn

    monkeypatch.setattr(stream_processor, "db_readonly", database)
    monkeypatch.setattr(session, "db_readonly", database)
    client, actors, source, _ = library
    source_id = str(source("Quy chế thử nghiệm", "admin", config={
        "retrieval": {"exposure": "agentic_tool", "retriever": "hybrid"},
    }))
    endpoint = f"/api/vinhgpt/admin/library/{source_id}"
    assert client.put(endpoint, headers=actors["admin"][1], json={
        "published": True, "access_level": "public", "metadata": {"title": "Quy chế thử nghiệm"},
    }).status_code == 200

    data = {"isNoneDoc": True}
    if explicit:
        private_id = str(source("Nguồn riêng", "admin"))
        data = {"active_docs": [source_id, private_id]}
    reader = actors["student"][0]
    processor = stream_processor.StreamProcessor(data, {"sub": reader})
    processor.agent_config["agent_type"] = agent_type

    def initialize():
        processor._configure_source()
        processor._apply_vinhgpt_acl(reader)
        if followup:
            processor.history = [{"prompt": "Đây là văn bản nào?", "response": "Đây là quy chế đào tạo."}]
        if revoked:
            response = client.put(endpoint, headers=actors["admin"][1], json={"published": False})
            assert response.status_code == 200

    monkeypatch.setattr(processor, "initialize", initialize)
    prefetch = Mock(return_value=(None, None))
    monkeypatch.setattr(processor, "pre_fetch_docs", prefetch)
    prefetch_tools = Mock(return_value=None)
    monkeypatch.setattr(processor, "pre_fetch_tools", prefetch_tools)
    create = Mock()
    monkeypatch.setattr(processor, "create_agent", create)

    agent = processor.build_agent("Hỏi về quy chế")
    assert agent.university_reduced_selection is (explicit and agent_type == "classic")
    if revoked:
        prefetch.assert_not_called()
        assert processor._build_per_source_list() == []
        assert create.call_args.kwargs["agentic_sources"] is None
        return
    assert processor._build_per_source_list()[0]["id"] == source_id
    assert processor._build_per_source_list()[0]["retrieval"].retriever == "hybrid"
    if agent_type == "classic" and (explicit or not followup):
        prefetch.assert_called_once_with("Hỏi về quy chế", exposure=None)
        assert create.call_args.kwargs["agentic_sources"] is None
        assert create.call_args.kwargs["tools_data"] is None
        prefetch_tools.assert_not_called()
        assert not processor.data.get("isNoneDoc")
        if explicit:
            assert processor.source["active_docs"] == [source_id]
    else:
        prefetch.assert_called_once_with("Hỏi về quy chế", exposure="prefetch")
        assert create.call_args.kwargs["agentic_sources"][0]["id"] == source_id


def test_staff_proposal_lifecycle_and_private_data(library, pg_conn):
    client, actors, source, contents = library
    source_id = str(source("Tài liệu đề xuất", "staff"))
    private_id = str(source("Tài liệu riêng", "staff"))
    admin, staff, student = (actors[role][1] for role in ("admin", "staff", "student"))
    submit = "/api/vinhgpt/library/proposals"
    review = "/api/vinhgpt/admin/library/proposals"
    submission = f"{submit}/{source_id}"
    review_action = f"{review}/{source_id}"
    proposal = {"scope": "staff_only", "note": "Đề nghị xem xét"}
    assert client.get(submit, headers=student).status_code == 403
    assert client.post(submission, headers=student, json=proposal).status_code == 403
    assert client.get(review, headers=staff).status_code == 403
    assert client.put(f"{review}/{private_id}", headers=admin, json={"action": "approve"}).status_code == 404
    assert client.post(submission, headers=staff, json=proposal).status_code == 201
    assert client.post(submission, headers=staff, json=proposal).status_code == 409
    with pytest.raises(AccessDenied):
        require(pg_conn, "source", source_id, actors["staff"][0], "edit")
    assert not authorize_source(pg_conn, actors["admin"][0], source_id)
    pending, = client.get(review + "?status=pending", headers=admin).json["proposals"]
    assert pending["source_id"] == source_id and pending["author_note"] == proposal["note"]
    pdf = f"{review_action}/pdf/{pending['pdfs'][0]['id']}"
    assert client.get(pdf, headers=student).status_code == 403
    assert client.get(pdf, headers=admin).data == contents

    assert client.delete(submission, headers=staff).json["status"] == "withdrawn"
    assert client.get(pdf, headers=admin).status_code == 404
    assert require(pg_conn, "source", source_id, actors["staff"][0], "edit").can("edit")
    assert client.post(submission, headers=staff, json=proposal).status_code == 201
    assert client.put(review_action, headers=admin, json={"action": "reject", "note": "Cần bổ sung"}).status_code == 200
    rejected, = client.get(submit + "?status=rejected", headers=staff).json["proposals"]
    assert rejected["review_note"] == "Cần bổ sung"

    assert client.post(submission, headers=staff, json=proposal).status_code == 201
    assert client.put(review_action, headers=staff, json={"action": "approve"}).status_code == 403
    assert client.put(review_action, headers=admin, json={"action": "approve"}).json["status"] == "approved"
    assert client.get(pdf, headers=admin).status_code == 404
    assert authorize_source(pg_conn, actors["admin"][0], source_id)
    assert not authorize_source(pg_conn, actors["student"][0], source_id)
    with pytest.raises(AccessDenied):
        require(pg_conn, "source", source_id, actors["staff"][0], "edit")
    admin_docs = client.get("/api/vinhgpt/admin/sources", headers=admin).json["sources"]
    assert {doc["id"] for doc in admin_docs} == {source_id}
    result = client.put(f"/api/vinhgpt/admin/library/{source_id}", headers=admin, json={"published": False})
    assert result.status_code == 200
    assert require(pg_conn, "source", source_id, actors["staff"][0], "edit").can("edit")
    assert not authorize_source(pg_conn, actors["admin"][0], source_id)
    assert client.get(submit + "?status=unpublished", headers=staff).json["proposals"][0]["source_id"] == source_id


def test_personal_metadata_is_private_and_requires_independent_review(library, pg_conn):
    client, actors, source, _ = library
    sid = str(source("Tên tệp", "staff"))
    staff, admin, student = (actors[role][1] for role in ("staff", "admin", "student"))
    catalog = "/api/vinhgpt/library"
    path = f"{catalog}/{sid}/metadata"
    review = "/api/vinhgpt/admin/library/proposals"
    draft = {"title": "Tài liệu nháp", "number": "999", "category": "training"}
    SourcesRepository(pg_conn).set_metadata_key(sid, actors["staff"][0], "preserved", True)

    assert client.put(path, json=draft).status_code == 401
    assert client.put(path, headers=student, json=draft).status_code == 403
    assert client.put(path, headers=admin, json=draft).status_code == 404
    assert client.put(path, headers=staff, json={"published": True}).status_code == 400
    response = client.put(path, headers=staff, json=draft)
    assert response.json == {"metadata": draft}
    assert response.headers["Cache-Control"] == "private, no-store"
    assert SourcesRepository(pg_conn).get_by_id(sid)["metadata"]["preserved"] is True
    row, = client.get(f"{catalog}?q=999&category=training", headers=staff).json["sources"]
    assert row["metadata"] == draft and row["can_edit_metadata"]
    assert client.get(f"{catalog}?category=training", headers=admin).json["sources"] == []
    assert client.get(f"{catalog}?source_id={sid}", headers=student).json["sources"] == []
    assert client.get(f"{catalog}?source_id={sid}&offset=99", headers=staff).json["sources"] == [row]
    assert catalog_facts(pg_conn, [sid]) == {}

    assert client.post(f"{catalog}/proposals/{sid}", headers=staff, json={"scope": "public"}).status_code == 201
    assert not client.get(catalog, headers=staff).json["sources"][0]["can_edit_metadata"]
    assert client.put(path, headers=staff, json={}).status_code == 409
    proposal, = client.get(review, headers=admin).json["proposals"]
    assert proposal["draft_metadata"] == draft
    verified = {"number": "111"}
    assert client.put(f"{review}/{sid}", headers=admin, json={"action": "approve", "metadata": verified}).status_code == 200
    public, = client.get(catalog, headers=student).json["sources"]
    assert public["metadata"] == verified and public["name"] == "Tên tệp" and not public["can_edit_metadata"]
    assert client.put(path, headers=staff, json={}).status_code == 409
    assert catalog_facts(pg_conn, [sid])[sid]["number"] == "111"


def test_university_model_usage_has_no_account_or_prompt_fields(library, pg_conn):
    from docsgpt.llm.university import GEMINI_FALLBACK
    from docsgpt.storage.db.repositories.token_usage import TokenUsageRepository

    client, actors, _, _ = library
    repo = TokenUsageRepository(pg_conn)
    student, headers = actors["student"]
    model = GEMINI_FALLBACK
    repo.insert(user_id=student, model_id=model, prompt_tokens=40, generated_tokens=20, duration_ms=900, ttft_ms=300,
                outcome="completed", provider_reported_tokens=True, source="fallback")
    repo.insert(user_id=student, model_id=model, prompt_tokens=40, duration_ms=1000, outcome="failed",
                provider_reported_tokens=False)
    repo.insert(user_id=student, model_id=model, prompt_tokens=15, duration_ms=0, ttft_ms=0)
    repo.insert(user_id="outside-campus", model_id=model, prompt_tokens=999, outcome="failed")
    path = "/api/vinhgpt/admin/llm/usage"
    assert client.get(path, headers=headers).status_code == 403
    assert client.get(path, headers=actors["staff"][1]).status_code == 403
    response = client.get(path + "?days=999", headers=actors["admin"][1])
    assert response.status_code == 200 and response.json["days"] == 30
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.json["models"] == [{
        "model_id": model, "calls": 3, "prompt_tokens": 95, "generated_tokens": 20,
        "recorded_outcomes": 2, "failed": 1, "p50_ms": 950, "p95_ms": 995, "latency_samples": 2,
        "ttft_p50_ms": 300, "ttft_p95_ms": 300, "provider": "gemini", "fallback_calls": 1,
        "reported_calls": 1, "estimated_calls": 1, "unknown_token_calls": 1,
    }]

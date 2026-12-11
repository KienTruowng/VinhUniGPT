"""Regression tests for campus chat routing, legal retrieval and tool policy."""

from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from docsgpt.core.settings import settings
from docsgpt.prompts.composer import compose_preset
from docsgpt.retriever.campus_query import (
    legal_mention_subject,
    refers_to_previous_document,
    refusal_without_citations,
    requested_document_number,
    social_question,
    synthesis_question,
)
from docsgpt.retriever.legal_context import legal_date_question, provision_answer, provision_indices


@pytest.mark.parametrize(("text", "social"), [
    ("Xin chào, bạn là ai?", True), ("Cảm ơn bạn!", True), ("ban ten la gi?", True),
    ("Xin chào! Điều kiện xét miễn học phần là gì?", False), ("Cảm ơn. Quy chế có hiệu lực chưa?", False),
    ("Ai ký quyết định?", False),
])
def test_entire_social_utterance(text, social):
    assert social_question(text) is social


@pytest.mark.parametrize(("text", "expected"), [
    ("What is 2 + 3? Reply with only the number.", True),
    ("Tính 2 + 3 bằng bao nhiêu?", True),
    ("Thủ đô của Pháp là gì?", True),
    ("What is the capital of France?", True),
    ("What is 2 + 3? Kèm điều kiện tốt nghiệp.", False),
    ("What is the capital of France? And tuition rules?", False),
    ("Điều kiện của Trường Đại học Vinh là gì?", False),
    ("Thủ đô của Trường Đại học Vinh là gì?", False),
    ("Bao nhiêu tín chỉ theo Điều 5?", False),
])
def test_standalone_general_questions(text, expected):
    from docsgpt.retriever.campus_query import general_knowledge_question

    assert general_knowledge_question(text) is expected


@pytest.mark.parametrize("explicit_selection", [False, True])
def test_only_implicit_catalog_is_skipped_for_arithmetic(monkeypatch, explicit_selection):
    from docsgpt.api.answer.services.stream_processor import StreamProcessor
    from docsgpt.llm.university import UniversityLLMPolicy

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    data = {"isNoneDoc": False}
    if explicit_selection:
        data["active_docs"] = ["source"]
    processor = StreamProcessor(data, {"sub": "fixture"})
    processor.source = {"active_docs": ["source"]}
    processor.all_sources = [{"id": "source"}]
    processor._uses_campus_catalog = not explicit_selection
    processor._university_mode = "gemini"
    processor._university_policy = UniversityLLMPolicy(gemini_enabled=True)
    processor.initialize = Mock()
    processor._apply_vinhgpt_acl = Mock()
    processor._configure_university_turn = Mock()
    processor._exposure_partition = Mock(return_value=([], []))
    processor.pre_fetch_docs = Mock(return_value=(None, None))
    processor.create_agent = Mock(return_value=SimpleNamespace())

    processor.build_agent("What is 2 + 3? Reply with only the number.")

    assert processor.pre_fetch_docs.called is explicit_selection
    assert processor.all_sources == ([{"id": "source"}] if explicit_selection else [])
    assert processor.data["isNoneDoc"] is not explicit_selection
    if explicit_selection:
        processor._apply_vinhgpt_acl.assert_called_once()
    else:
        processor._apply_vinhgpt_acl.assert_not_called()


def test_reference_requires_document_or_number():
    assert refers_to_previous_document("Quyết định đó áp dụng cho ai?")
    assert not refers_to_previous_document("Khi nào nhập học?")
    assert requested_document_number("Quyet dinh so 0081 duoc ky khi nao?") == "0081"
    assert requested_document_number("So sánh quyết định 81 và quyết định 82") is None


@pytest.mark.parametrize(("question", "history", "expected", "selected"), [
    ("Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?", [], "older", False),
    ("Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?", ["Tôi nhập học năm 2026."], "older", False),
    ("Điều kiện tốt nghiệp là gì?", ["Tôi nhập học năm 2024."], "older", False),
    ("Điều kiện tốt nghiệp là gì?", ["Tôi nhập học năm 2024.", "Tôi sửa lại, tôi nhập học năm 2026."], "current", False),
    ("Còn khóa 2023 thì sao?", ["Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?"], None, False),
    ("Điều kiện tốt nghiệp là gì?", ["Tôi nhập học năm 2023."], None, False),
    ("So sánh điều kiện tốt nghiệp của khóa 2019 và 2024.", [], None, False),
    ("Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?", [], None, False),
    ("Quyết định số 9999 quy định điều kiện tốt nghiệp nào?", [], None, False),
    ("Điều kiện công nhận tốt nghiệp của sinh viên khóa 2023 là gì?", [], None, True),
    ("Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?", [], None, True),
    ("Quyết định 3596 quy định điều kiện tốt nghiệp của khóa 2024 thế nào?", [], None, True),
    ("Điều kiện tốt nghiệp của sinh viên khóa 2026 là gì?", [], "current", True),
    ("Điều khoản chuyển tiếp về điều kiện tốt nghiệp khóa 2026 quy định những gì?", [], "current", True),
])
def test_campus_catalog_does_not_use_the_wrong_cohort_in_existing_chat(monkeypatch, question, history, expected, selected):
    """Apply current cohort selection after history and upstream access filtering."""
    from docsgpt.api.answer.services import stream_processor
    from docsgpt.storage.db.repositories import vinhgpt_library

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(stream_processor, "db_readonly", nullcontext)
    facts = {"current": {"number": "3596/QĐ-ĐHV"}}
    if expected or history or "2019" in question:
        facts["older"] = {"number": "3299/QĐ-ĐHV"}
    monkeypatch.setattr(vinhgpt_library, "catalog_facts", lambda _conn, _ids: facts)
    sources = ["current"] if selected else list(facts)
    attrs = {"isNoneDoc": False, **({"active_docs": sources} if selected else {})}
    processor = stream_processor.StreamProcessor(attrs, {"sub": "fixture"})
    processor._vinhgpt_reader_id = "fixture"
    processor._uses_campus_catalog = True
    processor._university_mode = "qwen"
    processor.history = [{"prompt": prompt, "response": "Tôi nhập học năm 2025."} for prompt in
                         (history or ["Một câu phổ thông."])]
    processor._campus_saved_turns = processor.history
    processor.source = {"active_docs": sources}
    processor.all_sources = [{"id": key} for key in sources]
    processor.initialize = Mock()
    processor._configure_university_turn = Mock()
    processor._apply_vinhgpt_acl = Mock()
    processor._exposure_partition = Mock(return_value=([], []))
    processor.pre_fetch_docs = Mock(return_value=(None, None))
    processor.pre_fetch_tools = Mock()
    processor.create_agent = Mock(return_value=SimpleNamespace())
    if expected:
        processor.build_agent(question)
        assert processor.all_sources == [{"id": expected}]
        processor.pre_fetch_docs.assert_called_once()
    else:
        with pytest.raises(stream_processor.ChatWorkspaceError) as error:
            processor.build_agent(question)
        assert error.value.code == "regulation_unavailable"
        processor.pre_fetch_docs.assert_not_called()


def test_personal_document_chat_prefetches_a_selected_agentic_source(monkeypatch):
    from docsgpt.api.answer.services.stream_processor import StreamProcessor
    from docsgpt.storage.db.source_config import RetrievalConfig

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    processor = StreamProcessor({"active_docs": ["source"]}, {"sub": "fixture"})
    processor._vinhgpt_reader_id = "fixture"
    processor.source = {"active_docs": ["source"]}
    processor.all_sources = [{"id": "source", "retrieval": RetrievalConfig(exposure="agentic_tool")}]
    processor._university_mode = "qwen"
    processor.initialize = Mock()
    processor._apply_vinhgpt_acl = Mock()
    processor._configure_university_turn = Mock()
    processor.pre_fetch_docs = Mock(return_value=("evidence", [{"text": "evidence"}]))
    processor.pre_fetch_tools = Mock()
    processor.create_agent = Mock(return_value=SimpleNamespace())

    question = "Quy chế kèm theo áp dụng cho những ai?"
    processor.build_agent(question)

    processor._apply_vinhgpt_acl.assert_called_once_with("fixture")
    processor.pre_fetch_docs.assert_called_once_with(question, exposure=None)
    processor.pre_fetch_tools.assert_not_called()
    assert processor.create_agent.call_args.kwargs["agentic_sources"] is None


def test_cohort_exception_prefetches_current_transition_and_keeps_question(monkeypatch):
    from docsgpt.api.answer.services import stream_processor
    from docsgpt.storage.db.repositories import vinhgpt_library

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(stream_processor, "db_readonly", nullcontext)
    facts = {"current": {"number": "3596/QĐ-ĐHV"}, "older": {"number": "3299/QĐ-ĐHV"}}
    monkeypatch.setattr(vinhgpt_library, "catalog_facts", lambda _conn, _ids: facts)
    processor = stream_processor.StreamProcessor({"isNoneDoc": False}, {"sub": "fixture"})
    processor._vinhgpt_reader_id = "fixture"
    processor._uses_campus_catalog = True
    processor._university_mode = "qwen"
    processor.source = {"active_docs": list(facts)}
    processor.all_sources = [{"id": key} for key in facts]
    processor._campus_saved_turns = [{"prompt": "Tôi nhập học năm 2025."}]
    processor.initialize = Mock()
    processor._configure_university_turn = Mock()
    processor._apply_vinhgpt_acl = Mock()
    processor.create_agent = Mock(return_value=SimpleNamespace())

    def prefetch(lookup, *, exposure):
        assert processor.all_sources == [{"id": "current"}]
        assert lookup == "Điểm b khoản 2 Điều 26"
        assert processor._allow_legal_brief
        processor._legal_brief = (lookup, "Căn cứ chuyển tiếp.")
        return "evidence", [{"text": "evidence"}]

    processor.pre_fetch_docs = prefetch
    question = "Tôi có bắt buộc đạt điểm năng lực khi tốt nghiệp theo quy chế không?"
    processor.build_agent(question)
    assert processor._legal_brief == (question, "Căn cứ chuyển tiếp.")


def test_revocation_during_selected_source_resolution_stops_generation(monkeypatch):
    from docsgpt.api.answer.services.stream_processor import ChatWorkspaceError, StreamProcessor

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    processor = StreamProcessor({"active_docs": ["source"]}, {"sub": "fixture"})
    processor._vinhgpt_reader_id = "fixture"
    processor.source = {"active_docs": ["source"]}
    processor.all_sources = [{"id": "source"}]
    processor.initialize = Mock()
    processor._configure_university_turn = Mock()
    processor.pre_fetch_docs = Mock()
    processor.create_agent = Mock()

    def revoke(reader_id):
        assert reader_id == "fixture"
        processor.source = {}
        processor.all_sources = []

    processor._apply_vinhgpt_acl = revoke
    with pytest.raises(ChatWorkspaceError) as error:
        processor.build_agent("Quy chế kèm theo áp dụng cho những ai?")
    assert error.value.status == 403
    processor.pre_fetch_docs.assert_not_called()
    processor.create_agent.assert_not_called()


def test_summary_needs_synthesis_and_uncited_refusal_omits_source_cards():
    assert synthesis_question("Tổng hợp nội dung các điều khoản chuyển tiếp.")
    assert not synthesis_question("Điều kiện nào áp dụng cho khóa tuyển sinh 2025?")
    assert refusal_without_citations("Tôi chưa tìm thấy thông tin trong tài liệu đã tra cứu.")
    assert not refusal_without_citations("Tôi chưa tìm thấy ngày ký. Điều 2 quy định hiệu lực [1].")


@pytest.mark.parametrize(("question", "subject"), [
    ("Quy chế có nói giá trông xe máy buổi tối là bao nhiêu không?", "gia trong xe may buoi toi la bao nhieu"),
    ("Văn bản này có nói đến phí chuyển ngành không?", "phi chuyen nganh"),
    ("Tài liệu có ghi rõ thời hạn học chương trình thứ hai không?", "thoi han hoc chuong trinh thu hai"),
    ("Quy chế này có bảng giá photocopy tài liệu theo số trang không?", "bang gia photocopy tai lieu theo so trang"),
    ("Quy chế quy định cách đăng ký biển xe đạp điện vào ngày nào không?", "cach dang ky bien xe dap dien vao ngay nao"),
    ("Hãy cho biết tài liệu có đáng tin không?", None),
])
def test_scope_question_accepts_natural_vietnamese_verbs(question: str, subject: str | None) -> None:
    """Route explicit questions about coverage through the evidence lookup."""
    assert legal_mention_subject(question) == subject


@pytest.mark.parametrize(("question", "threshold", "warned"), [
    ("hoc ky dau diem 0.80 thi xet canh bao nhu nao?", "0,80", False),
    ("Học kỳ đầu có GPA 0,79 thì có bị cảnh báo học tập không?", "0,80", True),
    ("Học kỳ thứ hai đạt điểm 0,99 thì có bị cảnh báo không?", "1,00", True),
    ("Học kỳ sau điểm 1,00 thì có bị cảnh báo không?", "1,00", False),
])
def test_natural_gpa_warning_questions_apply_the_cited_threshold(
    question: str, threshold: str, warned: bool,
) -> None:
    """Apply the strict boundary for the named semester without inferring other criteria."""
    point = ("b) Điểm trung bình học kỳ dưới 0,80 đối với học kỳ đầu của khóa học, "
             "dưới 1,00 đối với các học kỳ tiếp theo.")
    row = {"page_content": point, "metadata": {"source": "regulation.pdf", "vn_article": "12", "vn_clause": "5",
           "vn_point": "b", "vn_chunking_strategy": "vietnamese_legal_chunk"}}
    assert provision_indices(question, [row]) == [0]
    doc = {"text": point, "source_id": "published", "legal_excerpt": {
        "article": "12", "clause": "5", "point": "b", "position": 0, "total": 1,
    }}
    answer = provision_answer(question, [doc], {})
    assert answer is not None
    assert f"ngưỡng dưới {threshold} [1]" in answer
    assert ("chưa thuộc diện" not in answer) == warned


def test_grade_improvement_uses_the_clause_on_the_highest_attempt() -> None:
    """Keep the grade recognition rule with its sibling points in the same clause."""
    metadata = {"source": "regulation.pdf", "vn_chunking_strategy": "vietnamese_legal_chunk"}
    rows = [
        {"page_content": text, "metadata": {**metadata, "vn_article": article, "vn_clause": clause, "vn_point": point}}
        for text, article, clause, point in [
            ("Điều 7. Kế hoạch học tập", "7", None, None),
            ("a) Có thể đăng ký lớp học lại trong kỳ.", "7", "1", "a"),
            ("Điều 10. Đánh giá học phần", "10", None, None),
            ("5. Học lại, học cải thiện điểm", "10", "5", None),
            ("a) Sinh viên phải học lại các học phần bị điểm F;", "10", "5", "a"),
            ("b) Điểm cao nhất trong các lần học là điểm chính thức của học phần;", "10", "5", "b"),
            ("c) Phải nộp học phí học phần đó theo quy định.", "10", "5", "c"),
        ]
    ]
    question = "Quy chế quy định sinh viên được học lại để cải thiện điểm như thế nào?"
    assert provision_indices(question, rows) == [3, 4, 5, 6]


@pytest.mark.parametrize("sentence", [
    "Dựa trên các tài liệu đã cung cấp, không có nội dung nào quy định về giá thuê xe máy theo giờ tại thành phố Vinh.",
    "Dựa trên các tài liệu được cung cấp, không có thông tin nào xác nhận đội nào đã vô địch năm 2031 [1][2].",
])
def test_corpus_level_refusal_drops_off_topic_sources(sentence):
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    events = iter([{"answer": sentence}, {"answer": " Thông tin khác không thuộc câu hỏi [3]."}])
    assert list(stop_after_refusal(events)) == [{"answer": INSUFFICIENT_EVIDENCE}]


def test_refusal_does_not_stream_an_unsupported_followup():
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    events = iter([
        {"answer": "VinhUniGPT không thể trả lời câu hỏi này"},
        {"answer": " vì tài liệu chưa quy định. Tuy nhiên, theo một văn bản khác"},
        {"answer": " là 40% [1]."},
    ])
    assert list(stop_after_refusal(events)) == [{"answer": INSUFFICIENT_EVIDENCE}]

    partial = [
        {"answer": "Tôi chưa tìm thấy ngày ký. "},
        {"answer": "Tài liệu nêu Điều 2 về hiệu lực [1]."},
    ]
    assert list(stop_after_refusal(iter(partial))) == partial


def test_refusal_prefaced_with_document_description_hides_unrelated_passages():
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    response = (
        'Dựa trên tài liệu được cung cấp, nội dung về "Quy chế đào tạo" '
        'không chứa thông tin liên quan đến quy định về mật độ xây dựng của sân bay.'
    )
    assert list(stop_after_refusal(iter([{"answer": response}]))) == [{"answer": INSUFFICIENT_EVIDENCE}]
    assert refusal_without_citations(response)
    supported = "Tài liệu không chứa thông tin về ngày ký. Điều 2 quy định hiệu lực [1]."
    assert not refusal_without_citations(supported)
    assert list(stop_after_refusal(iter([{"answer": supported}]))) == [{"answer": supported}]


@pytest.mark.parametrize("refusal", [
    "Dựa trên tài liệu đã cung cấp, không có thông tin nào về giờ xe buýt.",
    "Dựa trên các tài liệu được cung cấp, không có thông tin nào xác nhận lịch bay.",
    "Dựa trên tài liệu được cung cấp, không có nội dung cụ thể về phí đỗ xe.",
    "Dựa trên tài liệu được cung cấp, giờ mở cửa không được nêu rõ trong nội dung văn bản.",
    "Dựa trên văn bản về quản lý phòng học được cung cấp, giờ mở cửa không được nêu rõ trong nội dung hiện có.",
    "Dựa trên văn bản đã cung cấp, không có thông tin nào về giờ đóng cửa sân thể thao.",
    "Dựa trên tài liệu được cung cấp, biểu giá điện không có trong nội dung các văn bản được trích dẫn.",
    "Dựa trên các tài liệu đã được tra cứu, thông tin về sân thể thao A2.103 **không có trong nội dung** của Quy chế.",
    "Dựa trên các văn bản đã được tra cứu, không có quy định nào trong quy chế đề cập đến chi phí gửi xe.",
    "Không, quy chế của trường hiện tại không có quy định cụ thể về giờ chạy xe.",
])
def test_document_scoped_refusal_ends_before_unrelated_citations(refusal):
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    assert refusal_without_citations(refusal)
    output = stop_after_refusal(iter([{"answer": refusal}, {"answer": "Nội dung ngoài câu hỏi [1]."}]))
    assert list(output) == [{"answer": INSUFFICIENT_EVIDENCE}]


def test_refusal_in_first_paragraph_ends_before_extraneous_citations():
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    frames = [
        {"answer": "Thông tin về phòng A2."},
        {"answer": "103 không có trong nội dung các văn bản được trích dẫn\n\n"},
        {"answer": "Thông tin phụ [1]."},
    ]
    assert list(stop_after_refusal(iter(frames))) == [{"answer": INSUFFICIENT_EVIDENCE}]


def test_corpus_wide_refusal_discards_citations_on_the_refusal_itself():
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    refusal = (
        "Dựa trên các tài liệu đã được tra cứu, không có thông tin về đội tuyển vô địch "
        "trong kho dữ liệu hiện tại [1][2][3]."
    )
    frames = [{"answer": refusal}, {"answer": "\n\nNên cung cấp thêm một nguồn."}]
    assert list(stop_after_refusal(iter(frames))) == [{"answer": INSUFFICIENT_EVIDENCE}]
    assert refusal_without_citations(refusal)

    supported = "Quy chế không nêu ngày ký trong Điều 1 [1]. Điều 2 ấn định thời điểm hiệu lực [2]."
    assert list(stop_after_refusal(iter([{"answer": supported}]))) == [{"answer": supported}]
    assert not refusal_without_citations(supported)


@pytest.mark.parametrize("suffix", [".", " [1][2]."])
def test_explicit_absence_across_provided_documents_stops_before_unrelated_answer(suffix):
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    refusal = "Thông tin về số điện thoại cá nhân của sinh viên không được ghi nhận trong các tài liệu đã cung cấp"
    frames = [{"answer": refusal + suffix}, {"answer": " Các văn bản khác có quy định khác [3]."}]
    assert list(stop_after_refusal(iter(frames))) == [{"answer": INSUFFICIENT_EVIDENCE}]

    partial = "Thông tin về ngày ký không được ghi nhận trong Điều 1 [1]. Điều 2 nêu ngày có hiệu lực [2]."
    assert list(stop_after_refusal(iter([{"answer": partial}]))) == [{"answer": partial}]


def test_scope_in_the_preface_also_discards_citations_from_a_refusal():
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    refusal = "Dựa trên các tài liệu được cung cấp, không có thông tin nào về lịch bay [1][2]."
    assert list(stop_after_refusal(iter([{"answer": refusal}]))) == [{"answer": INSUFFICIENT_EVIDENCE}]
    qualified = "Dựa trên Điều 2, không có thông tin về ngày ký [1]. Điều 3 nêu ngày có hiệu lực [2]."
    assert list(stop_after_refusal(iter([{"answer": qualified}]))) == [{"answer": qualified}]


def test_corpus_refusal_discards_citations_from_an_unrelated_confirmation():
    from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, stop_after_refusal

    refusal = "Dựa trên các tài liệu được cung cấp, không có thông tin nào xác nhận về lịch bay [1][2]."
    answer = refusal + " Các văn bản chỉ quy định về thời gian đào tạo [3]."
    assert list(stop_after_refusal(iter([{"answer": answer}]))) == [{"answer": INSUFFICIENT_EVIDENCE}]


def test_withheld_followup_stops_before_retrieval_or_generation(monkeypatch):
    from unittest.mock import Mock
    from docsgpt.api.answer.services.stream_processor import ChatWorkspaceError, StreamProcessor

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    processor = StreamProcessor({}, {"sub": "fixture"})
    processor._campus_history_withheld = True
    monkeypatch.setattr(processor, "initialize", Mock())
    prefetch = Mock()
    create = Mock()
    monkeypatch.setattr(processor, "pre_fetch_docs", prefetch)
    monkeypatch.setattr(processor, "create_agent", create)
    with pytest.raises(ChatWorkspaceError) as refused:
        processor.build_agent("Quyết định này có hiệu lực từ ngày nào?")
    assert refused.value.status == 403
    prefetch.assert_not_called()
    create.assert_not_called()


def test_campus_presets_do_not_advertise_disabled_tools(monkeypatch):
    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    for preset in ("default", "strict", "agentic_default"):
        prompt = compose_preset(preset)
        assert "issued_on" in prompt and "VinhUniGPT" in prompt
        assert "tools.memory" not in prompt and "general knowledge" not in prompt


def legal_row(text, article=None, clause=None, point=None):
    return {"page_content": text, "metadata": {
        "source": "fixture.pdf", "vn_chunking_strategy": "vietnamese_legal_chunk",
        "vn_article": article, "vn_clause": clause, "vn_point": point,
    }}


@pytest.mark.parametrize("question", [
    "Đào tạo đại học tại Vinh vận hành theo niên chế hay theo tín chỉ?",
    "Trường đào tạo theo hệ thống niên chế hay tín chỉ?",
    "Dao tao theo he thong tin chi hay nien che?",
    "Vinh áp dụng niên chế hay tín chỉ để tổ chức đào tạo đại học?",
])
def test_training_system_question_uses_governing_clause(question):
    rows = [
        legal_row("Điều 3. Chương trình đào tạo và thời gian học tập", "3"),
        legal_row("1. Nhà trường thực hiện đào tạo trình độ đại học theo hệ thống tín chỉ.", "3", "1"),
        legal_row("2. Các loại chương trình đào tạo.", "3", "2"),
        legal_row("Điều 13. Công nhận kết quả học tập và chuyển đổi tín chỉ", "13"),
        legal_row("1. Chứng chỉ ghi số tín chỉ đã tích lũy.", "13", "1"),
    ]
    assert provision_indices(question, rows) == [0, 1]


@pytest.mark.parametrize(("article", "question"), [
    ("22", "Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?"),
    ("14", "dieu kien tot nghiep cho khoa tuyen sinh nam 2026 la gi?"),
])
def test_cohort_graduation_conditions_keep_the_whole_recognition_clause(article, question):
    rows = [
        legal_row("Điều 11. Thực tập và đồ án tốt nghiệp", "11"),
        legal_row("1. Các điều kiện thực tập tốt nghiệp theo kế hoạch.", "11", "1"),
        legal_row(f"Điều {article}. Công nhận tốt nghiệp và cấp bằng tốt nghiệp", article),
        legal_row("1. Sinh viên được xét và công nhận tốt nghiệp khi có đủ các điều kiện sau:", article, "1"),
        legal_row("a) Tích lũy đủ số tín chỉ của chương trình.", article, "1", "a"),
        legal_row("b) Hoàn thành nghĩa vụ tài chính.", article, "1", "b"),
        legal_row("2. Hạng tốt nghiệp được xác định theo điểm trung bình.", article, "2"),
    ]
    assert provision_indices(question, rows) == [3, 4, 5]


@pytest.mark.parametrize("question", [
    "Chuan dau ra ngoai ngu xet tot nghiep duoc quy dinh tai dau?",
    "Khi xét tốt nghiệp, tìm chuẩn đầu ra ngoại ngữ ở điều nào?",
])
def test_location_of_graduation_language_standard_does_not_expand_to_all_criteria(question):
    rows = [
        legal_row("Điều 14. Công nhận tốt nghiệp và cấp bằng tốt nghiệp", "14"),
        legal_row("1. Sinh viên được xét và công nhận tốt nghiệp khi có đủ các điều kiện sau:", "14", "1"),
        legal_row("a) Tích lũy đủ số tín chỉ của chương trình.", "14", "1", "a"),
        legal_row("c) Đạt chuẩn đầu ra ngoại ngữ theo quy định tại Điều 15 của Quy chế này.", "14", "1", "c"),
        legal_row("Điều 15. Chuẩn đầu ra ngoại ngữ", "15"),
        legal_row("1. Các yêu cầu đáp ứng chuẩn đầu ra ngoại ngữ.", "15", "1"),
    ]
    indices = provision_indices(question, rows)
    assert indices and indices[0] == 4


@pytest.mark.parametrize(("question", "article", "heading", "text"), [
    ("Cho biết các bộ phận cấu thành một học phần theo đúng khái niệm trong văn bản.", "3",
     "Chương trình đào tạo và thời gian học tập",
     "7. Học phần là đơn vị học tập cấu thành nên chương trình đào tạo, được thiết kế có mục tiêu và chuẩn đầu ra."),
    ("Sau khi tuyển sinh mới công khai học phí và kế hoạch toàn khóa có đúng không?", "3",
     "Chương trình đào tạo và thời gian học tập",
     "5. Chương trình, học phí và các thông tin liên quan được công khai trước tuyển sinh và cập nhật khi thay đổi."),
    ("Một kỳ chính của đào tạo chính quy có bao nhiêu tuần thực học và thi?", "6", "Kế hoạch dạy học",
     "b) Mỗi học kỳ chính có 15 tuần thực học và 03 tuần thi."),
])
def test_direct_campus_question_keeps_the_provision_that_states_the_rule(question, article, heading, text):
    rows = [
        legal_row(f"Điều {article}. {heading}", article),
        legal_row(text, article, "1"),
        legal_row("Điều 25. Chế độ báo cáo, lưu trữ, công khai thông tin", "25"),
        legal_row("1. Công khai thông tin hành chính hằng năm.", "25", "1"),
    ]
    assert provision_indices(question, rows) == [0, 1]


@pytest.mark.parametrize(("question", "match"), [
    ("Khi chuyển chương trình đào tạo nội bộ, học phần trước đó có được miễn trừ không?", 4),
    ("Việc miễn trừ học phần sau khi chuyển chương trình được quy định ra sao?", 4),
    ("Khi chuyển hình thức đào tạo, đơn vị nào cung cấp kết quả học tập và đơn vị nào lập hồ sơ?", 5),
    ("Chuyen hinh thuc dao tao thi ai lap ho so tiep nhan ket qua hoc tap?", 5),
])
def test_transfer_questions_use_the_transfer_provision(question, match):
    rows = [
        legal_row("Điều 13. Công nhận kết quả học tập và chuyển đổi tín chỉ", "13"),
        legal_row("6. Đơn vị quản lý đào tạo tổ chức đối sánh công nhận kết quả học tập.", "13", "6"),
        legal_row("Điều 19. Chuyển chương trình đào tạo, chuyển hình thức đào tạo", "19"),
        legal_row("1. Sinh viên được xem xét chuyển sang học một chương trình khác.", "19", "1"),
        legal_row("2. Sinh viên thực hiện CTĐT mới theo kế hoạch chung, được miễn trừ các học phần tương ứng "
                  "với những khối lượng học tập đã tích lũy theo quy định tại Điều 13.", "19", "2"),
        legal_row("4. Đơn vị quản lý đào tạo cung cấp kết quả học tập của sinh viên cho đơn vị đào tạo tiếp nhận; "
                  "đơn vị đảo tạo tiếp nhận lập hồ sơ chuyên CTĐT hoặc chuyển hình thức dao tạo.", "19", "4"),
    ]
    assert provision_indices(question, rows) == [2, match]


@pytest.mark.parametrize(("question", "expected"), [
    ("Sổ gốc cấp bằng và quyết định công nhận tốt nghiệp được lưu trữ trong bao lâu?", [4, 5]),
    ("Thời hạn bảo quản sổ gốc cấp bằng là bao lâu?", [4, 5]),
    ("Nếu sử dụng hồ sơ tốt nghiệp giả thì sinh viên và bằng tốt nghiệp bị xử lý thế nào?", [2, 3]),
    ("Dùng chứng chỉ giả để đáp ứng điều kiện tốt nghiệp có hậu quả gì?", [2, 3]),
])
def test_campus_governing_provisions_for_records_and_discipline(question, expected):
    rows = [
        legal_row("Điều 14. Công nhận tốt nghiệp và cấp bằng tốt nghiệp", "14"),
        legal_row("1. Hiệu trưởng ký quyết định công nhận tốt nghiệp chính thức.", "14", "1"),
        legal_row("Điều 23. Xử lý vi phạm đối với sinh viên", "23"),
        legal_row("3. Sinh viên sử dụng hồ sơ, văn bằng, chứng chỉ giả làm điều kiện trúng tuyển hoặc điều kiện tốt "
                  "nghiệp sẽ bị buộc thôi học; văn bằng tốt nghiệp nếu đã được cấp sẽ bị thu hồi, hủy bỏ.", "23", "3"),
        legal_row("Điều 25. Chế độ báo cáo, lưu trữ, công khai thông tin", "25"),
        legal_row("2. Bảo quản vĩnh viễn quyết định trúng tuyển, sổ bảng điểm gốc, quyết định công nhận tốt nghiệp "
                  "và sổ gốc cấp bằng; lưu trữ các tài liệu đào tạo khác theo thời hạn quy định.", "25", "2"),
    ]
    assert provision_indices(question, rows) == expected


@pytest.mark.parametrize(("question", "expected"), [
    ("Liên thông có công nhận kết quả học tập của cơ sở trong nước hay cả cơ sở quốc tế?", [0, 3]),
    ("Công nhận kết quả giữa cơ sở quốc tế và trong nước được nêu như thế nào?", [0, 3]),
    ("Quy chế nhắc trách nhiệm giải trình với các bên liên quan của hoạt động đào tạo ở đâu?", [0, 1]),
    ("Theo nguyên tắc học tập linh hoạt, sinh viên có đương nhiên được chuyển đổi kết quả đã học không?", [0, 2]),
    ("Giờ học chính quy thông thường trong ngày được giới hạn thế nào?", [4, 5]),
    ("Hoạt động đặc thù của lớp chính quy có thể dùng khung giờ linh hoạt nếu ai phê duyệt?", [4, 5]),
])
def test_direct_policy_search_follows_the_statement_not_related_subjects(question, expected):
    rows = [
        legal_row("Điều 2. Nguyên tắc tổ chức và quản lý đào tạo", "2"),
        legal_row("1. Hoạt động đào tạo được tổ chức theo chuẩn đầu ra và trách nhiệm giải trình "
                  "với các bên liên quan.", "2", "1"),
        legal_row("4. Tạo điều kiện để sinh viên học tập suốt đời, học tập linh hoạt; "
                  "công nhận và chuyển đổi kết quả học tập đã tích lũy theo quy định.", "2", "4"),
        legal_row("5. Thúc đẩy sự liên thông giữa các trình độ và công nhận kết quả học tập giữa "
                  "Trường Đại học Vinh với các cơ sở giáo dục trong nước và quốc tế.", "2", "5"),
        legal_row("Điều 4. Hình thức và phương thức tổ chức đào tạo", "4"),
        legal_row("c) Thời gian tổ chức hoạt động dạy học theo khung giờ ban ngày "
                  "(bắt đầu từ 6 giờ sáng và kết thúc trước 20 gid); thời gian tổ chức các hoạt động đặc thù "
                  "của CTĐT được thực hiện linh hoạt theo kế hoạch do Hiệu trưởng phê duyệt.", "4", "1", "c"),
        legal_row("Điều 13. Công nhận kết quả học tập và chuyển đổi tín chỉ", "13"),
        legal_row("4. Tổ chức đối sánh chuẩn đầu ra khi xem xét công nhận kết quả.", "13", "4"),
    ]
    assert provision_indices(question, rows) == expected


@pytest.mark.parametrize(("question", "expected"), [
    ("Với khóa 2026 trước ngày hiệu lực, những nội dung nào của quy chế mới vẫn áp dụng?", [0, 3]),
    ("Quy chế mới áp dụng các nội dung nào cho khóa tuyển sinh năm 2026 trước thời điểm có hiệu lực?", [0, 3]),
    ("Điểm năng lực có nằm trong ngoại lệ của điều khoản chuyển tiếp khóa 2024 và 2025 không?", [0, 2]),
])
def test_transition_question_uses_the_named_cohort_provision(question, expected):
    rows = [
        legal_row("Điều 26. Điều khoản thi hành", "26"),
        legal_row("2. Đối với khóa tuyển sinh trước ngày quy chế này có hiệu lực:", "26", "2"),
        legal_row("b) Khóa tuyển sinh năm 2024 và năm 2025 tiếp tục thực hiện Quy chế đào tạo tại quyết định 3299, "
                  "trừ quy định về điểm năng lực.", "26", "2", "b"),
        legal_row("c) Khóa tuyển sinh năm 2026 trước thời điểm Quy chế này có hiệu lực, được áp dụng các quy định "
                  "về điều kiện tốt nghiệp, chứng chỉ giáo dục đại học và học trước trình độ thạc sĩ.", "26", "2", "c"),
    ]
    assert legal_date_question(question) is None
    assert provision_indices(question, rows) == expected
    if expected == [0, 2]:
        selected = [rows[index] for index in expected]
        excerpts = [{"source_id": "rules", "text": row["page_content"], "legal_excerpt": {
            "article": row["metadata"]["vn_article"], "clause": row["metadata"]["vn_clause"],
            "point": row["metadata"]["vn_point"], "position": index, "total": len(selected),
        }} for index, row in enumerate(selected)]
        assert "trừ quy định về điểm năng lực" in provision_answer(question, excerpts, {})
        assert provision_answer("Điều khoản chuyển tiếp còn ngoại lệ nào khác?", excerpts, {}) is None


def test_eligibility_scenarios_keep_governing_conditions_separate():
    rows = [
        legal_row("Điều 16. Học cùng lúc hai chương trình", "16"),
        legal_row("3. Sinh viên được đăng ký xét tuyển học CTĐT thứ hai sớm nhất khi đã tích lũy tối thiểu "
                  "25% khối lượng học tập, được xếp trình độ năm thứ hai. Tại thời điểm đăng ký, sinh viên "
                  "phải đáp ứng một trong hai điều kiện sau:", "16", "3"),
        legal_row("a) Học lực đạt từ 2,5 và đáp ứng ngưỡng bảo đảm chất lượng.", "16", "3", "a"),
        legal_row("b) Học lực đạt từ 2,0 và đáp ứng điều kiện trúng tuyển.", "16", "3", "b"),
        legal_row("7. Thời gian tối đa được tính theo chương trình thứ nhất.", "16", "7"),
        legal_row("Điều 17. Học trước chương trình đào tạo trình độ thạc sĩ", "17"),
        legal_row("1. Sinh viên được đăng ký học tối đa 40% khối lượng CTĐT thạc sĩ nếu đã tích lũy đủ "
                  "tối thiểu 75% khối lượng CTĐT đại học ban đầu và đạt học lực Khá trở lên.", "17", "1"),
    ]
    assert provision_indices("Tích lũy 25% nhưng còn xếp năm nhất có được đăng ký chương trình thứ hai?", rows) == [0, 1, 2, 3]
    assert provision_indices("Học lực Giỏi và đã tích lũy 70%, có được đăng ký học trước cao học?", rows) == [5, 6]


def test_find_publication_obligations_for_the_named_group():
    rows = [
        legal_row("Điều 4. Tổ chức khóa học", "4"),
        legal_row("1. Công khai thông tin khóa học", "4", "1"),
        legal_row("a) Công khai thông tin đối với sinh viên mới nhập học: học phí.", "4", "1", "a"),
        legal_row("b) Công khai thông tin đối với sinh viên học lại: lịch học.", "4", "1", "b"),
        legal_row("Điều 5. Công khai thông tin", "5"),
        legal_row("1. Công khai lịch làm việc của các đơn vị.", "5", "1"),
    ]
    question = "Đối với sinh viên mới nhập học, nhà trường phải công khai những thông tin nào?"
    assert provision_indices(question, rows) == [0, 1, 2]


def test_question_about_combined_delivery_uses_the_relevant_provision():
    rows = [
        legal_row("Điều 4. Tổ chức khóa học", "4"),
        legal_row("1. Phương thức tổ chức", "4", "1"),
        legal_row("a) Đào tạo chính quy theo phương thức trực tiếp hoặc kết hợp giữa trực tiếp và từ xa.", "4", "1", "a"),
        legal_row("b) Đào tạo thường xuyên có thể kết hợp giữa trực tiếp và từ xa.", "4", "1", "b"),
        legal_row("Điều 5. Yêu cầu chung", "5"),
        legal_row("1. Thông báo lịch kiểm tra.", "5", "1"),
    ]
    question = "Sinh viên hệ chính quy được học trực tiếp hay có thể kết hợp học từ xa?"
    assert not synthesis_question(question)
    assert synthesis_question("Kết hợp quy định về đào tạo và thời gian làm việc.")
    assert provision_indices(question, rows) == []
    rows[3]["page_content"] = "b) Đào tạo thường xuyên từ xa hoặc kết hợp giữa trực tiếp và từ xa."
    assert provision_indices(question, rows) == [0, 1, 2, 3]


def test_shared_requirements_are_not_reinterpreted_as_a_choice_question():
    rows = [
        legal_row("Điều 19. Chuyển chương trình, chuyển hình thức đào tạo", "19"),
        legal_row("1. Sinh viên phải đáp ứng yêu cầu của chương trình.", "19", "1"),
        legal_row("Điều 20. Chuyển cơ sở đào tạo", "20"),
        legal_row("1. Chi tiết chuyển cơ sở.", "20", "1"),
        legal_row("a) Muốn chuyển chương trình và chuyển hình thức đào tạo cần xin ý kiến.", "20", "1", "a"),
    ]
    question = "Sinh viên muốn chuyển chương trình hoặc chuyển hình thức đào tạo cần đáp ứng gì?"
    assert provision_indices(question, rows) == [0, 1]


def test_find_the_named_clause_in_a_long_article():
    rows = [legal_row("Điều 9. Tổ chức dạy học", "9"),
            legal_row("1. Trách nhiệm của nhóm kỹ thuật", "9", "1")]
    rows.extend(legal_row(f"Chi tiết nhiệm vụ {point}", "9", "1", point) for point in "abcdefghij")
    rows.extend([
        legal_row("2. Trách nhiệm của đơn vị đào tạo", "9", "2"),
        legal_row("a) Phân công giảng viên.", "9", "2", "a"),
    ])
    assert provision_indices("Theo Điều 9, đơn vị đào tạo có trách nhiệm gì?", rows) == [0, 12, 13]


@pytest.mark.parametrize("restored", [False, True])
def test_citation_keeps_duration_exception_split_at_a_cross_reference(restored):
    rows = [legal_row("Điều 3. Chương trình và thời gian học tập", "3")]
    rows.extend(legal_row(f"{i}. Mô tả chương trình.", "3", str(i)) for i in range(1, 13))
    rows.extend([
        legal_row("b) Thời gian nghỉ được tính vào thời gian tối đa, trừ trường hợp tại khoản 1", "3", "12", "b"),
        legal_row("Điều 9 của Quy chế này không tính vào thời gian tối đa.", "9"),
        legal_row("Điều 4. Nội dung khác", "4"),
        legal_row("1. Chi tiết nội dung khác.", "4", "1"),
    ])
    if restored:
        rows[14]["metadata"].update(vn_article="3", vn_clause="12", vn_point="b")
    question = "Thời gian nghỉ học có tính vào thời gian tối đa không?"
    positions = provision_indices(question, rows)
    assert positions == [0, 13, 14]
    docs = [
        result(rows[index]["page_content"], order, len(positions),
               article=rows[index]["metadata"]["vn_article"], clause=rows[index]["metadata"]["vn_clause"])
        for order, index in enumerate(positions)
    ]
    answer = provision_answer(question, docs, {})
    assert answer is not None
    assert "trừ trường hợp tại khoản 1 [2] Điều 9 của Quy chế này không tính vào thời gian tối đa. [3]" in answer


def test_phrase_match_on_an_introduction_keeps_the_points_and_relevant_article(monkeypatch):
    from docsgpt.retriever import legal_context

    monkeypatch.setattr(legal_context, "_specific_lexical_passage", lambda words, rows: 1)
    rows = [
        legal_row("Điều 23. Xử lý vi phạm đối với sinh viên", "23"),
        legal_row("1. Gian lận trong kiểm tra, thi và đánh giá kết quả học tập xử lý như sau:", "23", "1"),
        legal_row("a) Khiển trách khi vi phạm một lần.", "23", "1", "a"),
        legal_row("b) Cảnh cáo khi tái phạm hoặc chép bài.", "23", "1", "b"),
        legal_row("2. Gian lận trong học tập xử lý theo quy chế công tác sinh viên.", "23", "2"),
    ]

    query = "Những vi phạm trong kiểm tra, thi và học tập có thể bị xử lý như thế nào?"
    assert provision_indices(query, rows) == [0, 1, 2, 3, 4]


def test_complete_original_clause_excludes_next_procedure_and_other_file():
    rows = [
        legal_row("Điều 8. Trao học bổng", "8"),
        legal_row("1. Việc trao học bổng cần có các điều kiện sau:", "8", "1"),
        legal_row("a) Điều kiện thứ nhất.", "8", "1", "a"),
        legal_row("b) Điều kiện thứ hai.", "8", "1", "b"),
        legal_row("2. Thủ tục trao học bổng.", "8", "2"),
    ]
    question = "Điều kiện trao học bổng là gì?"
    assert provision_indices(question, rows) == [1, 2, 3]
    assert provision_indices("Quy trình xét chuyển ngành?", rows) == []
    assert provision_indices("Đối chiếu điều kiện trao học bổng và điều kiện miễn học.", rows) == []
    rows[3]["metadata"]["source"] = "other.pdf"
    assert provision_indices(question, rows) == []


def test_effective_date_requires_an_explicit_provision_of_the_same_file():
    rows = [legal_row("CỘNG HÒA ... QUYẾT ĐỊNH"), legal_row("Điều 8. Quyết định này có hiệu lực sau ba tháng.")]
    assert provision_indices("Quyết định này có hiệu lực khi nào?", rows) == [1, 0]
    assert provision_indices("Quyết định này có hiệu lực khi nào?", rows[:1]) == []


def result(text, order, total, **metadata):
    return {"text": text, "source_id": "test", "legal_excerpt": {
        "article": None, "clause": None, "position": order, "total": total, **metadata,
    }}


def test_date_lookup_rejects_conflicts_offsets_and_wrong_document_numbers():
    cover = result("Vinh, ngày 09 tháng 02 năm 2023\nQUYẾT ĐỊNH", 1, 2)
    article = result("Điều 3. Quyết định này có hiệu lực kể từ ngày ký.", 0, 2)
    docs = [cover, article]  # reranker reordered them
    facts = {"test": {"number": "42/QĐ-AB", "issued_on": "2023-02-09"}}
    question = "Quyết định số 42 có hiệu lực khi nào?"
    assert provision_answer(question, docs, facts) == "Quyết định số 42/QĐ-AB có hiệu lực kể từ ngày ký [2], tức ngày 09/02/2023 [1]."
    assert provision_answer(question.replace("42", "41"), docs, facts) is None
    assert provision_answer(question, [cover], facts) is None
    assert provision_answer(question, [cover, {**article, "withheld": True}], facts) is None
    assert provision_answer(question, docs, {"test": {**facts["test"], "effective_on": "2023-05-10"}}) is None
    assert provision_answer(question, [cover, {**article, "text": "Có hiệu lực sau ba tháng kể từ ngày ký."}], facts) is None


def test_original_conditions_retain_correct_citations_after_rerank():
    first = result("1. Phải đáp ứng các điều kiện sau:", 0, 2, article="8", clause="1")
    second = result("a) Hoàn thành bài tập.", 1, 2, article="8", clause="1")
    answer = provision_answer("Điều kiện nhận học bổng?", [second, first], {})
    assert "Khoản 1 Điều 8" in answer
    assert "sau: [2]" in answer and "bài tập. [1]" in answer
    assert provision_answer("Điều kiện nhận học bổng?", [first], {}) is None
    assert provision_answer("Phân tích điều kiện nhận học bổng", [second, first], {}) is None


@pytest.mark.parametrize("reference", ["khoản 1 Điều 14", "Điều 14, Khoản 1"])
def test_focused_provision_excludes_wrong_clause_and_wrong_subject(reference):
    rows = [
        legal_row("Điều 14. Công nhận tốt nghiệp", "14"),
        legal_row("1. Sinh viên được công nhận tốt nghiệp khi:", "14", "1"),
        legal_row("a) Hoàn thành chương trình.", "14", "1", "a"),
        legal_row("đ) Có đơn đề nghị.", "14", "1", "đ"),
        legal_row("2. Nhà trường công bố kết quả.", "14", "2"),
        legal_row("Điều 15. Học bổng.", "15"),
        legal_row("1. Điều kiện nhận học bổng.", "15", "1"),
    ]
    question = f"Hỏi: Liệt kê các điều kiện công nhận tốt nghiệp tại {reference}, kèm trích dẫn."
    assert provision_indices(question, rows) == [1, 2, 3]
    assert provision_indices(question.replace("tốt nghiệp", "tuyển sinh"), rows) == []
    assert provision_indices(f"Điểm đ {reference} về tốt nghiệp quy định gì?", rows) == [3]
    texts = [result(rows[i]["page_content"], i - 1, 3, **{
        "article": "14", "clause": "1", "point": rows[i]["metadata"]["vn_point"],
    }) for i in (1, 2, 3)]
    assert "Có đơn đề nghị. [3]" in provision_answer(question, texts, {})
    assert provision_answer(question.replace("14", "15"), texts, {}) is None
    assert provision_answer(question, texts[:-1], {}) is None
def test_gemini_policy_refusal_omits_retrieved_but_unused_sources() -> None:
    from docsgpt.retriever.campus_query import refusal_without_citations

    assert refusal_without_citations(
        'Chưa có căn cứ để trả lời về quy chế của trường. '
        'Các đoạn trích được cung cấp không chứa thông tin về giờ xe buýt chạy đến ký túc xá.'
    )


@pytest.mark.parametrize(
    ("index", "positions", "eligible"),
    [
        (5, [2], True),
        (2, [], True),
        (None, [2, 5, 7], False),
        (7, [2, 5], False),
    ],
)
def test_campus_retry_prefix_excludes_the_turn_being_replaced(monkeypatch, index, positions, eligible):
    from docsgpt.agents import university_chat
    from docsgpt.api.answer.services.stream_processor import StreamProcessor
    from docsgpt.llm.university import UniversityLLMPolicy

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(settings, "ENABLE_CONVERSATION_COMPRESSION", True)
    monkeypatch.setattr(university_chat, "bind_stream_acl", Mock())
    processor = StreamProcessor(
        {"conversation_id": "session", "index": index}, {"sub": "student", "local_session_id": "session"},
    )
    processor._university_mode = "gemini"
    processor._university_policy = UniversityLLMPolicy()
    rows = [
        {"position": 2, "prompt": "Soạn email.", "response": "Nội dung đã gửi.", "status": "complete"},
        {"position": 5, "prompt": "Sửa email.", "response": "Nội dung dở dang.", "status": "failed"},
        {"position": 7, "prompt": "Câu hỏi sau.", "response": "Câu trả lời sau.", "status": "complete"},
    ]
    processor.conversation_service = SimpleNamespace(get_conversation=Mock(return_value={"queries": rows}))
    processor._retire_unanswered_pause = Mock()
    processor._ensure_turn_fits = Mock()
    processor._has_active_docs = Mock(return_value=False)
    processor._handle_compression = Mock()

    processor._load_conversation_history()
    agent = SimpleNamespace(campus_lookup=True, guardrails=None)
    processor._attach_university_turn(agent)

    assert [row["position"] for row in processor._campus_saved_turns] == positions
    assert agent.university_turn.cloud_eligible is eligible
    if index is not None:
        assert [row["prompt"] for row in processor.history] == [r["prompt"] for r in rows if r["position"] < index]
        processor._handle_compression.assert_not_called()
    assert len(rows) == 3


@pytest.mark.parametrize(
    ("question", "indices"),
    [
        ("Trong quy chế, học phần bị điểm F có thể giữ nguyên không?", [0, 2]),
        ("Tôi bị điểm F một học phần, có cần học lại theo quy chế không?", [0, 2]),
        ("Bị cấm thi cuối kỳ có phải nhận điểm F không?", [11, 12]),
        ("Đúng hai lượt cảnh báo liên tiếp đã vượt ngưỡng buộc thôi học chưa?", [4, 7]),
        ("Quy chế dẫn chiếu đến đâu khi buộc thôi học do vượt thời gian?", [4, 8]),
    ],
)
def test_campus_questions_follow_the_retake_and_dismissal_provisions(question, indices):
    rows = [
        legal_row("Điều 18. Học lại và học cải thiện kết quả đánh giá học phần", "18"),
        legal_row("1. Học lại", "18", "1"),
        legal_row("a) Sinh vién phai hoc lai hoc phan néu hoc phan do bi diém F;", "18", "1", "a"),
        legal_row("3. Sinh viên đăng ký học lại các học phần bị điểm F vào các kỳ tiếp theo.", "18", "3"),
        legal_row("Điều 20. Tính điểm và xử lý kết quả học tập", "20"),
        legal_row("đ) Hiệu trưởng quy định số lần cảnh báo kết quả học tập không vượt quá hai lần liên tiếp.",
                  "20", "3", "đ"),
        legal_row("4. Sau mỗi năm học, sinh viên bị buộc thôi học nếu thuộc một trong các trường hợp:", "20", "4"),
        legal_row("a) Có số lần cảnh báo kết quả học tập vượt quá 2 lần liên tiếp;", "20", "4", "a"),
        legal_row("b) Vượt quá thời gian tối đa được phép học tại trường theo quy định tại khoản 9 Điều 2.",
                  "20", "4", "b"),
        legal_row("Điều 29. Xử lý vi phạm", "29"),
        legal_row("1. Cảnh báo sinh viên vi phạm quy chế làm bài thi ở lần thứ hai liên tiếp.", "29", "1"),
        legal_row("Điều 14. Đánh giá và tính điểm học phần", "14"),
        legal_row("3. Sinh viên phải nhận điểm F cho học phần nếu bị cấm thi cuối kỳ.", "14", "3"),
    ]
    assert provision_indices(question, rows) == indices


def test_letter_grade_in_a_question_is_not_a_numbered_legal_point():
    docs = [
        result("Điều 18. Học lại", 0, 2, article="18"),
        result("a) Sinh viên phải học lại học phần nếu học phần đó bị điểm F.", 1, 2,
               article="18", clause="1", point="a"),
    ]
    answer = provision_answer("Học phần bị điểm F trong quy chế có thể giữ nguyên không?", docs, {})
    assert answer is not None and "phải học lại" in answer


def test_precise_lexical_evidence_can_narrow_a_generic_article() -> None:
    rows = [
        legal_row("Điều 21. Công nhận kết quả học tập và chuyển đổi tín chỉ", "21"),
        legal_row("1. Kết quả học tập đã tích lũy được xem xét công nhận.", "21", "1"),
        legal_row(
            "2. Hiệu trưởng thành lập Hội đồng chuyên môn xét công nhận kết quả học tập "
            "và chuyển đổi tín chỉ.",
            "21", "2",
        ),
        legal_row("3. Quy định đối với chương trình trao đổi sinh viên:", "21", "3"),
        legal_row("a) Các học phần được chuyển đổi theo từng học phần.", "21", "3", "a"),
        legal_row("Điều 22. Công nhận tốt nghiệp và cấp bằng", "22"),
        legal_row("1. Hiệu trưởng thành lập Hội đồng xét và công nhận tốt nghiệp.", "22", "1"),
    ]
    assert provision_indices(
        "Hiệu trưởng hay đơn vị đào tạo thành lập Hội đồng chuyên môn xét chuyển đổi tín chỉ?", rows,
    ) == [0, 2]
    assert provision_indices("Nêu Điều 21 về công nhận kết quả học tập và chuyển đổi tín chỉ.", rows) == [0, 1, 2, 3, 4]


def test_lexical_point_keeps_the_governing_clause() -> None:
    rows = [
        legal_row("Điều 8. Điều kiện nộp hồ sơ", "8"),
        legal_row("1. Giấy tờ bắt buộc phải có khi nộp hồ sơ:", "8", "1"),
        legal_row("a) Bản sao chứng chỉ năng lực ngoại ngữ do đơn vị có thẩm quyền cấp.", "8", "1", "a"),
        legal_row("b) Bản chụp thẻ sinh viên.", "8", "1", "b"),
        legal_row("Điều 9. Thời hạn nộp hồ sơ", "9"),
        legal_row("1. Đơn vị đào tạo tiếp nhận hồ sơ vào cuối học kỳ.", "9", "1"),
    ]
    assert provision_indices("Ai cấp chứng chỉ năng lực ngoại ngữ trong hồ sơ?", rows) == [0, 1, 2]


def test_campus_acronym_range_uses_the_provision_stating_the_range() -> None:
    rows = [
        legal_row("Điều 3. Học cùng lúc hai chương trình", "3"),
        legal_row("1. Sinh viên có thể lựa chọn chương trình thứ hai khi được nhà trường cho phép.", "3", "1"),
        legal_row("Điều 8. Chuẩn đầu ra", "8"),
        legal_row("1. Chuẩn đầu ra chương trình:", "8", "1"),
        legal_row("a) Mỗi chương trình có từ 8 đến 14 PLO.", "8", "1", "a"),
        legal_row("b) Điểm năng lực của từng CLO được đánh giá sau mỗi học phần.", "8", "1", "b"),
        legal_row("Điều 9. Chuẩn của học phần", "9"),
        legal_row("1. Mỗi học phần chịu trách nhiệm tối thiểu 3 PLO.", "9", "1"),
    ]
    assert provision_indices("Một chương trình có 16 PLO có nằm trong khoảng cho phép không?", rows) == [2, 4]
    assert provision_indices("Khung tối đa bao nhiêu PLO?", rows) == [2, 4]


def test_campus_choice_does_not_replace_its_stated_subject() -> None:
    rows = [
        legal_row("Điều 4. Dạy học liên kết", "4"),
        legal_row("1. Dạy học liên kết chỉ thực hiện ở hình thức vừa làm vừa học.", "4", "1"),
        legal_row("Điều 7. Tổ chức lớp", "7"),
        legal_row("1. Sắp xếp sinh viên theo hình thức học:", "7", "1"),
        legal_row("a) Hình thức chính quy hay vừa làm vừa học đều có lớp độc lập.", "7", "1", "a"),
    ]
    assert provision_indices(
        "Theo quy định, dạy học liên kết được tổ chức ở hình thức chính quy hay vừa làm vừa học?", rows,
    ) == [0, 1]


def test_campus_asking_whom_to_contact_is_not_student_exchange() -> None:
    rows = [
        legal_row("Điều 5. Trách nhiệm của người học", "5"),
        legal_row("1. Giảng viên xử lý sai lệch trong kết quả đánh giá thường xuyên.", "5", "1"),
        legal_row("Điều 6. Trao đổi sinh viên", "6"),
        legal_row("1. Hiệu trưởng ban hành danh mục học phần được công nhận.", "6", "1"),
    ]
    result = provision_indices("Khi phát hiện nhầm điểm, sinh viên cần trao đổi với ai trước kỳ thi?", rows)
    assert 2 not in result


def test_campus_choice_uses_the_subject_of_the_rule_before_choice_terms() -> None:
    rows = [
        legal_row("Điều 2. Ma trận phân nhiệm chuẩn đầu ra", "2"),
        legal_row("1. Mức năng lực của PLO và CLO được ký hiệu theo điểm năng lực tối thiểu.", "2", "1"),
        legal_row("Điều 3. Đề cương học phần", "3"),
        legal_row("1. Chuẩn đầu ra học phần:", "3", "1"),
        legal_row("a) Các CLO có điểm tối thiểu khác nhau, nhưng điểm trung bình phải đạt mức quy định.", "3", "1", "a"),
    ]
    query = "Trong ma trận phân nhiệm, mức năng lực PLO và CLO được ký hiệu bằng điểm trung bình hay điểm tối thiểu?"
    assert provision_indices(query, rows) == [0, 1]


def test_campus_choice_distinguishes_changing_program_from_changing_institution() -> None:
    rows = [
        legal_row("Điều 10. Chuyển ngành và chuyển hình thức đào tạo", "10"),
        legal_row("1. Điều kiện chuyển ngành:", "10", "1"),
        legal_row("a) Đạt điều kiện trúng tuyển của ngành đào tạo trong cùng khóa tuyển sinh.", "10", "1", "a"),
        legal_row("Điều 11. Chuyển cơ sở đào tạo", "11"),
        legal_row("1. Hồ sơ chuyển cơ sở:", "11", "1"),
        legal_row("a) Sinh viên đạt điều kiện trúng tuyển cùng khóa tuyển sinh theo thông báo mới nhất.", "11", "1", "a"),
    ]
    query = "Khi chuyển ngành, điều kiện trúng tuyển được xét theo cùng khóa tuyển sinh hay thông báo mới nhất?"
    assert provision_indices(query, rows) == [0, 1, 2]


def test_long_single_provision_question_keeps_its_explicit_address() -> None:
    docs = [result(
        "2. Học viên được công nhận kết quả chương trình thứ hai sau khi đủ điều kiện hoàn thành chương trình thứ nhất.",
        0, 1, article="16", clause="2",
    )]
    question = (
        "Theo khoản 2 Điều 16, nếu tôi đã học xong các học phần và tích lũy đủ số tín chỉ của chương trình thứ hai, "
        "nhưng còn thiếu một yêu cầu bắt buộc của chương trình thứ nhất thì tôi có được công nhận hoàn thành "
        "chương trình thứ hai không?"
    )
    assert "đủ điều kiện hoàn thành chương trình thứ nhất" in (provision_answer(question, docs, {}) or "")
    assert provision_answer(question.replace("Điều 16", "Điều 17"), docs, {}) is None
    assert provision_answer(question + " So sánh với Điều 17.", docs, {}) is None


def test_lexical_competition_ignores_the_selected_points_own_clause() -> None:
    from docsgpt.retriever.legal_context import _specific_lexical_passage

    rows = [
        legal_row("Điều 7. Nghỉ học", "7"),
        legal_row("1. Sinh viên được điều động vào lực lượng vũ trang và xin bảo lưu.", "7", "1"),
        legal_row("a) Sinh viên được điều động vào lực lượng vũ trang và xin bảo lưu.", "7", "1", "a"),
        legal_row("Điều 8. Tuyển sinh", "8"),
        legal_row("1. Lực lượng vũ trang tham gia tuyên truyền tuyển sinh.", "8", "1"),
    ]
    words = "sinh vien duoc dieu dong vao luc luong vu trang xin bao luu duoc khong"
    assert _specific_lexical_passage(words, rows) in {1, 2}


def test_topic_with_explicit_criteria_can_find_a_standalone_clause() -> None:
    rows = [
        legal_row("Điều 16. Học cùng lúc hai chương trình", "16"),
        legal_row("1. Nhà trường xác định chỉ tiêu học chương trình thứ hai theo chỉ tiêu còn lại, "
                  "năng lực đội ngũ giảng viên và cơ sở vật chất.", "16", "1"),
        legal_row("2. Thủ tục đăng ký học chương trình thứ hai mở đầu mỗi năm học.", "16", "2"),
        legal_row("Điều 19. Chuyển chương trình", "19"),
        legal_row("1. Nhà trường công bố số lượng tuyển sinh.", "19", "1"),
    ]
    query = "Xác định chỉ tiêu học chương trình thứ hai cần xét thêm những điều kiện nào?"
    assert provision_indices(query, rows) == [0, 1]

@pytest.mark.parametrize("mode", ["qwen", "auto"])
def test_local_public_fact_challenge_does_not_repeat_unverified_history(monkeypatch, mode):
    """Give a calibrated response before local generation after cloud is declined."""
    from docsgpt.agents.classic_agent import ClassicAgent
    from docsgpt.agents.university_chat import UniversityTurn
    from docsgpt.llm.university import UniversityLLMPolicy

    agent = SimpleNamespace(
        campus_lookup=True,
        campus_general=True,
        chat_history=[{"prompt": "Ai thi đấu trận đó?", "response": "Tôi nghĩ là đội A."}],
        university_turn=UniversityTurn(mode, UniversityLLMPolicy(gemini_accepted=True), "student", False),
        _attach_citation_registry=Mock(),
        tool_executor=Mock(),
    )
    def unavailable(*_):
        yield from ()

    monkeypatch.setattr(UniversityTurn, "gemini_events", unavailable)
    output = list(ClassicAgent._gen_inner(agent, "Bạn có chắc không?", Mock()))
    assert output[0] == {"metadata": {"answer_origin": {"provider": "structured"}}}
    assert "chưa có nguồn để kiểm chứng" in output[1]["answer"]
    assert output[2] == {"sources": []}
    agent.tool_executor.get_tools.assert_not_called()


@pytest.mark.parametrize(("general", "initial", "expected"), [
    (True, {}, {"temperature": 0.3, "top_p": 0.8, "presence_penalty": 0.0}),
    (False, {}, {}),
    (True, {"temperature": 0.5}, {"temperature": 0.5}),
])
def test_general_sampling_preserves_document_and_explicit_settings(monkeypatch, general, initial, expected):
    """Apply campus sampling defaults only to general chat with no explicit parameters."""
    from docsgpt.api.answer.services.stream_processor import StreamProcessor
    from docsgpt.llm.university import UniversityLLMPolicy

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    processor = StreamProcessor({}, {"sub": "student", "local_session_id": "qa"})
    processor._vinhgpt_reader_id = "student"
    processor._university_mode = "qwen"
    processor._university_policy = UniversityLLMPolicy()
    processor._has_active_docs = Mock(return_value=False)
    agent = SimpleNamespace(
        campus_lookup=True, campus_general=general, guardrails=None, llm_params=initial.copy(),
    )
    processor._attach_university_turn(agent)
    assert agent.llm_params == expected


@pytest.mark.parametrize(("question", "response", "attachment", "eligible"), [
    ("Thủ đô Canada là gì?", "", [], True),
    ("Bạn có chắc không?", "", [], False),
    ("Đối chiếu các tin nhắn trước giúp tôi.", "", [], False),
    ("Thủ đô Canada là gì?", "Nội dung đã phát một phần", [], False),
    ("Thủ đô Canada là gì?", "", ["private-attachment"], False),
    ("Tôi có mã sinh viên QA-CANARY-20261210", "", [], False),
])
def test_empty_provider_failure_does_not_block_standalone_public_question(
    monkeypatch, question, response, attachment, eligible,
):
    """Only a standalone public prompt may proceed after an empty provider error."""
    from docsgpt.api.answer.services.stream_processor import StreamProcessor
    from docsgpt.llm.university import UniversityLLMPolicy

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    processor = StreamProcessor({"question": question}, {"sub": "student", "local_session_id": "qa"})
    processor.conversation_id = "saved-chat"
    processor._vinhgpt_reader_id = "student"
    processor._university_mode = "gemini"
    processor._university_policy = UniversityLLMPolicy(public_questions_enabled=True)
    processor._campus_saved_turns = [{
        "prompt": "Cho tôi một câu hỏi công khai",
        "response": response,
        "status": "failed",
        "metadata": {"error_code": "gemini_unavailable"},
        "attachment_ids": attachment,
    }]
    processor._has_active_docs = Mock(return_value=False)
    agent = SimpleNamespace(campus_lookup=True, campus_general=True, guardrails=None, llm_params={})

    processor._attach_university_turn(agent)

    assert agent.university_turn.cloud_eligible is eligible
    assert not agent.university_turn.history
    assert not agent.university_turn.saved_turns

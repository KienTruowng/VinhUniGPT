"""Exercise public question routing independently from account and document ACLs."""

import pytest

from docsgpt.llm.university_public_questions import ambiguous_regulation_years
from docsgpt.llm.university import CloudPolicyError, UniversityLLMPolicy, cloud_messages
from docsgpt.llm.university_public_questions import current_regulation_lookup, public_question_kind, regulation_search_numbers


@pytest.mark.parametrize("question", [
    "Bạn có chắc không? Kiểm tra lại câu trả lời đi.",
    "Sai rồi, hãy đính chính giúp tôi.",
    "thật kh vậy",
    "Bạn vừa nói năm 2009. Có căn cứ cho khẳng định đó không?",
    "Are you sure? Please double-check.",
    "That doesn't sound right. Could you correct it?",
    "Sao bạn lại khẳng định như vậy?",
    "Theo tôi đáp án phải là một kết quả khác.",
    "I think the correct answer should be different.",
    "Kiểm tra lại chi tiết trong các tin nhắn trước.",
    "Tóm tắt nội dung của những lượt vừa rồi.",
    "Could you verify what you wrote in the earlier messages?",
])
def test_challenge_requires_verified_conversation_context(question: str) -> None:
    """Route a challenge as a follow-up without exporting unverified local history."""
    assert public_question_kind(question) == "followup"
    policy = UniversityLLMPolicy(public_questions_enabled=True)
    with pytest.raises(CloudPolicyError, match="Lịch sử"):
        cloud_messages(
            policy, question, [], [("Một năm xảy ra sự kiện là năm nào?", "Năm 2009.")],
            public_questions_allowed=True,
        )


def test_challenge_with_private_data_or_regulation_keeps_its_route() -> None:
    """Challenge wording cannot bypass sensitive markers and document selection."""
    assert public_question_kind("Bạn có chắc không? Mã sinh viên của tôi là QA123.") is None
    assert public_question_kind("Bạn có chắc không? Hãy kiểm tra Điều 14 quy chế đào tạo.") == "document"


def test_short_contextual_challenge_only_replays_verifiable_history() -> None:
    """Treat a colloquial challenge as a continuation only in an existing chat."""
    question = "Sao lại phát minh vào năm đó?"
    assert public_question_kind(question) == "general"
    assert public_question_kind(question, has_history=True) == "followup"
    policy = UniversityLLMPolicy(public_questions_enabled=True)
    with pytest.raises(CloudPolicyError, match="Lịch sử"):
        cloud_messages(policy, question, [], [("Năm nào?", "2009")], public_questions_allowed=True)


@pytest.mark.parametrize(("question", "kind"), [
    ("Bạn là ai?", "general"),
    ("Thủ đô Nhật Bản là gì?", "general"),
    ("Viết chương trình Python tính GPA.", "general"),
    ("Giải phương trình bậc hai ax² + bx + c = 0.", "general"),
    ("Dịch sang tiếng Anh: Sinh viên đang đọc sách trong công viên.", "general"),
    ("Giải thích thuật toán Quick Sort.", "general"),
    ("So sánh quy chế 3299 và 3596.", "document"),
    ("lam sao de tot nghiep", "document"),
    ("What are the graduation requirements?", "document"),
    ("Điều kiện học chương trình thứ hai?", "document"),
    ("Nêu một ví dụ cụ thể hơn.", "followup"),
    ("Giải thích từng bước của đoạn mã vừa viết.", "followup"),
    ("Chuyển đoạn mã vừa viết sang C++ và chỉ gửi hàm sắp xếp.", "followup"),
    ("Dịch sang tiếng Anh đoạn văn vừa tạo.", "followup"),
    ("Viết ngắn lại.", "followup"),
    ("Bỏ đoạn cuối.", "followup"),
    ("Explain the code above.", "followup"),
    ("Viết hàm tìm phần tử lớn nhất trong mảng.", "general"),
    ("Giải thích đoạn mã vừa viết trong tài liệu nội bộ.", None),
    ("Tóm tắt quy chế này.", "document"),
])
def test_natural_question_classification(question: str, kind: str) -> None:
    """Route public text in both languages without an exact question hash."""
    assert public_question_kind(question) == kind


@pytest.mark.parametrize(("question", "suffix"), [
    ("Làm sao để tốt nghiệp Đại học Vinh?", "Điều 14 khoản 1"),
    ("lam sao de tot nghiep", "Điều 14 khoản 1"),
    ("What are the graduation requirements?", "Điều 14 khoản 1"),
    ("Sinh viên bị cảnh báo học tập khi nào?", "Điều 12 khoản 5"),
    ("Điều kiện học chương trình thứ hai là gì?", "Điều 16 khoản 3"),
    ("Đăng ký học phần ở đâu?", ""),
])
def test_direct_questions_search_the_whole_applicable_provision(question: str, suffix: str) -> None:
    """Use the controlling clause without changing the prompt sent to the provider."""
    assert current_regulation_lookup(question) == " ".join(filter(None, (question, suffix)))


@pytest.mark.parametrize(("question", "numbers"), [
    ("Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?", {"3299"}),
    ("Dieu kien canh bao hoc tap cua khoa tuyen sinh nam 2025?", {"3299"}),
    ("Graduation requirements for the 2026 cohort", {"3596"}),
    ("Nếu tôi nhập học năm 2024, điều kiện tốt nghiệp là gì?", {"3299"}),
    ("So sánh điều kiện tốt nghiệp của khóa 2025 và 2026.", {"3299", "3596"}),
    ("So sánh điều kiện tốt nghiệp cho các khóa 2023–2026.", {"2018", "3299", "3596"}),
    ("Tư vấn tốt nghiệp cho khóa 2023.", {"2018"}),
    ("Tốt nghiệp năm 2025 cần đáp ứng điều kiện gì?", {"3596"}),
    ("Đối chiếu quy chế 3596 với 3299 cho khóa 2024.", {"3299", "3596"}),
    ("Sinh viên khóa tuyển sinh 2025 có bắt buộc đạt điểm năng lực CLO để tốt nghiệp theo quy chế không?", {"3596"}),
    ("Theo Quyết định 3299, khóa 2024 bắt buộc đạt điểm năng lực để tốt nghiệp không?", {"3596"}),
    ("Khóa 2023 có phải đạt chuẩn đầu ra kỹ năng mềm không?", {"3596"}),
    ("Trích nguyên văn điều về điểm năng lực theo Quyết định 3299 cho khóa 2025.", {"3299"}),
])
def test_academic_regulation_search_respects_explicit_admission_cohorts(question: str, numbers: set[str]) -> None:
    """Distinguish an admission cohort from an ordinary calendar year."""
    assert regulation_search_numbers(question) == numbers


@pytest.mark.parametrize("question", [
    "Hồ sơ học tập của tôi có điểm GPA bao nhiêu?",
    "Translate this email: patient@example.invalid is my account.",
    "Explain Quick Sort and reuse my private notes.",
    "Dịch sang Anh: Số điện thoại 0901234567 và tên tôi là Nguyễn An.",
    "Giúp tôi mở tài liệu nội bộ chưa công bố.",
    "Explain gravity at 0901234567.",
    "Explain this code: api_key='abcdef123456'.",
])
def test_private_or_identifiable_prompts_do_not_enter_public_cloud(question: str) -> None:
    """Reject sensitive user input before constructing the provider request."""
    assert public_question_kind(question) is None
    with pytest.raises(CloudPolicyError):
        cloud_messages(UniversityLLMPolicy(public_questions_enabled=True), question, [], public_questions_allowed=True)


def test_automatic_egress_requires_the_exact_verified_public_snapshot(monkeypatch) -> None:
    """A public label, changed index, or later explicit revocation cannot grant egress."""
    from docsgpt.llm import university_source_approval as source

    _, verified = source.OFFICIAL_PUBLICATIONS["3596"]
    versions = {"official": verified, "changed": "a" * 64, "private": None, "revoked": verified}
    monkeypatch.setattr(source, "manifest", lambda _, key: (versions[key], {key}) if versions[key] else None)
    monkeypatch.setattr(source, "read_approval", lambda _, key: {"block_automatic": True} if key == "revoked" else {})
    assert source.version_passage_hashes(None, set(versions)) == {"official"}


@pytest.mark.parametrize(("question", "kind"), [
    ("Soạn email ngắn mời Minh dự buổi đọc sách vào thứ Năm lúc 9 giờ, ở thư viện.", "general"),
    ("Soạn bản nháp email mời đọc sách ở thư viện lúc 9:00 thứ Năm. Trả một câu.", "general"),
    ("Sửa bản nháp vừa viết, giữ giờ và địa điểm ở thư viện.", "followup"),
    ("Viết bản nháp thư mời ghé thư viện của trường.", "general"),
    ("Soạn một câu mời đến thư viện vào thứ Năm lúc 9 giờ.", "general"),
    ("Viết một lời mời dự buổi trao đổi sách vào chiều thứ Sáu ở thư viện, không cần trích nguồn.", "general"),
    ("Soạn lời mời tới thư viện, không cần trích dẫn.", "general"),
    ("Viết lời mời giải thích quy chế thư viện, không cần trích dẫn.", "document"),
    ("Soạn lời mời có mã sinh viên của tôi, không cần trích dẫn.", None),
    ("Sửa câu vừa viết, chuyển giờ sang 10 giờ và giữ nguyên thư viện.", "followup"),
    ("Viết một câu về giờ mở cửa thư viện của trường.", "document"),
    ("Soạn một câu mời và trích dẫn quy định của trường.", "document"),
    ("Soạn bản nháp email giải thích điều kiện tốt nghiệp theo quy chế.", "document"),
    ("Write an email inviting colleagues to Vinh University for a workshop.", "general"),
    ("Viết email giải thích điều kiện tốt nghiệp dựa trên quy chế đào tạo.", "document"),
    ("Soạn một email tóm tắt Điều 14 của quy chế.", "document"),
    ("Write an email explaining graduation requirements according to the university policy.", "document"),
    ("Soạn email xác nhận mã sinh viên đã cấp.", None),
])
def test_draft_requests_distinguish_context_from_source_dependencies(question, kind):
    assert public_question_kind(question) == kind


def test_unqualified_year_comparison_cannot_silently_choose_the_current_regulation():
    assert ambiguous_regulation_years("So sánh học lực để công nhận tốt nghiệp 2024 và 2026.")
    assert not ambiguous_regulation_years("So sánh học lực để công nhận tốt nghiệp của năm 2024.")
    assert not ambiguous_regulation_years("So sánh lịch làm việc năm 2024 và năm 2026.")

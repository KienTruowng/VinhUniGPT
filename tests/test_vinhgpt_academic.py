"""Exercise the verified Vietnamese grading table and personal planning rules."""

from decimal import Decimal

import pytest
from pydantic import ValidationError

from docsgpt.core.vinhgpt_academic import AcademicCourse, AcademicRecord, academic_summary, credit_arithmetic


def course(code: str, **values: object) -> AcademicCourse:
    """Build a course with known period and credit weight."""
    return AcademicCourse.model_validate({"code": code, "term": 1, "year": 2026, "credits": 3, **values})


@pytest.mark.parametrize(("question", "remaining"), [
    ("Tôi đã tích lũy 92 trong số 120 tín chỉ. Còn bao nhiêu tín chỉ theo phép trừ?", 28),
    ("Cần đủ 138 tín chỉ và mình đã tích lũy 112 tín chỉ, còn thiếu bao nhiêu tín chỉ?", 26),
    ("Da tich luy 90 tin chi tren 90 tin chi, con lai bao nhieu tin chi?", 0),
])
def test_remaining_credits_use_explicit_question_values(question: str, remaining: int) -> None:
    assert f"còn {remaining} tín chỉ" in credit_arithmetic(question)


@pytest.mark.parametrize(("question", "answer"), [
    ("GPA 3,10 trên 40 tín chỉ. Muốn đạt 3,30 khi hoàn thành đúng 60 tín chỉ thì "
     "20 tín chỉ mới phải trung bình bao nhiêu?", "3,70"),
    ("GPA 2,00 trên 40 tín chỉ. Muốn đạt 3,50 khi hoàn thành 60 tín chỉ thì "
     "20 tín chỉ mới phải trung bình bao nhiêu?", "vượt thang 4,00"),
    ("GPA 3,00 trên 2 tín chỉ. Muốn đạt 3,20 khi hoàn thành 5 tín chỉ thì "
     "3 tín chỉ mới phải trung bình bao nhiêu?", "ít nhất 3,34"),
    ("Tính GPA từ 3 tín chỉ điểm 4 và 2 tín chỉ điểm 2.", "3,20"),
    ("Bảng ghi 3 tín chỉ điểm 2, 2 tín chỉ điểm 4, một môn 3 tín chỉ chưa có điểm. "
     "Nếu bỏ dòng chưa có điểm, GPA là bao nhiêu?", "2,80"),
])
def test_chat_gpa_uses_explicit_values(question: str, answer: str) -> None:
    result = credit_arithmetic(question)
    assert result is not None and answer in result


@pytest.mark.parametrize("question", [
    "GPA 3,10 trên 40 tín chỉ. Muốn đạt 3,30 khi hoàn thành đúng 60 tín chỉ thì "
    "15 tín chỉ mới phải trung bình bao nhiêu?",
    "Bảng ghi 3 tín chỉ điểm 2, 2 tín chỉ điểm 4, một môn 3 tín chỉ chưa có điểm. GPA là bao nhiêu?",
    "Tính GPA từ 3 tín chỉ điểm 2, 2 tín chỉ điểm 4 và một môn chưa biết điểm.",
])
def test_chat_gpa_leaves_ambiguous_inputs_unresolved(question: str) -> None:
    assert credit_arithmetic(question) is None


@pytest.mark.parametrize("question", [
    "Tôi có 92 tín chỉ. Còn thiếu bao nhiêu tín chỉ?",
    "Tôi tích lũy -92 trong số 120 tín chỉ. Còn bao nhiêu tín chỉ?",
    "Chương trình cần 120 tín chỉ, tôi đã tích lũy 119,5 tín chỉ. Còn bao nhiêu tín chỉ?",
    "Theo quy chế tôi đã tích lũy 92 trong số 120 tín chỉ. Còn bao nhiêu tín chỉ để tốt nghiệp?",
])
def test_credit_arithmetic_requires_plain_valid_explicit_inputs(question: str) -> None:
    assert credit_arithmetic(question) is None


@pytest.mark.parametrize("question", [
    "Tính điểm có trọng số với các đầu vào 2 tín chỉ A và âm 3 tín chỉ B. Có thể kết luận không?",
    "Tính GPA từ 4 tín chỉ điểm 3 và −2 tín chỉ điểm 4.",
    "Điểm trung bình có trọng số là bao nhiêu nếu nhập -1 tín chỉ cho học phần này?",
])
def test_weighted_credit_calculation_rejects_negative_weights(question: str) -> None:
    assert credit_arithmetic(question) == "Số tín chỉ không được âm. Vui lòng sửa đầu vào trước khi tính điểm."


@pytest.mark.parametrize(("question", "shortfall", "subject"), [
    ("Có 137 tín chỉ yêu cầu, đã hoàn thành 133, còn thiếu ngoại ngữ. Nêu hai việc cần làm.", 4, "ngoại ngữ"),
    ("Chương trình yêu cầu 125 tín chỉ, đã tích lũy 119 tín chỉ, còn thiếu kỹ năng mềm. Cho hai việc cần làm.",
     6, "kỹ năng mềm"),
])
def test_study_plan_uses_explicit_totals_and_missing_item(question, shortfall, subject):
    answer = credit_arithmetic(question)
    assert answer is not None
    assert f"{shortfall} tín chỉ" in answer
    assert subject in answer
    assert "đủ điều kiện" not in answer


@pytest.mark.parametrize(("score", "letter"), [
    ("3.99", "F"), ("4.00", "D"), ("5.00", "D+"), ("5.50", "C"), ("6.50", "C+"),
    ("7.00", "B"), ("8.00", "B+"), ("8.50", "A"), ("10.00", "A"),
])
def test_grade_table_uses_f_below_four(score: str, letter: str) -> None:
    assert course("MATH", score=score).effective_grade() == letter


def test_missing_and_special_grades_are_not_zero_and_repeat_is_only_projected() -> None:
    record = AcademicRecord(courses=[
        course("MATH", score="8.50", credits=4), course("STAT", grade="F", credits=2), course("LAB", grade="P"),
        course("LANG", grade="R"), course("PHYS"), course("BIO", grade="I"),
        course("stat", grade="B", credits=2, status="planned"),
    ], target_gpa=Decimal("3"), target_term_credits=3)
    values = academic_summary(record)
    assert (values["gpa"], values["projected_gpa"], values["target_average"]) == ("2.67", "3.67", "3.67")
    assert (values["counted_credits"], values["earned_credits"]) == (6, 10)


def test_warning_boundaries_and_cohort_do_not_infer_official_eligibility() -> None:
    record = AcademicRecord(cohort=2026, first_term=False, current_year=2026, term=1, study_year=1,
                            ledger_complete=True, registered_credits=12, failed_credits=6, outstanding_credits=24,
                            required_credits=12, courses=[course("LAW", grade="D")])
    values = academic_summary(record)
    assert [rule["status"] for rule in values["warnings"]] == ["clear", "clear", "clear", "triggered"]
    assert values["graduation"]["required_courses"] is None
    assert values["graduation"]["official_checks"] == "unverified"
    assert academic_summary(record.model_copy(update={"cohort": 2025}))["warnings"] == []


def test_rejects_duplicate_attempts_and_invalid_score() -> None:
    with pytest.raises(ValidationError):
        AcademicRecord(courses=[course("LAW"), course("law")])
    with pytest.raises(ValidationError):
        course("LAW", score="11")

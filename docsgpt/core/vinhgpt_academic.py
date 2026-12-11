"""Evaluate self-reported academic data using explicitly selected local regulations."""

import re
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import Connection, text

from docsgpt.vectorstore.vietnamese_tokenizer import normalize_query, remove_accents, tokenize_vietnamese

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=180)]
Credits = Annotated[int, Field(ge=0, le=500)]
GPA = Annotated[Decimal, Field(ge=0, le=4, max_digits=3, decimal_places=2)]
Grade = Literal["A", "B+", "B", "C+", "C", "D+", "D", "F", "P", "I", "X", "R"]
GRADES = dict(zip(
    ("A", "B+", "B", "C+", "C", "D+", "D", "F"), map(Decimal, ("4", "3.5", "3", "2.5", "2", "1.5", "1", "0")),
))
THRESHOLDS = tuple(zip(map(Decimal, ("8.50", "8.00", "7.00", "6.50", "5.50", "5.00", "4.00", "0")), GRADES))
SOURCES = {
    "document": "3596/QĐ-ĐHV",
    "url": "https://phongdaotao.vinhuni.edu.vn/DATA/2/upload/586/documents/2026/10/quy_che_dao_tao_trinh_do_dai_hoc.pdf",
}


class AcademicCourse(BaseModel):
    """One self-reported course, keyed by course code after credit recognition."""

    model_config = ConfigDict(extra="forbid")
    code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]
    name: ShortText = ""
    credits: Annotated[int, Field(ge=1, le=40)]
    term: Annotated[int, Field(ge=1, le=3)]
    year: Annotated[int, Field(ge=2000, le=2100)]
    grade: Grade | None = None
    score: Annotated[Decimal, Field(ge=0, le=10, max_digits=4, decimal_places=2)] | None = None
    required: bool = False
    status: Literal["completed", "planned"] = "completed"

    @model_validator(mode="after")
    def check_grade_format(self) -> "AcademicCourse":
        """Accept one grade representation per course."""
        if self.grade is not None and self.score is not None:
            raise ValueError("Choose a letter grade or a numeric score")
        return self

    def effective_grade(self) -> Grade | None:
        """Convert graded courses using the original printed Table in Article 10."""
        return self.grade if self.score is None else next(grade for cutoff, grade in THRESHOLDS if self.score >= cutoff)


class AcademicRecord(BaseModel):
    """Validate a private study profile, credit ledger, and optional planning inputs."""

    model_config = ConfigDict(extra="forbid")
    cohort: Annotated[int, Field(ge=2000, le=2100)] | None = None
    major: ShortText = ""
    program: ShortText = ""
    graduation_goal: ShortText = ""
    study_year: Annotated[int, Field(ge=1, le=10)] | None = None
    current_year: Annotated[int, Field(ge=2000, le=2100)] | None = None
    term: Annotated[int, Field(ge=1, le=3)] | None = None
    required_credits: Credits | None = None
    registered_credits: Credits | None = None
    failed_credits: Credits | None = None
    outstanding_credits: Credits | None = None
    target_gpa: GPA | None = None
    target_term_credits: Credits | None = None
    first_term: bool | None = None
    ledger_complete: bool = False
    second_program_threshold_met: bool | None = None
    second_program_admission_met: bool | None = None
    courses: list[AcademicCourse] = Field(default_factory=list, max_length=250)

    @model_validator(mode="after")
    def check_ledger(self) -> "AcademicRecord":
        """Require unambiguous attempts and consistent credit inputs."""
        seen = {(course.code.casefold(), course.status) for course in self.courses}
        if len(seen) != len(self.courses):
            raise ValueError("Use the effective course grade and one planned result per course")
        if (self.registered_credits is not None and self.failed_credits is not None
                and self.failed_credits > self.registered_credits):
            raise ValueError("Failed credits exceed registered credits")
        return self


def _weighted(courses: list[AcademicCourse]) -> tuple[Decimal, int]:
    """Return grade points and credits for GPA-bearing courses only."""
    rows = [(course.effective_grade(), course.credits) for course in courses]
    return sum((GRADES[grade] * credits for grade, credits in rows if grade in GRADES), Decimal(0)), sum(
        credits for grade, credits in rows if grade in GRADES
    )


def _rounded(value: Decimal) -> str:
    """Round the displayed grade to two decimal places."""
    return str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _required_average(points: Decimal, credits: int, additional: int, target: Decimal) -> Decimal:
    """Find the average on new GPA-bearing credits at a fixed total-credit target."""
    return (target * (credits + additional) - points) / additional


def _rule(name: str, current: int | Decimal | None, limit: int | Decimal, match: bool, source: str) -> dict:
    """Represent a rule and the observed basis, leaving absent inputs unknown."""
    return {"rule": name, "value": None if current is None else str(current), "threshold": str(limit),
            "status": "missing" if current is None else "triggered" if match else "clear", "reference": source}


def academic_summary(record: AcademicRecord) -> dict:
    """Calculate GPA, a replacement-grade scenario, and applicable local rule results."""
    completed = [course for course in record.courses if course.status == "completed"]
    planned = [course for course in record.courses if course.status == "planned"]
    points, credits = _weighted(completed)
    cumulative = points / credits if credits else None
    term_courses = [course for course in completed if (course.year, course.term) == (record.current_year, record.term)]
    term_points, term_credits = _weighted(term_courses)
    term_gpa = term_points / term_credits if term_credits else None
    # Planning is hypothetical. The user supplies the replacement grade for a
    # repeat course, and the calculation holds every other result constant.
    alternatives = {course.code.casefold(): course for course in completed}
    alternatives.update({course.code.casefold(): course for course in planned if course.effective_grade() is not None})
    projected_points, projected_credits = _weighted(list(alternatives.values()))
    required = [course for course in completed if course.required]
    earned = sum(course.credits for course in completed if course.effective_grade() in (set(GRADES) - {"F"}) | {"P", "R"})
    expected = None
    if record.target_gpa is not None and record.target_term_credits:
        expected = _required_average(points, credits, record.target_term_credits, record.target_gpa)

    warnings = []
    second_program = None
    credits_remaining = None if record.required_credits is None else max(0, record.required_credits - earned)
    # Article 26 retains earlier regulations for the 2025 and prior cohorts.
    applicable = record.cohort is not None and record.cohort >= 2026
    if applicable:
        threshold = Decimal("0.80") if record.first_term else Decimal("1.00")
        gpa_limit = (Decimal("1.20"), Decimal("1.40"), Decimal("1.60"), Decimal("1.80"))
        rate = None if not record.registered_credits or record.failed_credits is None else (
            Decimal(record.failed_credits) / record.registered_credits * 100
        )
        reference = "Điều 12 khoản 5"
        warnings = [
            _rule("failed_credit_share", rate, 50, rate is not None and rate > 50, reference + " điểm a"),
            _rule("outstanding_credits", record.outstanding_credits, 24,
                  record.outstanding_credits is not None and record.outstanding_credits > 24, reference + " điểm a"),
        ]
        usable_term = term_gpa if record.ledger_complete and record.first_term is not None else None
        usable_gpa = cumulative if record.ledger_complete and record.study_year else None
        year_limit = gpa_limit[min(record.study_year, 4) - 1] if record.study_year else None
        warnings.append(_rule("term_gpa", usable_term, threshold, usable_term is not None and usable_term < threshold,
                              reference + " điểm b") | {"threshold": str(threshold) if record.first_term is not None else None})
        warnings.append(_rule("cumulative_gpa", usable_gpa, year_limit or 0,
                              usable_gpa is not None and usable_gpa < year_limit, reference + " điểm c")
                        | {"threshold": str(year_limit) if year_limit else None})
        second_program = {
            "reference": "Điều 16 khoản 3",
            "progress": (None if not record.ledger_complete or not record.required_credits
                         else earned * 4 >= record.required_credits),
            "year": None if record.study_year is None else record.study_year >= 2,
            "branch_a": (None if usable_gpa is None or record.second_program_threshold_met is None
                         else usable_gpa >= Decimal("2.5") and record.second_program_threshold_met),
            "branch_b": (None if usable_gpa is None or record.second_program_admission_met is None
                         else usable_gpa >= Decimal("2.0") and record.second_program_admission_met),
        }
    return {
        "record_type": "self_reported", "rule_applies": applicable, "source": SOURCES,
        "gpa": _rounded(cumulative) if cumulative is not None else None,
        "term_gpa": _rounded(term_gpa) if term_gpa is not None else None,
        "projected_gpa": _rounded(projected_points / projected_credits) if planned and projected_credits else None,
        "target_average": _rounded(max(Decimal(0), expected)) if expected is not None else None,
        "target_possible": expected <= 4 if expected is not None else None,
        "counted_credits": credits, "earned_credits": earned, "remaining_credits": credits_remaining,
        "warnings": warnings, "second_program": second_program,
        "graduation": {
            "reference": "Điều 14 khoản 1",
            "credits": None if credits_remaining is None or not record.ledger_complete else credits_remaining == 0,
            "required_courses": None if not record.ledger_complete or not required else all(
                course.effective_grade() not in (None, "F", "I", "X") for course in required),
            "official_checks": "unverified",
        } if applicable else None,
    }


def _credit_plan(words: str) -> str | None:
    """Use explicitly supplied requirements for a two-item study plan."""
    if (not re.search(r"\b(?:hai|2) viec can lam\b", words)
            or re.search(r"\b(?:theo quy che|xet tot nghiep|du dieu kien)\b", words)):
        return None
    requirement = re.search(
        r"\b(?:yeu cau (\d{1,3}) tin chi|(\d{1,3}) tin chi yeu cau)\b", words,
    )
    completed = re.search(r"\bda (?:tich luy|hoan thanh) (\d{1,3})(?=\s+tin chi\b|\s*[,.;])", words)
    unfinished = re.search(r"\bcon thieu (ngoai ngu|ky nang mem|tin hoc)\b", words)
    if not requirement or not completed or not unfinished:
        return None
    required, earned = int(requirement[1] or requirement[2]), int(completed[1])
    if not 0 <= earned < required <= 500:
        return None
    labels = {"ngoai ngu": "ngoại ngữ", "ky nang mem": "kỹ năng mềm", "tin hoc": "tin học"}
    return (f"1. Hoàn thành {required - earned} tín chỉ còn thiếu theo số liệu bạn nêu.\n"
            f"2. Hoàn thành phần {labels[unfinished[1]]} bạn cho biết còn thiếu.")


_CHAT_GPA_GOAL = re.compile(
    r"\b(?:gpa|diem trung binh tich luy) (?:hien tai )?(\d(?:[.,]\d{1,2})?) "
    r"(?:tren|voi) (\d{1,3}) tin chi[.,;]? (?:toi |minh )?muon dat (\d(?:[.,]\d{1,2})?) "
    r"khi hoan thanh (?:dung )?(\d{1,3}) tin chi thi (\d{1,3}) tin chi moi "
    r"(?:phai |can )?(?:dat )?trung binh bao nhieu[?.!]*$",
)
_CHAT_GPA_GRADE = re.compile(r"\b(\d{1,3}) tin chi diem (\d(?:[.,]\d{1,2})?)\b(?![.,]\d|\s*/)")
_CHAT_GPA_UNGRADED = re.compile(r"\b\d{1,3} tin chi (?:con trong|chua co diem)\b")


def _chat_gpa(words: str) -> str | None:
    """Compute GPA only when the question supplies an unambiguous numeric scenario."""
    if not re.search(r"\bgpa\b", words) or re.search(r"\b(?:quy che|tot nghiep|canh bao hoc tap)\b", words):
        return None
    if match := _CHAT_GPA_GOAL.search(words):
        current, credits, target, total, additional = match.groups()
        current_gpa, target_gpa = (Decimal(value.replace(",", ".")) for value in (current, target))
        current_count, total_count, new_count = map(int, (credits, total, additional))
        if not (0 < current_count < total_count <= 500 and total_count - current_count == new_count
                and 0 <= current_gpa <= 4 and 0 <= target_gpa <= 4):
            return None
        required = _required_average(current_gpa * current_count, current_count, new_count, target_gpa)
        if required > 4:
            return f"Mục tiêu GPA đòi hỏi điểm trung bình vượt thang 4,00 trên {new_count} tín chỉ mới."
        displayed = max(Decimal(0), required).quantize(Decimal("0.01"), rounding=ROUND_CEILING)
        minimum = str(displayed).replace(".", ",")
        return f"Theo số liệu bạn nêu, cần đạt trung bình ít nhất {minimum} trên {new_count} tín chỉ mới."
    if not re.search(r"\b(?:tinh gpa|gpa (?:chinh xac )?(?:la )?bao nhieu)\b", words):
        return None
    grades = _CHAT_GPA_GRADE.findall(words)
    ignored = len(_CHAT_GPA_UNGRADED.findall(words))
    has_missing = bool(re.search(r"\b(?:chua co diem|con trong|thieu diem|chua biet diem)\b", words))
    if (len(grades) < 2 or len(grades) + ignored != len(re.findall(r"\btin chi\b", words))
            or (has_missing and not re.search(r"\b(?:bo|khong tinh) (?:dong|mon|hoc phan) chua co diem\b", words))):
        return None
    rows = [(int(credits), Decimal(grade.replace(",", "."))) for credits, grade in grades]
    if any(not (0 < credits <= 500 and 0 <= grade <= 4) for credits, grade in rows):
        return None
    count = sum(credits for credits, _ in rows)
    points = sum(credits * grade for credits, grade in rows)
    rounded = _rounded(points / count).replace(".", ",")
    return f"GPA theo số liệu bạn nêu là {rounded}, tính trên {count} tín chỉ đã có điểm."


def credit_arithmetic(question: str) -> str | None:
    """Calculate supported GPA or credit results from the inputs stated in chat."""
    words = remove_accents(normalize_query(question))
    if (re.search(r"\b(?:tinh gpa|tinh diem|diem trung binh|trong so)\b", words)
            and re.search(r"(?<!\w)(?:am |[-−]\s*)\d+(?:[.,]\d+)? tin chi\b", words)):
        return "Số tín chỉ không được âm. Vui lòng sửa đầu vào trước khi tính điểm."
    if gpa := _chat_gpa(words):
        return gpa
    if plan := _credit_plan(words):
        return plan
    if not re.search(r"\bcon (?:(?:thieu|lai) )?bao nhieu tin chi\b", words):
        return None
    if re.search(r"\b(?:quy che|tot nghiep|gpa|truong hop)\b", words) or len(re.findall(r"\d+", words)) != 2:
        return None
    if counts := re.search(
        r"\btich luy (\d{1,3})(?: tin chi)? (?:trong(?: so)?|tren) (\d{1,3}) tin chi\b", words,
    ):
        earned, required = map(int, counts.groups())
    else:
        earned_match = re.search(r"\btich luy (\d{1,3}) tin chi\b", words)
        required_match = re.search(r"\b(?:yeu cau|can(?: du)?|tong cong) (\d{1,3}) tin chi\b", words)
        if not earned_match or not required_match:
            return None
        earned, required = int(earned_match[1]), int(required_match[1])
    if not (0 < required <= 500 and 0 <= earned <= 500):
        return None
    return f"Theo số liệu bạn nêu, còn {max(0, required - earned)} tín chỉ."


def academic_question(question: str) -> str | None:
    """Route a request about the caller's own plan, without reclassifying generic policy questions."""
    words = " ".join(tokenize_vietnamese(question))
    if not re.search(r"\b(?:toi|minh|cua em|ho so cua em)\b", words):
        return None
    for topic, pattern in (
        ("warning", r"\bcanh bao hoc tap\b"), ("second", r"\bchuong trinh thu hai\b"),
        ("credits", r"\b(?:bao nhieu|con thieu|con lai) tin chi\b"),
        ("graduation", r"\b(?:du dieu kien|con thieu dieu kien|du tieu chuan) (?:de )?tot nghiep\b"),
        ("goal", r"\b(?:gpa bao nhieu|gpa can dat|bao nhieu gpa|gpa muc tieu)\b"),
        ("projection", r"\b(?:hoc cai thien|hoc lai|gpa du kien)\b"),
    ):
        if re.search(pattern, words):
            return topic
    return None


def academic_advice(conn: Connection, principal: str, topic: str) -> str:
    """Answer one personal planning question using the authenticated owner's calculated record."""
    record = conn.execute(text(
        "SELECT record FROM vinhgpt_academic_records WHERE user_id = :owner"
    ), {"owner": principal}).scalar_one_or_none()
    missing = "Tôi chưa có đủ dữ liệu trong Kế hoạch học tập của bạn để kết luận."
    if not record:
        return missing
    profile = AcademicRecord.model_validate(record)
    result = academic_summary(profile)
    reference = f"[Quyết định {SOURCES['document']}]({SOURCES['url']})"
    basis = "Kết quả dự kiến theo dữ liệu bạn tự nhập."
    if topic == "credits":
        remaining = result["remaining_credits"]
        if remaining is not None and profile.ledger_complete:
            return f"Bạn còn {remaining} tín chỉ theo số tín chỉ yêu cầu và bảng điểm đã nhập. {basis}"
    if topic == "goal" and result["target_average"] is not None:
        if not result["target_possible"]:
            return f"Mục tiêu GPA cần điểm trung bình trên 4,00 với số tín chỉ dự kiến hiện tại. {basis}"
        return f"Điểm trung bình cần đạt là {result['target_average']} trên số tín chỉ dự kiến. {basis}"
    if topic == "projection" and result["projected_gpa"] is not None:
        return f"Với các kết quả dự kiến đã nhập, GPA tích lũy mô phỏng là {result['projected_gpa']}. {basis}"
    if topic == "warning" and result["warnings"]:
        labels = {
            "failed_credit_share": "Tỷ lệ tín chỉ không đạt", "outstanding_credits": "Tín chỉ nợ",
            "term_gpa": "GPA học kỳ", "cumulative_gpa": "GPA tích lũy",
        }
        statuses = {"triggered": "chạm ngưỡng", "clear": "không chạm ngưỡng", "missing": "thiếu dữ liệu"}
        findings = [f"- {labels[rule['rule']]} · {statuses[rule['status']]} · {rule['reference']}"
                    for rule in result["warnings"]]
        return f"{basis}\n\n" + "\n".join(findings) + f"\n\n{reference}"
    if topic == "graduation" and result["graduation"] and result["graduation"]["credits"] is not None:
        credit = "đã đủ" if result["graduation"]["credits"] else "còn thiếu"
        return f"Theo bảng điểm tự nhập, bạn {credit} tín chỉ. Các điều kiện còn lại cần xác minh theo Điều 14. {reference}"
    if topic == "second" and (conditions := result["second_program"]):
        labels = {"progress": "Mốc 25% khối lượng", "year": "Trình độ năm hai",
                  "branch_a": "Nhánh GPA từ 2,5", "branch_b": "Nhánh GPA từ 2,0"}
        statuses = {True: "đạt", False: "chưa đạt", None: "thiếu dữ liệu"}
        findings = [f"- {label} · {statuses[conditions[key]]}" for key, label in labels.items()]
        return f"{basis} Điều 16 khoản 3.\n\n" + "\n".join(findings) + f"\n\n{reference}"
    return missing

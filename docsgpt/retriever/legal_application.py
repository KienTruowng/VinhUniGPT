"""Apply narrow legal conditions after the cited provision has been verified."""

import re
from decimal import Decimal

from docsgpt.vectorstore.vietnamese_tokenizer import normalize_query, remove_accents, tokenize_vietnamese

_APPLICATIONS = (
    (
        r"\bchi (?:gui|dua|cung cap) (?:tai lieu|hoc lieu)\b.*\b(?:da du|du trach nhiem|du nhiem vu)\b.*\bchua\b",
        r"\bto chuc huong dan va quan ly sinh vien thuc hien (?:cac )?nhiem vu hoc tap\b",
        "Chỉ cung cấp tài liệu chưa hoàn thành nghĩa vụ tổ chức, hướng dẫn và quản lý việc học của sinh viên",
    ),
    (
        r"\b(?:cung|trung) ten\b.*\bkhac noi dung\b.*\bcong nhan\b",
        r"\b(?:duoc )?cong nhan\b.*\bnoi dung va khoi luong kien thuc tuong duong\b",
        "Trùng tên chưa đủ để được công nhận. Học phần cần tương đương về nội dung và khối lượng kiến thức",
    ),
    (
        r"\bco duoc\b.*\btuy chon thay vi\b.*\bke hoach (?:hoc tap )?chuan\b",
        r"\bhoc tap trung toan thoi gian theo ke hoach hoc tap chuan va thoi khoa bieu\b",
        "Lịch học tùy chọn không thay thế kế hoạch học tập chuẩn và thời khóa biểu của Trường",
    ),
    (
        r"\bchi con du thoi gian hoc\b.*\b(?:mac nhien|tu dong)\b",
        r"\bduoc xem xet chuyen\b.*\bdieu kien cua chuong trinh\b.*\bcon du thoi gian hoc tap\b"
        r".*\b(nha )?truong dap ung dieu kien bao dam chat luong\b",
        "Còn đủ thời gian học chỉ là một trong các điều kiện xem xét. Còn phải đáp ứng điều kiện chương trình "
        "và điều kiện bảo đảm chất lượng của hình thức hoặc phương thức chuyển đến",
    ),
)
_DIRECT_PERCENT = re.compile(r"\bhoc truc tiep\b.{0,42}\bdung (\d{1,3}(?:[.,]\d+)?)\s*%")
_STRICT_DIRECT_THRESHOLD = re.compile(
    r"\b(?:giang day|hoc tap)\b.{0,210}\btruc tiep\b.{0,140}\bchiem tren (\d{1,3}(?:[.,]\d+)?)\s*%"
    r"\s*tong khoi luong\b"
)


def application_summary(question: str, passage: str) -> str | None:
    """Return a conclusion only when both the question and exact passage support it."""
    question_words = " ".join(tokenize_vietnamese(question))
    passage_words = " ".join(tokenize_vietnamese(passage))
    for asked, authority, conclusion in _APPLICATIONS:
        if re.search(asked, question_words) and re.search(authority, passage_words):
            return conclusion
    if not re.search(r"\bdap ung\b.{0,90}\bchua\b", question_words):
        return None
    supplied = _DIRECT_PERCENT.search(remove_accents(normalize_query(question)))
    threshold = _STRICT_DIRECT_THRESHOLD.search(remove_accents(normalize_query(passage)))
    if supplied and threshold and Decimal(supplied[1].replace(",", ".")) <= Decimal(threshold[1].replace(",", ".")):
        return f"Mức {supplied[1]}% không đáp ứng ngưỡng phải trên {threshold[1]}% khối lượng học trực tiếp tại Trường"
    return None


def provision_excerpt(text: str, clause: str | int | None, point: str | None) -> str:
    """Omit an adjacent provision absorbed into the indexed row by OCR."""
    letters = "abcdđeghiklmnopqrstuvxy"
    if point and len(point) == 1 and point in letters[:-1] and re.match(rf"\s*{point}[.)]\s+", text, re.I):
        # A doubled marker such as Cc) is a scanner error at the start of the next point.
        following = letters[letters.index(point) + 1]
        match = re.search(rf"(?<=[.;])[^\S\n]*\n\s*{following}{{2}}[.)][ \t]+\S", text, re.I)
        if match:
            return text[:match.start()].rstrip()
    if not point and str(clause) == "7" and re.match(r"\s*7[.,)]\s+", text):
        match = re.search(r"(?<=[.;])[^\S\n]*\n\s*§[.,][ \t]+\S", text)
        if match:
            return text[:match.start()].rstrip()
    return text

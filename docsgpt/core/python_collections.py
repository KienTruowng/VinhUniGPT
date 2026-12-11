"""Runtime-backed explanations for direct comparisons of Python containers."""

import re
import unicodedata
from collections.abc import Mapping, MutableMapping, MutableSequence, MutableSet, Set

_EXAMPLES = {
    "dict": {"a": 1, "b": 2},
    "frozenset": frozenset({1, 2}),
    "list": [1, 2],
    "set": {1, 2},
    "tuple": (1, 2),
}
_TYPE = "(dict|frozenset|list|set|tuple)"
_VI = re.compile(
    rf"(?:(?:giai thich |neu )?(?:trong (?:hai|2) cau )?(?:su )?khac nhau giua |so sanh |phan biet )"
    rf"{_TYPE} (?:va|voi|vs) {_TYPE} trong python"
)
_EN = re.compile(
    rf"(?:what is the difference between |compare |distinguish ){_TYPE} (?:and|with|from|vs) {_TYPE} in python"
)


def python_collection_comparison(question: str) -> str | None:
    """Answer simple two-container comparisons using actual Python objects."""
    normalized = unicodedata.normalize("NFD", question.casefold())
    plain = "".join(char for char in normalized if not unicodedata.combining(char))
    plain = " ".join(plain.replace("`", "").split()).rstrip("?.!").rstrip()
    match = _VI.fullmatch(plain)
    vietnamese = match is not None
    match = match or _EN.fullmatch(plain)
    if not match or match[1] == match[2]:
        return None

    sentences = []
    for name in match.groups():
        value = _EXAMPLES[name]
        mutable = isinstance(value, (MutableMapping, MutableSequence, MutableSet))
        subject, example = f"`{name}`", f"`{value!r}`"
        if isinstance(value, Mapping):
            kind = "lưu các cặp khóa–giá trị" if vietnamese else "stores key–value pairs"
        elif isinstance(value, Set):
            kind = "lưu các phần tử duy nhất" if vietnamese else "stores unique elements"
        else:
            kind = "giữ thứ tự và cho phép phần tử trùng" if vietnamese else "keeps order and allows duplicates"
        if vietnamese:
            change = "có thể sửa sau khi tạo" if mutable else "không thể sửa trực tiếp sau khi tạo"
            sentences.append(f"{subject} {kind}, {change}, ví dụ {example}.")
        else:
            change = "can be modified after creation" if mutable else "cannot be modified after creation"
            sentences.append(f"A {subject} {kind} and {change}, for example {example}.")
    return "\n\n".join(sentences)

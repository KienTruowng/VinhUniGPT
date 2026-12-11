"""Check explicit counts in concise answers about selected campus documents."""

import re
from collections.abc import Generator, Iterator
from datetime import date
from typing import Any

from docsgpt.vectorstore.vietnamese_tokenizer import tokenize_vietnamese

_SMALL_NUMBERS = dict(zip(
    ('khong', 'mot', 'hai', 'ba', 'bon', 'nam', 'sau', 'bay', 'tam', 'chin', 'muoi'),
    map(str, range(11)),
)) | dict(zip(
    ('zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'),
    map(str, range(11)),
))
_NUMBER = r'(?:\d+|' + '|'.join(_SMALL_NUMBERS) + r')'
_COUNT_VERB = r'(?:bao gom|gom|chua|co tong cong|tong cong|co|contains?|has|have|comprises?|includes?)'
_CITATION = re.compile(r'\[(\d{1,4})\](?!\()')
_SENTENCE_END = re.compile(r'\.(?=\s|$)|[!?\n]')
_INLINE_TOTAL = re.compile(
    r',\s*(?P<count>[^,.!?\n()]+?)\s+(?P<label>\([^()\n]+\))',
)
_DIRECT_COUNT = re.compile(
    rf'\b(?P<subject>[a-z][a-z\d]*(?:\s+[a-z][a-z\d]*)?)\s+{_COUNT_VERB}'
    rf'\s+(?P<number>{_NUMBER})\s+(?P<unit>[a-z]+)\b',
)
_COUNT_PHRASE = re.compile(rf'{_COUNT_VERB}\s+(?P<number>{_NUMBER})\s+(?P<unit>[a-z]+)')
_MEASUREMENT = re.compile(
    r'(?<![\w./-])(\d+(?:[.,]\d{1,2})?)\s*(%|kg|km|đồng|vnd|tuần|tín\s+chỉ)(?!\w)',
    re.IGNORECASE,
)
_DATE = re.compile(r'(?<![\d/-])(\d{1,4})([/\-])(\d{1,2})\2(\d{1,4})(?![\d/-])')


def _normalized(text: str) -> str:
    return ' '.join(_SMALL_NUMBERS.get(word, word) for word in tokenize_vietnamese(text))


def _passages_for_sentence(sentence: str, passages: list[dict]) -> list[str]:
    indexes = [int(value) - 1 for value in _CITATION.findall(sentence)]
    if indexes:
        passages = [passages[index] for index in indexes if 0 <= index < len(passages)]
    return [passage['text'] for passage in passages
            if isinstance(passage.get('text'), str) and not passage.get('withheld')]


def _explicit_values(text: str) -> set[tuple[str, str]]:
    """Capture measurements and unambiguous numeric dates independently of citation numbering."""
    text = _CITATION.sub('', text)
    values = {
        (number.replace(',', '.'), ' '.join(unit.casefold().split()))
        for number, unit in _MEASUREMENT.findall(text)
    }
    for first, _, month, last in _DATE.findall(text):
        year, day = (first, last) if len(first) == 4 else (last, first)
        if len(year) != 4:
            continue
        try:
            values.add((date(int(year), int(month), int(day)).isoformat(), 'date'))
        except ValueError:
            values.add((f'{first}/{month}/{last}', 'invalid_date'))
    return values


def grounded_quantities(answer: str, passages: list[dict]) -> str | None:
    """Return supported text, dropping an inferred count when its locator is cited.

    A number that labels a location does not establish the size of the container.
    Other explicit counts require a matching subject, count and unit in the passage.
    This is a check for these constructions, not a general entailment test.
    """
    start = 0
    sentences = []
    for end in [*(match.end() for match in _SENTENCE_END.finditer(answer)), len(answer)]:
        sentence = answer[start:end]
        start = end
        excerpts = _passages_for_sentence(sentence, passages)
        evidence = [f' {_normalized(excerpt)} ' for excerpt in excerpts]

        def remove_inferred_count(match: re.Match[str]) -> str:
            count = _COUNT_PHRASE.fullmatch(_normalized(match['count']))
            if not count:
                return match[0]
            label = _normalized(match['label'])
            unit = count['unit']
            number = count['number']
            if label not in {f'{unit} so {number}', f'{unit} {number}'}:
                return match[0]
            if not any(f' {label} ' in excerpt for excerpt in evidence):
                return match[0]
            return ' ' + match['label']

        sentence = _INLINE_TOTAL.sub(remove_inferred_count, sentence)
        values = _explicit_values(sentence)
        if values and not values.issubset(set().union(*map(_explicit_values, excerpts))):
            return None
        for claim in _DIRECT_COUNT.finditer(_normalized(_CITATION.sub('', sentence))):
            subject = claim['subject']
            value = f"{claim['number']} {claim['unit']}"
            phrases = re.compile(rf'\b{re.escape(subject)}\s+{_COUNT_VERB}\s+{re.escape(value)}\b')
            if not any(phrases.search(excerpt) for excerpt in evidence):
                return None
        sentences.append(sentence)
    return ''.join(sentences)


def checked_grounded_events(
    events: Iterator[dict[str, Any]], passages: list[dict], refusal: str,
) -> Generator[dict[str, Any], None, bool]:
    """Hold selected-document prose until its quantities can be checked as a whole."""
    fragments: list[str] = []
    for event in events:
        part = event.get('answer')
        if isinstance(part, str) and not event.get('structured'):
            fragments.append(part)
        else:
            yield event
            if event.get('type') == 'error':
                return False
    if fragments:
        answer = grounded_quantities(''.join(fragments), passages)
        yield {'answer': answer if answer is not None else refusal}
        return answer is not None
    return False

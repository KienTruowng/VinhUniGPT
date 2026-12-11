"""Read a bounded CSV or Excel file into self-reported academic course drafts."""

import csv
from collections.abc import Iterator
from io import StringIO
from typing import BinaryIO
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import ValidationError

from docsgpt.core.vinhgpt_academic import AcademicCourse

IMPORT_FIELDS = ('code', 'name', 'credits', 'term', 'year', 'grade', 'score', 'required', 'status')
IMPORT_LIMIT = 256 * 1024
_MAX_COURSES = 250


class GradeImportError(ValueError):
    """Report a spreadsheet row without including the student's original cells."""

    def __init__(self, row: int) -> None:
        """Use zero for a file-level error and one-based numbers for rows."""
        super().__init__('invalid_grade_import')
        self.row = row


def _excel_rows(source: BinaryIO) -> Iterator[tuple[object, ...]]:
    """Read one simple worksheet and reject formulas and oversized archives."""
    with ZipFile(source) as archive:
        members = archive.infolist()
        if len(members) > 128 or sum(member.file_size for member in members) > 4 * 1024 * 1024:
            raise GradeImportError(0)
    source.seek(0)
    workbook = load_workbook(source, read_only=True, data_only=False, keep_links=False)
    try:
        if len(workbook.worksheets) != 1:
            raise GradeImportError(0)
        sheet = workbook.worksheets[0]
        if (sheet.max_row or 0) > _MAX_COURSES + 1 or (sheet.max_column or 0) > len(IMPORT_FIELDS):
            raise GradeImportError(0)
        for index, cells in enumerate(sheet.iter_rows(max_col=len(IMPORT_FIELDS) + 1), start=1):
            if any(cell.data_type in {'f', 'e'} for cell in cells) or cells[-1].value is not None:
                raise GradeImportError(index)
            yield tuple(cell.value for cell in cells[:-1])
    finally:
        workbook.close()


def parse_grade_import(source: BinaryIO, extension: str) -> list[AcademicCourse]:
    """Validate a single file and reject it atomically when one of its rows is invalid."""
    rows = None
    try:
        if extension == '.csv':
            rows = csv.reader(StringIO(source.read(IMPORT_LIMIT + 1).decode('utf-8-sig')), strict=True)
        elif extension == '.xlsx':
            rows = _excel_rows(source)
        else:
            raise GradeImportError(0)
        if tuple(next(rows, ())) != IMPORT_FIELDS:
            raise GradeImportError(1)
        courses = []
        seen = set()
        for index, cells in enumerate(rows, start=2):
            if index > _MAX_COURSES + 1:
                raise GradeImportError(index)
            if not any(cell not in ('', None) for cell in cells):
                continue
            if len(cells) != len(IMPORT_FIELDS):
                raise GradeImportError(index)
            values = {name: cell for name, cell in zip(IMPORT_FIELDS, cells) if cell not in ('', None)}
            try:
                course = AcademicCourse.model_validate(values)
            except ValidationError:
                raise GradeImportError(index) from None
            key = (course.code.casefold(), course.status)
            if key in seen:
                raise GradeImportError(index)
            seen.add(key)
            courses.append(course)
        if not courses:
            raise GradeImportError(0)
        return courses
    except GradeImportError:
        raise
    except (BadZipFile, InvalidFileException, csv.Error, KeyError, ValueError, OSError, SyntaxError):
        raise GradeImportError(0) from None
    finally:
        if extension == '.xlsx' and rows is not None:
            rows.close()

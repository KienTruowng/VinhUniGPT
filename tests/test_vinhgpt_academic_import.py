"""Verify the study planner imports data into a draft without inventing grades."""

from io import BytesIO

import pytest
from openpyxl import Workbook

from docsgpt.core.vinhgpt_academic_import import IMPORT_FIELDS, GradeImportError, parse_grade_import


def test_csv_bom_and_ungraded_course() -> None:
    data = ','.join(IMPORT_FIELDS) + '\nLAW,"Luật, đại cương",3,1,2026,,4.00,true,completed\nBIO,Sinh học,2,1,2026,,,,\n'
    courses = parse_grade_import(BytesIO(data.encode('utf-8-sig')), '.csv')
    assert courses[0].effective_grade() == 'D'
    assert courses[0].name == 'Luật, đại cương'
    assert courses[1].effective_grade() is None


@pytest.mark.parametrize(('rows', 'bad_row'), [
    ('LAW,Luật,0,1,2026,,,,\n', 2),
    ('LAW,Luật,3,1,2026,A,8.5,,\n', 2),
    ('LAW,Luật,3,1,2026,,,,\nlaw,Trùng,2,1,2026,,,,\n', 3),
])
def test_import_rejects_invalid_rows_and_duplicate_courses(rows: str, bad_row: int) -> None:
    with pytest.raises(GradeImportError) as failure:
        parse_grade_import(BytesIO((','.join(IMPORT_FIELDS) + '\n' + rows).encode()), '.csv')
    assert failure.value.row == bad_row


def test_xlsx_values_and_formula_rejection() -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(IMPORT_FIELDS)
    sheet.append(['LAB', 'Thực hành', 4, 2, 2026, 'P', None, False, 'completed'])
    file = BytesIO()
    workbook.save(file)
    file.seek(0)
    assert parse_grade_import(file, '.xlsx')[0].effective_grade() == 'P'
    sheet['G2'] = '=1+1'
    file = BytesIO()
    workbook.save(file)
    file.seek(0)
    with pytest.raises(GradeImportError) as failure:
        parse_grade_import(file, '.xlsx')
    assert failure.value.row == 2


def test_corrupt_excel_returns_a_file_error() -> None:
    with pytest.raises(GradeImportError) as failure:
        parse_grade_import(BytesIO(b'PK\x03\x04invalid'), '.xlsx')
    assert failure.value.row == 0

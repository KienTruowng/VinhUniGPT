import pytest

from docsgpt.agents.university_grounding import grounded_quantities


@pytest.mark.parametrize(
    ('answer', 'excerpt', 'expected'),
    [
        (
            'Sách ở tủ xanh, gồm 8 ngăn (ngăn số 8) [1].',
            'Sách ở tủ xanh, ngăn số 8.',
            'Sách ở tủ xanh (ngăn số 8) [1].',
        ),
        (
            'The blue cabinet has 5 drawers (drawer no. 5) [1].',
            'The item is in the blue cabinet, drawer no. 5.',
            None,
        ),
        ('Tủ gồm tám ngăn [1].', 'Tủ có 8 ngăn.', 'Tủ gồm tám ngăn [1].'),
        ('Kệ có 3 ngăn [1].', 'Tủ gồm 3 ngăn.', None),
        ('Tủ xanh có 3 ngăn [1].', 'Tủ đỏ có 3 ngăn.', None),
        ('Tủ có 8 ngăn [1].', 'Tủ có ít nhất 8 ngăn.', None),
        ('Tủ gồm 8 ngăn [1].', 'Tủ có ngăn số 8.', None),
        ('Hạn nhận hồ sơ là 03/04/2026 [1].', 'Hạn nhận hồ sơ là 03/04/2026.', 'Hạn nhận hồ sơ là 03/04/2026 [1].'),
        ('Hạn là 2026-04-03 [1].', 'Hạn nhận hồ sơ là 03/04/2026.', 'Hạn là 2026-04-03 [1].'),
        ('Hạn là 04/03/2026 [1].', 'Hạn nhận hồ sơ là 03/04/2026.', None),
        ('Khối lượng là 1.5 kg [1].', 'Khối lượng là 1,5 kg.', 'Khối lượng là 1.5 kg [1].'),
        ('Khối lượng là 1,5 kg [1].', 'Khối lượng là 1,5 km.', None),
        ('Thời gian là 17 tuần [1].', 'Thời gian là 15 tuần.', None),
        ('Sách ở ngăn số 8 [1].', 'Sách ở ngăn số 8.', 'Sách ở ngăn số 8 [1].'),
    ],
)
def test_distinguishes_totals_from_ordinal_identifiers(answer, excerpt, expected):
    assert grounded_quantities(answer, [{'text': excerpt}]) == expected


def test_does_not_borrow_count_from_a_different_citation():
    passages = [{'text': 'Tủ xanh có ngăn số 8.'}, {'text': 'Tủ xanh có 8 ngăn.'}]
    assert grounded_quantities('Tủ xanh gồm 8 ngăn [1].', passages) is None
    assert grounded_quantities('Tủ xanh gồm 8 ngăn [2].', passages) == 'Tủ xanh gồm 8 ngăn [2].'

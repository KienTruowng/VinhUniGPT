import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { AnswerToolbar } from '../src/features/chat/answerToolbar';
import { spokenAnswer } from '../src/features/chat/spokenAnswer';

test('shows compact actions with full touch targets and announces the selected vote', async () => {
  const onVote = jest.fn();
  const stop = jest.fn();
  await render(<AnswerToolbar copy={jest.fn()} read={jest.fn()} playback={{ state: 'reading', stop, togglePause: jest.fn() }}
    vote={{ value: 'like', busy: false, onChange: onVote }} />);

  for (const button of screen.getAllByRole('button')) {
    expect(StyleSheet.flatten(button.props.style)).toMatchObject({ width: 44, height: 44 });
  }
  const selected = screen.getByRole('button', { name: 'Bỏ đánh giá hữu ích', selected: true });
  await fireEvent.press(selected);
  expect(onVote).toHaveBeenLastCalledWith(null);
  await fireEvent.press(screen.getByRole('button', { name: 'Chưa hữu ích' }));
  expect(onVote).toHaveBeenLastCalledWith('dislike');
  await fireEvent.press(screen.getByRole('button', { name: 'Dừng đọc' }));
  expect(stop).toHaveBeenCalledTimes(1);
});

test('only offers protected actions when the caller has supplied them', async () => {
  await render(<AnswerToolbar read={jest.fn()} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Đọc to' })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Sao chép' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tùy chọn câu trả lời' })).toBeNull();
});

test('keeps both voting buttons disabled while a write is in progress', async () => {
  const onChange = jest.fn();
  await render(<AnswerToolbar read={jest.fn()}
    vote={{ value: 'dislike', busy: true, onChange }} />);
  const selected = screen.getByRole('button', { name: 'Bỏ đánh giá chưa hữu ích', disabled: true });
  await fireEvent.press(selected);
  expect(screen.getByRole('button', { name: 'Hữu ích', disabled: true })).toBeDefined();
  expect(onChange).not.toHaveBeenCalled();
});

test('speaks Vietnamese prose without Markdown punctuation, links or citations', () => {
  const answer = [
    '# Điều 9',
    '',
    '> **Sinh viên** đọc [quy chế](https://example.invalid/path) và nộp `đơn` [12].',
    '',
    '- Học phí: 7 + 8 = 15.',
    '',
    '```js',
    'const noise = "**";',
    '```',
  ].join('\n');
  expect(spokenAnswer(answer)).toBe('Điều 9 Sinh viên đọc quy chế và nộp đơn. Học phí: 7 + 8 = 15.');
});

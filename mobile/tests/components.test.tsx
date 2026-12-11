import { fireEvent, render, screen } from '@testing-library/react-native';
import { WorkspaceProvider, useWorkspace } from '../src/state/workspace';
import { Button, Label, State } from '../src/ui/primitives';
import { ThemeProvider } from '../src/ui/theme';

test('an unavailable action is disabled through accessibility state', async () => {
  const action = jest.fn();
  await render(<ThemeProvider><Button title="Gemini" disabled onPress={action} /></ThemeProvider>);
  const button = screen.getByRole('button', { name: 'Gemini' });
  expect(button).toBeDisabled();
  await fireEvent.press(button);
  expect(action).not.toHaveBeenCalled();
});

test('connection errors expose an actionable retry button', async () => {
  const retry = jest.fn();
  await render(<ThemeProvider><State error="Không thể kết nối." retry={retry} /></ThemeProvider>);
  expect(screen.getByRole('alert')).toHaveTextContent('Không thể kết nối.');
  await fireEvent.press(screen.getByRole('button', { name: 'Thử lại' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

test('a new conversation clears selected documents without changing explicit document selection', async () => {
  function Actions() {
    const workspace = useWorkspace();
    return <>
      <Label>{workspace.selected.length} nguồn</Label>
      <Button title="Chọn nguồn" onPress={() => workspace.toggle({
        id: 'qa-fixture', name: 'Tài liệu thử', scope: 'public', status: 'ready', metadata: {}, pdfs: [],
      })} />
      <Button title="Mở hội thoại" onPress={() => workspace.open('existing-chat')} />
      <Button title="Chat mới" onPress={workspace.startChat} />
    </>;
  }

  await render(<ThemeProvider><WorkspaceProvider><Actions /></WorkspaceProvider></ThemeProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Chọn nguồn' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Mở hội thoại' }));
  expect(screen.getByText('1 nguồn')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat mới' }));
  expect(screen.getByText('0 nguồn')).toBeVisible();
});

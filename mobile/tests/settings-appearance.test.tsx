import { fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { useColorScheme } from 'react-native';
import { Label } from '../src/ui/primitives';
import { SettingsAppearance } from '../src/ui/settingsAppearance';
import { ThemeProvider, useTheme } from '../src/ui/theme';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ default: jest.fn(), __esModule: true }));

function Harness() {
  const { dark, ready } = useTheme();
  return ready ? <><Label>{dark ? 'Nền tối' : 'Nền sáng'}</Label><SettingsAppearance /></> : null;
}

beforeEach(() => {
  jest.mocked(useColorScheme).mockReturnValue('light');
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue();
  jest.clearAllMocks();
});

test('remembers manual dark when system is enabled and disabled after relaunch', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue('dark');
  const first = await render(<ThemeProvider><Harness /></ThemeProvider>);
  expect(screen.getByText('Nền tối')).toBeDefined();
  expect(screen.getByRole('switch', { name: 'Chế độ tối', checked: true })).toBeDefined();
  await fireEvent(screen.getByRole('switch', { name: 'Theo hệ thống' }), 'valueChange', true);
  expect(screen.getByText('Nền sáng')).toBeDefined();
  expect(screen.getByRole('switch', { name: 'Chế độ tối', disabled: true })).toBeDefined();
  const stored = jest.mocked(SecureStore.setItemAsync).mock.lastCall?.[1] ?? null;
  await first.unmount();

  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(stored);
  const second = await render(<ThemeProvider><Harness /></ThemeProvider>);
  expect(screen.getByRole('switch', { name: 'Theo hệ thống', checked: true })).toBeDefined();
  jest.mocked(useColorScheme).mockReturnValue('dark');
  await second.rerender(<ThemeProvider><Harness /></ThemeProvider>);
  expect(screen.getByText('Nền tối')).toBeDefined();
  jest.mocked(useColorScheme).mockReturnValue('light');
  await second.rerender(<ThemeProvider><Harness /></ThemeProvider>);
  expect(screen.getByText('Nền sáng')).toBeDefined();
  await fireEvent(screen.getByRole('switch', { name: 'Theo hệ thống' }), 'valueChange', false);
  expect(screen.getByText('Nền tối')).toBeDefined();
});

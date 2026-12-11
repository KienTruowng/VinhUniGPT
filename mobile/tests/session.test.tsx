import { fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text, TextInput } from 'react-native';
import { SessionProvider, useInterfaceText, useSession } from '../src/auth/session';

const mockFetch = jest.fn();
const mockReadSession = jest.fn();
const mockSaveSession = jest.fn().mockResolvedValue(undefined);

jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockReadSession(...args),
  setItemAsync: (...args: unknown[]) => mockSaveSession(...args),
}));

function SessionScreen() {
  const { profile, pending, refresh, changePresentationPreference } = useSession();
  const t = useInterfaceText();
  if (pending) return <Text>Loading</Text>;
  return <>
    <Pressable accessibilityRole="button" onPress={() => void refresh()}><Text>Refresh</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => void changePresentationPreference({ ui_language: 'en' })}><Text>English</Text></Pressable>
    {profile?.in_app_notifications !== undefined ? <Pressable accessibilityRole="switch"
      accessibilityState={{ checked: profile.in_app_notifications }}
      onPress={() => void changePresentationPreference({ in_app_notifications: !profile.in_app_notifications })}>
      <Text>In-app notifications</Text>
    </Pressable> : null}
    {profile ? <Text>{t('Cài đặt', 'Settings')}</Text> : null}
    {profile ? <TextInput accessibilityLabel="Draft" defaultValue="Existing draft" /> : <Text>Sign in</Text>}
  </>;
}

const authenticated = {
  ok: true,
  json: async () => ({ name: 'QA', university_role: 'student' }),
};
const unauthorized = { ok: false, status: 401, headers: new Headers() };

beforeEach(() => {
  mockFetch.mockReset();
  mockSaveSession.mockClear();
  mockReadSession.mockResolvedValue(JSON.stringify({ endpoint: 'https://pilot.example', token: 'qa-session' }));
});

const refresh = () => fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));

test('retains a confirmed session and draft while offline, then clears on revocation', async () => {
  mockFetch.mockResolvedValueOnce(authenticated)
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(authenticated)
    .mockResolvedValueOnce(unauthorized);
  await render(<SessionProvider><SessionScreen /></SessionProvider>);
  await fireEvent.changeText(await screen.findByLabelText('Draft'), 'Unsaved QA message');
  await refresh();
  expect(screen.getByLabelText('Draft')).toHaveDisplayValue('Unsaved QA message');
  await refresh();
  expect(screen.getByLabelText('Draft')).toHaveDisplayValue('Unsaved QA message');
  await refresh();
  expect(await screen.findByText('Sign in')).toBeVisible();
  expect(mockSaveSession).toHaveBeenCalledWith('vinhunigpt.session.v1', JSON.stringify({ endpoint: 'https://pilot.example' }), expect.anything());
});

test('requires a live profile after an offline cold launch', async () => {
  mockFetch.mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(authenticated);
  await render(<SessionProvider><SessionScreen /></SessionProvider>);
  expect(await screen.findByText('Sign in')).toBeVisible();
  expect(screen.queryByLabelText('Draft')).toBeNull();
  await refresh();
  expect(await screen.findByLabelText('Draft')).toBeVisible();
});

test('saves the interface language to the account and applies a newer server preference on refresh', async () => {
  mockFetch.mockResolvedValueOnce({ ...authenticated, json: async () => ({ university_role: 'student', ui_language: null }) })
    .mockResolvedValueOnce(authenticated)
    .mockResolvedValueOnce({ ...authenticated, json: async () => ({ university_role: 'student', ui_language: 'vi' }) });
  await render(<SessionProvider><SessionScreen /></SessionProvider>);
  expect(await screen.findByText('Cài đặt')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'English' }));
  expect(await screen.findByText('Settings')).toBeVisible();
  expect(mockFetch).toHaveBeenLastCalledWith('https://pilot.example/api/user/preferences',
    expect.objectContaining({ method: 'PUT', body: '{"ui_language":"en"}' }));
  await refresh();
  expect(await screen.findByText('Cài đặt')).toBeVisible();
});

test('uses the account notification setting without changing the interface language', async () => {
  const profile = { university_role: 'student', ui_language: 'en', in_app_notifications: true };
  mockFetch.mockResolvedValueOnce({ ...authenticated, json: async () => profile })
    .mockResolvedValueOnce(authenticated)
    .mockResolvedValueOnce({ ...authenticated, json: async () => profile });
  await render(<SessionProvider><SessionScreen /></SessionProvider>);
  const toggle = () => screen.getByRole('switch', { name: 'In-app notifications' });
  await screen.findByRole('switch', { name: 'In-app notifications', checked: true });
  await fireEvent.press(toggle());
  await screen.findByRole('switch', { name: 'In-app notifications', checked: false });
  expect(mockFetch).toHaveBeenLastCalledWith('https://pilot.example/api/user/preferences',
    expect.objectContaining({ method: 'PUT', body: '{"in_app_notifications":false}' }));
  expect(screen.getByText('Settings')).toBeVisible();
  await refresh();
  await screen.findByRole('switch', { name: 'In-app notifications', checked: true });
});

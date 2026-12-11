import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiClient, ApiError, messageOf } from '../api/client';
import { normalizeEndpoint } from '../api/endpoint';
import type { InterfaceLanguage, Profile } from '../api/types';

type Record = { endpoint: string; token?: string };
type PresentationPreference = { ui_language: InterfaceLanguage } | { in_app_notifications: boolean };
type Session = {
  api: ApiClient; profile?: Profile; endpoint: string; pending: boolean; error?: string;
  epoch: number; fixedEndpoint: boolean;
  signIn: (endpoint: string, username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>; refresh: () => Promise<void>;
  changePresentationPreference: (preference: PresentationPreference) => Promise<void>;
};
const KEY = 'vinhunigpt.session.v1';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const Context = createContext<Session | null>(null);

function deploymentEndpoint() {
  const configured = Constants.expoConfig?.extra?.apiUrl;
  return typeof configured === 'string' && configured ? normalizeEndpoint(configured, __DEV__) : '';
}

export async function checkServer(input: string, allowLoopback = __DEV__) {
  const endpoint = normalizeEndpoint(input, allowLoopback);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    await new ApiClient(endpoint).json('/api/user/me', { signal: controller.signal });
  } catch (failure) {
    if (!(failure instanceof ApiError && failure.status === 401)) {
      if (controller.signal.aborted) throw new Error('Máy chủ phản hồi quá chậm.');
      throw failure;
    }
  } finally { clearTimeout(timer); }
  return endpoint;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const fixedEndpoint = deploymentEndpoint();
  const current = useRef<Record>({ endpoint: fixedEndpoint });
  const generation = useRef(0);
  const presentationVersion = useRef(0);
  const saved = useRef<Promise<unknown>>(Promise.resolve());
  const [record, setRecord] = useState<Record>({ endpoint: fixedEndpoint });
  const [profile, setProfile] = useState<Profile>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string>();
  const [epoch, setEpoch] = useState(0);

  const write = useCallback((next: Record) => {
    const operation = saved.current.catch(() => undefined).then(() =>
      SecureStore.setItemAsync(KEY, JSON.stringify(next), secureOptions));
    saved.current = operation;
    return operation;
  }, []);

  const clear = useCallback((previous: Record, text?: string) => {
    if (current.current !== previous) return Promise.resolve();
    generation.current++;
    const next = { endpoint: previous.endpoint };
    current.current = next;
    setRecord(next);
    setProfile(undefined);
    setEpoch(value => value + 1);
    setError(text);
    setPending(false);
    return write(next);
  }, [write]);

  const apiFor = useCallback((value: Record) => new ApiClient(value.endpoint, value.token, () => {
    void clear(value, 'Phiên đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.').catch(() => undefined);
  }), [clear]);

  const refresh = useCallback(async () => {
    const value = current.current;
    const version = presentationVersion.current;
    if (!value.token) return;
    try {
      const person = await apiFor(value).json<Profile>('/api/user/me');
      if (current.current === value) {
        if (!person.university_role) { await clear(value, 'Tài khoản chưa có vai trò VinhUniGPT.'); return; }
        setProfile(previous => version === presentationVersion.current ? person
          : { ...person, ui_language: previous?.ui_language, in_app_notifications: previous?.in_app_notifications });
        setError(undefined);
      }
    } catch (failure) {
      if (current.current === value && !(failure instanceof ApiError && failure.status === 401)) {
        // A temporary outage during foreground refresh must not unmount the chat or discard a draft.
        // Cold starts still have no profile, and a server refusal still removes protected screens.
        if (failure instanceof ApiError && failure.status < 500 && failure.status !== 429) {
          setProfile(undefined);
        }
        setError(messageOf(failure));
      }
    }
  }, [apiFor, clear]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = await SecureStore.getItemAsync(KEY, secureOptions);
        if (cancelled || !stored) return;
        const value = JSON.parse(stored) as Record;
        const endpoint = value.endpoint ? normalizeEndpoint(value.endpoint, __DEV__) : fixedEndpoint;
        const match = !fixedEndpoint || fixedEndpoint === endpoint;
        const next = { endpoint: fixedEndpoint || endpoint, token: match ? value.token : undefined };
        current.current = next;
        setRecord(next);
        if (!match) await write(next);
        if (next.token) await refresh();
      } catch {
        if (!cancelled) setError('Không thể khôi phục phiên trên thiết bị.');
      } finally {
        if (!cancelled) setPending(false);
      }
    })();
    return () => { cancelled = true; };
  }, [fixedEndpoint, refresh, write]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => listener.remove();
  }, [refresh]);

  const signIn = useCallback(async (input: string, username: string, password: string) => {
    const attempt = ++generation.current;
    const endpoint = await checkServer(fixedEndpoint || input);
    if (attempt !== generation.current) return;
    const login = await new ApiClient(endpoint).json<{ token: string }>('/api/auth/local/login', {
      method: 'POST', body: { username: username.trim(), password },
    });
    if (typeof login.token !== 'string' || !login.token) throw new Error('Máy chủ không cấp phiên hợp lệ.');
    const next = { endpoint, token: login.token };
    const client = new ApiClient(endpoint, login.token);
    try {
      const person = await client.json<Profile>('/api/user/me');
      if (!person.university_role) throw new Error('Tài khoản chưa có vai trò VinhUniGPT.');
      if (attempt !== generation.current) return;
      await write(next);
      if (attempt !== generation.current) return;
      current.current = next;
      setRecord(next);
      setProfile(person);
      setError(undefined);
      setEpoch(value => value + 1);
    } catch (failure) {
      void client.json('/api/auth/local/logout', { method: 'POST' }).catch(() => undefined);
      throw failure;
    }
  }, [fixedEndpoint, write]);

  const signOut = useCallback(async () => {
    const value = current.current;
    const erased = clear(value).catch(() => {
      setError('Không thể xóa thông tin phiên trên thiết bị.');
    });
    if (!value.token) { await erased; return; }
    try {
      await new ApiClient(value.endpoint, value.token).json('/api/auth/local/logout', { method: 'POST' });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) return;
      if (current.current.endpoint === value.endpoint && !current.current.token) {
        setError('Đã thoát trên iPhone. Máy chủ chưa xác nhận thu hồi phiên.');
      }
    } finally { await erased; }
  }, [clear]);

  const changePresentationPreference = useCallback(async (preference: PresentationPreference) => {
    const value = current.current;
    await apiFor(value).json('/api/user/preferences', { method: 'PUT', body: preference });
    if (current.current === value) {
      presentationVersion.current++;
      setProfile(person => person ? { ...person, ...preference } : person);
    }
  }, [apiFor]);

  // The constructor only captures the callback. It runs after a network 401.
  // eslint-disable-next-line react-hooks/refs
  const api = useMemo(() => apiFor(record), [apiFor, record]);
  return <Context.Provider value={{ api, profile, endpoint: record.endpoint, pending, error, epoch,
    fixedEndpoint: !!fixedEndpoint, signIn, signOut, refresh, changePresentationPreference }}>{children}</Context.Provider>;
}

export function useSession() {
  const session = useContext(Context);
  if (!session) throw new Error('SessionProvider is required.');
  return session;
}

const vietnamese = (text: string, _english: string) => text;
const english = (_vietnamese: string, text: string) => text;

export function useInterfaceText() {
  return useContext(Context)?.profile?.ui_language === 'en' ? english : vietnamese;
}

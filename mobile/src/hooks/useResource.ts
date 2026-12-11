import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { messageOf } from '../api/client';
import { useSession } from '../auth/session';

/** Revalidate access on focus and discard data from failed or obsolete requests. */
export function useResource<T>(path: string | null, refreshVersion = 0) {
  const { api } = useSession();
  const [state, setState] = useState<{ key?: string; data?: T; error?: string; busy: boolean }>({ busy: true });
  const [version, setVersion] = useState(0);
  useFocusEffect(useCallback(() => {
    if (!path) return;
    const controller = new AbortController();
    setState({ key: path, busy: true });
    void api.json<T>(path, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setState({ key: path, data, busy: false }); },
      error => { if (!controller.signal.aborted) setState({ key: path, error: messageOf(error), busy: false }); },
    );
    return () => { controller.abort(); setState({ busy: true }); };
  // Refresh replaces an in-flight read even when its URL is unchanged.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, path, version, refreshVersion]));
  return { ...(path && state.key === path ? state : { busy: !!path }),
    reload: () => setVersion(value => value + 1) };
}

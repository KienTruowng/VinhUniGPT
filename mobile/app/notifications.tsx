import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { messageOf } from '../src/api/client';
import { useInterfaceText, useSession } from '../src/auth/session';
import { Card, Heading, Label, Screen, State } from '../src/ui/primitives';

const labels: Record<string, readonly [string, string]> = {
  'source.ingest.progress': ['Đang xử lý tài liệu', 'Processing document'],
  'source.ingest.ready': ['Tài liệu đã sẵn sàng', 'Document ready'],
  'source.ingest.completed': ['Tài liệu đã xử lý xong', 'Document processing complete'],
  'source.ingest.failed': ['Xử lý tài liệu gặp lỗi', 'Document processing failed'],
};

export default function Notifications() {
  const { api, profile } = useSession();
  const t = useInterfaceText();
  const [events, setEvents] = useState<{ key: string; text: readonly [string, string] }[]>([]);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string>();
  const counter = useRef(0);
  const enabled = profile?.in_app_notifications !== false;
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError(undefined);
    void api.stream('/api/events', { signal: controller.signal }, event => {
      const text = labels[event.type];
      if (!text) return;
      const payload = event.payload as { source_id?: string; task_id?: string } | undefined;
      const key = payload?.task_id || payload?.source_id || String(++counter.current);
      setEvents(current => [{ key, text }, ...current.filter(item => item.key !== key)].slice(0, 40));
    }, false).then(() => {
      if (!controller.signal.aborted) setError(t('Kênh thông báo đã đóng.', 'The notification stream closed.'));
    }).catch(failure => {
      if (!controller.signal.aborted) setError(messageOf(failure));
    });
    return () => controller.abort();
  // Refresh opens a new subscription without carrying backlog across sessions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, enabled, t, version]));
  if (!enabled) return <Screen>
    <Heading>{t('Thông báo', 'Notifications')}</Heading>
    <State empty={t('Thông báo trong ứng dụng đang tắt.', 'In-app notifications are off.')} />
  </Screen>;
  return <Screen refresh={() => setVersion(value => value + 1)}>
    <Heading subtitle={t('Tiến trình mới khi màn hình đang mở', 'Progress updates while this screen is open')}>{t('Thông báo', 'Notifications')}</Heading>
    <State error={error} retry={() => setVersion(value => value + 1)} empty={!events.length ? t('Chưa có thông báo xử lý.', 'No processing updates yet.') : undefined} />
    {events.map(item => <Card key={item.key}><Label>{t(...item.text)}</Label></Card>)}
  </Screen>;
}

import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { encode, messageOf } from '../../src/api/client';
import type { Conversation } from '../../src/api/types';
import { useInterfaceText, useSession } from '../../src/auth/session';
import { DrawerRow } from '../../src/features/chat/drawer';
import { useResource } from '../../src/hooks/useResource';
import { useWorkspace } from '../../src/state/workspace';
import { Button, Field, Heading, IconButton, Label, Screen, State, styles } from '../../src/ui/primitives';
import { useTheme } from '../../src/ui/theme';

function groupConversations(items: Conversation[], t: ReturnType<typeof useInterfaceText>) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const todayKey = today.toDateString();
  const yesterdayKey = yesterday.toDateString();
  const groups = new Map<string, Conversation[]>();
  for (const item of items) {
    const day = new Date(item.date).toDateString();
    const label = day === todayKey ? t('Hôm nay', 'Today') : day === yesterdayKey ? t('Hôm qua', 'Yesterday') : t('Trước đó', 'Earlier');
    const group = groups.get(label);
    if (group) group.push(item);
    else groups.set(label, [item]);
  }
  return groups;
}

export default function History() {
  const router = useRouter();
  const { api } = useSession();
  const t = useInterfaceText();
  const { colors } = useTheme();
  const workspace = useWorkspace();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [cursors, setCursors] = useState<Conversation[]>([]);
  const [editing, setEditing] = useState<Conversation>();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const cursor = cursors.at(-1);
  const page = useResource<Conversation[]>(query ? `/api/search_conversations?q=${encode(query)}&limit=30`
    : `/api/get_conversations?limit=30${cursor ? `&before=${encode(cursor.date)}&before_id=${encode(cursor.id)}` : ''}`);
  async function update(id: string, name?: string) {
    setBusy(true);
    setError(undefined);
    try {
      if (name !== undefined) await api.json('/api/update_conversation_name', { method: 'POST', body: { id, name } });
      else {
        await api.json(`/api/delete_conversation?id=${encode(id)}`, { method: 'POST', body: {} });
        workspace.open();
      }
      setEditing(undefined);
      page.reload();
    } catch (failure) { setError(messageOf(failure)); }
    finally { setBusy(false); }
  }
  function submitSearch() { setQuery(search.trim()); setCursors([]); }

  function showActions(item: Conversation) {
    Alert.alert(item.name || t('Hội thoại', 'Conversation'), undefined, [
      { text: t('Hủy', 'Cancel'), style: 'cancel' },
      { text: t('Đổi tên', 'Rename'), onPress: () => { setEditing(item); setTitle(item.name); } },
      { text: t('Xóa', 'Delete'), style: 'destructive', onPress: () => Alert.alert(t('Xóa hội thoại?', 'Delete conversation?'),
        t('Hội thoại sẽ bị xóa trên Web và iPhone.', 'This conversation will be deleted on Web and iPhone.'),
        [{ text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Xóa', 'Delete'), style: 'destructive', onPress: () => void update(item.id) }]) },
    ]);
  }

  return <Screen underHeader refresh={page.reload}>
    <Heading subtitle={t('Hội thoại đồng bộ với Web', 'Conversations sync with the website')}>{t('Lịch sử', 'History')}</Heading>
    <View style={local.search}>
      <View style={styles.flex}>
        <Field label={t('Tìm hội thoại', 'Find conversations')} value={search} onChangeText={setSearch} returnKeyType="search"
          onSubmitEditing={submitSearch} maxLength={160} />
      </View>
      <IconButton icon="search" title={t('Tìm kiếm', 'Search')} onPress={submitSearch} />
    </View>
    <State busy={page.busy} error={page.error ?? error} retry={page.reload} empty={!page.data?.length ? t('Chưa có hội thoại phù hợp.', 'No matching conversations.') : undefined} />
    {[...groupConversations(page.data ?? [], t)].map(([label, items]) => <View key={label} style={local.group}>
      <Label role="header" quiet>{label}</Label>
      {items.map(item => editing?.id === item.id ? <View key={item.id} style={local.group}>
        <Field label={t('Tên hội thoại', 'Conversation name')} value={title} onChangeText={setTitle} maxLength={150} />
        <View style={styles.row}>
          <Button title={t('Lưu', 'Save')} disabled={busy || !title.trim()} onPress={() => void update(item.id, title.trim())} />
          <Button title={t('Hủy', 'Cancel')} disabled={busy} onPress={() => setEditing(undefined)} />
        </View>
      </View> : <View key={item.id} style={[local.conversation, { borderColor: colors.border }]}>
        <View style={styles.flex}>
          <DrawerRow label={item.name || t('Hội thoại', 'Conversation')} onPress={() => { workspace.open(item.id); router.navigate('/chat'); }} />
        </View>
        <IconButton icon="more" title={t(`Tùy chọn cho ${item.name || 'hội thoại'}`, `Options for ${item.name || 'conversation'}`)} disabled={busy} onPress={() => showActions(item)} />
      </View>)}
    </View>)}
    {!query ? <View style={styles.row}>
      {cursors.length ? <Button title={t('Trang trước', 'Previous page')} onPress={() => setCursors(value => value.slice(0, -1))} /> : null}
      {page.data?.length === 30 ? <Button title={t('Trang sau', 'Next page')} onPress={() => setCursors(value => [...value, page.data![29]!])} /> : null}
    </View> : null}
  </Screen>;
}

const local = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  group: { gap: 6 },
  conversation: { flexDirection: 'row', gap: 4, alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
});

import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { encode } from '../../src/api/client';
import type { Catalog, Scope, Status } from '../../src/api/types';
import { useInterfaceText, useSession } from '../../src/auth/session';
import { englishScopes, englishStatuses, libraryPath, scopes, statuses } from '../../src/features/files/catalog';
import { RegulationTools } from '../../src/features/files/regulationTools';
import { useResource } from '../../src/hooks/useResource';
import { useWorkspace } from '../../src/state/workspace';
import { Button, Card, Field, Heading, Label, Screen, State, styles } from '../../src/ui/primitives';

export default function LibraryRoute() {
  const { scope } = useLocalSearchParams<{ scope?: string }>();
  const personal = scope === 'personal';
  return <Library key={personal ? 'personal' : 'catalog'} initialScope={personal ? 'personal' : undefined} />;
}

function Library({ initialScope }: { initialScope?: Scope }) {
  const router = useRouter();
  const { profile } = useSession();
  const t = useInterfaceText();
  const workspace = useWorkspace();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [filters, setFilters] = useState({ search: '', kind: '' });
  const [scope, setScope] = useState<Scope | undefined>(initialScope);
  const [showFilters, setShowFilters] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [offset, setOffset] = useState(0);
  const page = useResource<Catalog>(`${libraryPath}?limit=20&offset=${offset}&q=${encode(filters.search)}&document_type=${encode(filters.kind)}` +
    (scope ? `&scope=${scope}` : '') + (status ? `&status=${status}` : ''));
  const staff = profile?.university_role === 'staff';
  const admin = profile?.university_role === 'admin';
  function filter() { setFilters({ search: search.trim(), kind: kind.trim() }); setOffset(0); }
  return <Screen underHeader refresh={page.reload} refreshing={page.busy && !!page.data}>
    <Heading subtitle={t('Tra cứu và chọn tài liệu để hỏi đáp', 'Find and select documents for your questions')}>{t('Kho tri thức', 'Knowledge library')}</Heading>
    <View style={styles.row}>
      {staff || admin ? <Button title={t('Thêm tài liệu', 'Add document')} primary onPress={() => router.push('/upload')} /> : null}
      {staff ? <Button title={t('Đề nghị công bố', 'Publication requests')} onPress={() => router.push('/proposals')} /> : null}
      {workspace.selected.length ? <Button title={t(`Chat với ${workspace.selected.length} nguồn`, `Chat with ${workspace.selected.length} selected`)} onPress={() => router.navigate('/chat')} /> : null}
    </View>
    {workspace.selected.length ? <Button title={t('Bỏ tất cả nguồn đã chọn', 'Clear selected sources')} onPress={workspace.clear} /> : null}
    <RegulationTools selected={workspace.selected} />
    <Card>
      <Field label={t('Tìm tên hoặc số hiệu', 'Search by title or reference number')} value={search} onChangeText={setSearch} onSubmitEditing={filter} maxLength={150} />
      <View style={styles.row}>
        <Button title={t('Tìm kiếm', 'Search')} onPress={filter} />
        <Button title={showFilters ? t('Ẩn bộ lọc', 'Hide filters') : t('Bộ lọc', 'Filters')} selected={showFilters} onPress={() => setShowFilters(!showFilters)} />
      </View>
      {showFilters ? <>
      <Field label={t('Loại văn bản', 'Document type')} placeholder={t('Ví dụ: Quyết định', 'For example, Quyết định')} value={kind} onChangeText={setKind} onSubmitEditing={filter} maxLength={100} />
      <View style={styles.row}>
        <Button title={t('Mọi phạm vi', 'All scopes')} selected={!scope} onPress={() => { setScope(undefined); setOffset(0); }} />
        {(Object.keys(scopes) as Scope[]).filter(item => item === 'personal' || item === 'public' ||
          (staff && item === 'staff_only') || admin).map(item =>
          <Button key={item} title={t(scopes[item], englishScopes[item])} selected={scope === item} onPress={() => { setScope(item); setOffset(0); }} />)}
      </View>
      <View style={styles.row}>
        <Button title={t('Mọi trạng thái', 'All statuses')} selected={!status} onPress={() => { setStatus(undefined); setOffset(0); }} />
        {(Object.keys(statuses) as Status[]).map(item => <Button key={item} title={t(statuses[item], englishStatuses[item])} selected={item === status}
          onPress={() => { setStatus(item); setOffset(0); }} />)}
      </View>
      </> : null}
    </Card>
    <State busy={page.busy} error={page.error} retry={page.reload} empty={!page.data?.sources.length ? t('Không tìm thấy tài liệu.', 'No documents found.') : undefined} />
    {page.data?.sources.map(source => {
      const selected = workspace.selected.some(item => item.id === source.id);
      return <Card key={source.id}>
        <Label role="header">{source.name}</Label>
        <Label quiet>{[source.metadata.number, source.metadata.document_type, t(scopes[source.scope], englishScopes[source.scope]),
          t(statuses[source.status], englishStatuses[source.status])].filter(Boolean).join(' · ')}</Label>
        <View style={styles.row}>
          <Button title={t('Chi tiết', 'Details')} onPress={() => router.push({ pathname: '/document', params: { id: source.id, title: source.name } })} />
          <Button title={selected ? t('Bỏ chọn', 'Deselect') : t('Chọn nguồn', 'Select source')} selected={selected}
            disabled={source.status !== 'ready' || (!selected && workspace.selected.length >= 10)} onPress={() => workspace.toggle(source)} />
        </View>
      </Card>;
    })}
    <View style={styles.row}>
      {offset > 0 ? <Button title={t('Trang trước', 'Previous page')} onPress={() => setOffset(value => Math.max(0, value - 20))} /> : null}
      {page.data?.has_more ? <Button title={t('Trang sau', 'Next page')} onPress={() => setOffset(value => value + 20)} /> : null}
    </View>
  </Screen>;
}

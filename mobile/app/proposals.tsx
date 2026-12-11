import { useState } from 'react';
import { Alert, View } from 'react-native';
import { encode, messageOf } from '../src/api/client';
import type { LibraryMetadata, Proposal } from '../src/api/types';
import { useInterfaceText, useSession } from '../src/auth/session';
import { englishScopes, scopes } from '../src/features/files/catalog';
import { Originals } from '../src/features/files/original';
import { MetadataForm } from '../src/features/files/metadata';
import { useResource } from '../src/hooks/useResource';
import { Button, Card, Field, Heading, Label, Screen, State, styles } from '../src/ui/primitives';

const statuses: Record<string, readonly [string, string]> = {
  pending: ['Chờ duyệt', 'Pending'], approved: ['Đã công bố', 'Published'], rejected: ['Từ chối', 'Rejected'],
  withdrawn: ['Đã rút', 'Withdrawn'], unpublished: ['Đã thu hồi công bố', 'Unpublished'],
};

export default function Proposals() {
  const { api, profile } = useSession();
  const t = useInterfaceText();
  const review = profile?.university_role === 'admin';
  const staff = profile?.university_role === 'staff';
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<string>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const endpoint = review ? '/api/vinhgpt/admin/library/proposals' : '/api/vinhgpt/library/proposals';
  const page = useResource<{ proposals: Proposal[]; has_more: boolean }>(
    review || staff ? `${endpoint}?offset=${offset}${review ? '&status=pending' : ''}` : null);
  async function update(item: Proposal, action: 'approve' | 'reject' | 'withdraw', metadata?: LibraryMetadata) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await api.json(`${endpoint}/${encode(item.source_id)}`, action === 'withdraw' ? { method: 'DELETE' }
        : { method: 'PUT', body: { action, note, metadata } });
      setEditing(undefined);
      setNote('');
      setNotice(t('Đã cập nhật đề nghị công bố.', 'Publication request updated.'));
      page.reload();
    } catch (failure) { setNotice(messageOf(failure)); }
    finally { setBusy(false); }
  }
  function confirm(item: Proposal, action: 'approve' | 'reject' | 'withdraw', metadata?: LibraryMetadata) {
    const label = { approve: t('Công bố', 'Publish'), reject: t('Từ chối', 'Reject'), withdraw: t('Rút đề nghị', 'Withdraw request') }[action];
    Alert.alert(t(`${label} tài liệu?`, `${label}?`), item.name, [{ text: t('Hủy', 'Cancel'), style: 'cancel' },
      { text: label, style: action === 'approve' ? 'default' : 'destructive', onPress: () => void update(item, action, metadata) }]);
  }
  return <Screen refresh={page.reload}>
    <Heading>{review ? t('Duyệt công bố', 'Review publication') : t('Đề nghị của tôi', 'My requests')}</Heading>
    <State busy={page.busy} error={page.error ?? (!review && !staff ? t('Bạn không có quyền xem đề nghị.', 'You do not have access to publication requests.') : undefined)}
      retry={page.reload} empty={!page.data?.proposals.length ? t('Không có đề nghị phù hợp.', 'No matching requests.') : undefined} />
    {page.data?.proposals.map(item => <Card key={item.source_id}>
      <Label role="header">{item.name}</Label>
      <Label quiet>{t(...(statuses[item.status] ?? [item.status, item.status]))} · {t(scopes[item.scope], englishScopes[item.scope])}</Label>
      {item.author_note ? <Label>{item.author_note}</Label> : null}
      {item.review_note ? <Label>{item.review_note}</Label> : null}
      {review && item.status === 'pending' ? <>
        <Originals id={item.source_id} files={[...(item.pdfs ?? []),
          ...(item.word_files ?? []).map(file => ({ ...file, kind: 'docx' as const }))]} reviewer onAccessError={page.reload} />
        {editing === item.source_id ? <>
          <Field label={t('Ghi chú xét duyệt', 'Review note')} value={note} onChangeText={setNote} maxLength={2000} multiline />
          <Label quiet>{t('Kiểm tra thông tin do người gửi đề xuất trước khi công bố.', 'Review the submitted details before publishing.')}</Label>
          <MetadataForm initial={item.draft_metadata ?? {}} busy={busy} submit={t('Công bố', 'Publish')}
            onSubmit={metadata => confirm(item, 'approve', metadata)} />
          <View style={styles.row}>
            <Button title={t('Từ chối', 'Reject')} danger disabled={busy} onPress={() => confirm(item, 'reject')} />
            <Button title={t('Đóng', 'Close')} onPress={() => setEditing(undefined)} />
          </View>
        </> : <Button title={t('Xét duyệt', 'Review')} onPress={() => { setEditing(item.source_id); setNote(''); }} />}
      </> : null}
      {staff && item.status === 'pending' ? <Button title={t('Rút đề nghị', 'Withdraw request')} danger disabled={busy} onPress={() => confirm(item, 'withdraw')} /> : null}
    </Card>)}
    {notice ? <Label role="alert">{notice}</Label> : null}
    <View style={styles.row}>
      {offset ? <Button title={t('Trang trước', 'Previous page')} onPress={() => setOffset(value => Math.max(0, value - 25))} /> : null}
      {page.data?.has_more ? <Button title={t('Trang sau', 'Next page')} onPress={() => setOffset(value => value + 25)} /> : null}
    </View>
  </Screen>;
}

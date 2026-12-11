import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { setStringAsync } from 'expo-clipboard';
import { useCallback, useState } from 'react';
import { Alert, View } from 'react-native';
import { encode, messageOf } from '../src/api/client';
import type { LibraryMetadata, Original, Source } from '../src/api/types';
import { useInterfaceText, useSession } from '../src/auth/session';
import { catalogSource, englishScopes, englishStatuses, scopes, statuses } from '../src/features/files/catalog';
import { Originals } from '../src/features/files/original';
import { MetadataForm } from '../src/features/files/metadata';
import { useWorkspace } from '../src/state/workspace';
import { Button, Card, Field, Heading, Label, Screen, State, styles } from '../src/ui/primitives';

type Detail = { source?: Source; excerpt?: string; originalPdfs?: Original[]; name?: string; number?: string };

export default function Document() {
  const { id, title, chunk } = useLocalSearchParams<{ id: string; title?: string; chunk?: string }>();
  const router = useRouter();
  const { api, profile } = useSession();
  const t = useInterfaceText();
  const workspace = useWorkspace();
  const [detail, setDetail] = useState<Detail>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [note, setNote] = useState('');
  const [publicationScope, setPublicationScope] = useState<'staff_only' | 'public'>('staff_only');
  const [version, setVersion] = useState(0);
  const [writing, setWriting] = useState(false);
  const [editingMetadata, setEditingMetadata] = useState(false);
  const scopeLabel = t(scopes[publicationScope], englishScopes[publicationScope]);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setDetail(undefined);
    setEditingMetadata(false);
    setError(undefined);
    setBusy(true);
    void (async () => {
      try {
        if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error(t('Mã tài liệu không hợp lệ.', 'Invalid document ID.'));
        let citation: { chunk: { text?: string }; source: { name?: string; original_pdfs?: Original[]; document_number?: string } } | undefined;
        if (chunk) citation = await api.json(`/api/sources/${encode(id)}/chunk?chunk_key=${encode(chunk)}`, { signal });
        const source = await catalogSource(api, id, signal);
        if (!source && !citation) throw new Error(t('Tài liệu không còn khả dụng hoặc quyền đọc đã thay đổi.', 'The document is unavailable or your access has changed.'));
        if (!signal.aborted) setDetail({ source, excerpt: citation?.chunk.text, originalPdfs: citation?.source.original_pdfs,
          name: citation?.source.name, number: citation?.source.document_number });
      } catch (failure) {
        if (!signal.aborted) setError(messageOf(failure));
      } finally { if (!signal.aborted) setBusy(false); }
    })();
    return () => { controller.abort(); setDetail(undefined); };
  // Refresh replaces an in-flight read even when its URL is unchanged.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id, title, chunk, version]));

  async function mutate(action: 'reprocess' | 'propose') {
    if (writing) return;
    setWriting(true);
    setNotice(undefined);
    try {
      if (action === 'reprocess') {
        await api.json('/api/sources/reingest', { method: 'POST', body: { source_id: id } });
        setNotice(t('Đã yêu cầu lập chỉ mục lại.', 'Reindexing requested.'));
        setVersion(value => value + 1);
      } else {
        await api.json(`/api/vinhgpt/library/proposals/${encode(id)}`, {
          method: 'POST', body: { scope: publicationScope, note },
        });
        setNote('');
        setNotice(`${t('Đã gửi đề nghị công bố', 'Publication request submitted')} · ${scopeLabel}.`);
        setVersion(value => value + 1);
      }
    } catch (failure) { setNotice(messageOf(failure)); }
    finally { setWriting(false); }
  }
  async function saveMetadata(metadata: LibraryMetadata) {
    if (writing) return;
    setWriting(true);
    setNotice(undefined);
    try {
      await api.json(`/api/vinhgpt/library/${encode(id)}/metadata`, { method: 'PUT', body: metadata });
      setEditingMetadata(false);
      setNotice(t('Đã lưu thông tin bản nháp.', 'Draft details saved.'));
      setVersion(value => value + 1);
    } catch (failure) { setNotice(messageOf(failure)); }
    finally { setWriting(false); }
  }
  const source = detail?.source;
  const originals = source ? [...source.pdfs, ...(source.word_files ?? []).map(item => ({ ...item, kind: 'docx' as const }))] : detail?.originalPdfs ?? [];
  const choose = () => {
    if (!source) return;
    if (!workspace.selected.some(item => item.id === source.id)) workspace.toggle(source);
    router.navigate('/chat');
  };
  return <Screen refresh={() => setVersion(value => value + 1)}>
    <Heading>{source?.name || detail?.name || (detail && title) || (chunk ? t('Trích dẫn', 'Citation') : t('Chi tiết tài liệu', 'Document details'))}</Heading>
    <State busy={busy} error={error} retry={() => setVersion(value => value + 1)} />
    {detail ? <>
      <Card>
        <Label quiet>{[source?.metadata.number ?? detail.number, source?.metadata.document_type,
          source && t(scopes[source.scope], englishScopes[source.scope]),
          source && t(statuses[source.status], englishStatuses[source.status])].filter(Boolean).join(' · ')}</Label>
        {source?.metadata.issuer ? <Label>{source.metadata.issuer}</Label> : null}
        {source?.metadata.description ? <Label>{source.metadata.description}</Label> : null}
        {detail.excerpt ? <><Label role="header">{t('Đoạn trích đã xác minh quyền đọc', 'Excerpt available to your account')}</Label><Label>{detail.excerpt}</Label></> : null}
        {detail.excerpt && source?.scope === 'public' ? <Button title={t('Sao chép trích dẫn', 'Copy citation')}
          onPress={() => void setStringAsync([source.name, source.metadata.number, detail.excerpt].filter(Boolean).join('\n'))
            .catch(failure => setNotice(messageOf(failure)))} /> : null}
        {source?.status === 'ready' ? <Button title={t('Hỏi với tài liệu này', 'Ask about this document')} primary onPress={choose} /> : null}
        <Originals id={id} files={originals} publicSource={source?.scope === 'public'}
          onAccessError={() => { workspace.clear(); setDetail(undefined); setError(t('Tài liệu không còn quyền đọc.', 'You no longer have access to this document.')); }} />
      </Card>
      {source?.scope === 'personal' && (profile?.university_role === 'staff' || profile?.university_role === 'admin') ? <Card>
        {source.can_edit_metadata ? editingMetadata ? <>
          <MetadataForm initial={source.metadata} busy={writing} submit={t('Lưu bản nháp', 'Save draft')}
            onSubmit={metadata => void saveMetadata(metadata)} />
          <Button title={t('Hủy sửa', 'Cancel editing')} disabled={writing} onPress={() => setEditingMetadata(false)} />
        </> : <Button title={t('Sửa thông tin bản nháp', 'Edit draft details')} disabled={writing} onPress={() => setEditingMetadata(true)} /> : null}
        <View style={styles.row}>
          <Button title={source.status === 'failed' ? t('Thử xử lý lại', 'Retry processing') : t('Lập chỉ mục lại', 'Reindex')} disabled={writing || source.status === 'processing'}
            onPress={() => Alert.alert(t('Lập chỉ mục lại?', 'Reindex this document?'), t('Tài liệu sẽ được xử lý lại trên máy chủ.', 'The server will process this document again.'), [
              { text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Tiếp tục', 'Continue'), onPress: () => void mutate('reprocess') },
            ])} />
        </View>
        {source.status === 'ready' && profile?.university_role === 'staff' ? <>
          <Field label={t('Ghi chú đề nghị công bố', 'Publication request note')} value={note} onChangeText={setNote} maxLength={2000} />
          <Label quiet>{t('Phạm vi đề nghị', 'Requested audience')}</Label>
          <View style={styles.row}>
            {(['staff_only', 'public'] as const).map(scope => <Button key={scope}
              title={t(scopes[scope], englishScopes[scope])} selected={publicationScope === scope} disabled={writing}
              onPress={() => setPublicationScope(scope)} />)}
          </View>
          <Button title={t('Đề nghị công bố', 'Request publication')} disabled={writing}
            onPress={() => Alert.alert(t('Gửi đề nghị công bố?', 'Submit the publication request?'),
              t(`Phạm vi ${scopeLabel}. Quản trị viên sẽ xem xét tài liệu.`, `Audience: ${scopeLabel}. An administrator will review the document.`), [
              { text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Gửi', 'Submit'), onPress: () => void mutate('propose') },
            ])} />
        </> : null}
      </Card> : null}
    </> : null}
    {notice ? <Label role="alert">{notice}</Label> : null}
  </Screen>;
}

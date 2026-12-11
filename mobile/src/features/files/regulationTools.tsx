import { useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { messageOf } from '../../api/client';
import type { Source } from '../../api/types';
import { useInterfaceText, useSession } from '../../auth/session';
import { Button, Card, Field, Label, State, styles } from '../../ui/primitives';

type Evidence = { source_id: string; chunk_key: string; text: string };
type Provision = { article: string; clause: string; heading?: string; evidence: Evidence[] };
type Decision = 'proposed' | 'verified' | 'rejected';
type Edge = { id: string; from: string; to: string; relation: string; evidence: Evidence; status: Decision; review_revision: number };
type Result = {
  documents?: { source_id: string; provisions: Provision[]; total_provisions: number; applicability: string }[];
  comparisons?: { left: string; right: string; total: number;
    changes: { before?: Provision; after?: Provision; status: string; numeric_change: boolean }[] }[];
  edges?: Edge[];
  answer?: string; citations?: Evidence[];
};
const labels: Record<string, readonly [string, string]> = {
  added: ['Bổ sung', 'Added'], removed: ['Bị bỏ', 'Removed'], changed: ['Thay đổi', 'Changed'], cites: ['Viện dẫn', 'Cites'],
  replaces: ['Thay thế', 'Replaces'], amends: ['Sửa đổi', 'Amends'], supplements: ['Bổ sung', 'Supplements'],
  repeals: ['Bãi bỏ', 'Repeals'], in_force: ['Còn hiệu lực', 'In force'], unverified: ['Chưa xác minh', 'Unverified'],
  other_cohort: ['Khóa khác', 'Different cohort'], upcoming: ['Sắp có hiệu lực', 'Upcoming'], expired: ['Hết hiệu lực', 'Expired'],
  superseded: ['Đã thay thế', 'Superseded'], partially_amended: ['Sửa đổi một phần', 'Partly amended'],
  proposed: ['Cần xác minh', 'Needs verification'], verified: ['Đã xác minh', 'Verified'], rejected: ['Đã từ chối', 'Rejected'],
};

export function RegulationTools({ selected }: { selected: Source[] }) {
  const { endpoint, profile } = useSession();
  if (selected.length === 0) return null;
  return <SelectedRegulations key={JSON.stringify([endpoint, profile?.user_id, selected.map(item => item.id)])}
    selected={selected} />;
}

function SelectedRegulations({ selected }: { selected: Source[] }) {
  const { api, profile } = useSession();
  const t = useInterfaceText();
  const label = (key: string) => t(...(labels[key] ?? [key, key]));
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result>();
  const [question, setQuestion] = useState('');
  const [cohort, setCohort] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [api]);
  const name = (id: string) => selected.find(item => item.id === id)?.name ?? id;

  async function invoke(operation: string, review?: { edge: Edge; decision: Decision }) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); if (!review) setResult(undefined); setReference(''); setError(undefined);
    try {
      const report = await api.json<Result>('/api/vinhgpt/regulations/analyze', { method: 'POST', signal: controller.signal,
        body: { source_ids: selected.map(item => item.id), operation, question, cohort: cohort ? Number(cohort) : undefined,
          limit: 10, ...(review ? { edge_id: review.edge.id, decision: review.decision, review_revision: review.edge.review_revision } : {}) } });
      if (!controller.signal.aborted) setResult(report);
    } catch (failure) { if (!controller.signal.aborted) setError(messageOf(failure)); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }

  async function read(ref: Evidence) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(false); setReference(''); setError(undefined);
    try {
      const response = await api.json<{ chunk?: { text?: string } }>(
        `/api/sources/${ref.source_id}/chunk?chunk_key=${encodeURIComponent(ref.chunk_key)}`, { signal: controller.signal });
      if (!controller.signal.aborted) setReference(response.chunk?.text ?? ref.text);
    } catch (failure) { if (!controller.signal.aborted) setError(messageOf(failure)); }
  }

  const evidence = (value: Evidence) => <Button key={value.chunk_key} title={t('Mở trích dẫn', 'Open citation')} onPress={() => void read(value)} />;
  const provision = (value?: Provision) => value ? <View>
    <Label>{value.heading ?? `${t('Điều', 'Article')} ${value.article}${value.clause ? ` ${t('khoản', 'clause')} ${value.clause}` : ''}`}</Label>
    {value.evidence.slice(0, 2).map(evidence)}
  </View> : null;
  return <Card>
    <Button title={open ? t('Đóng phân tích quy chế', 'Close regulation analysis') : t('Mở phân tích quy chế', 'Open regulation analysis')} onPress={() => {
      if (open) {
        request.current?.abort();
        setError(undefined); setResult(undefined); setReference(''); setBusy(false);
      }
      setOpen(!open);
    }} />
    {open ? <>
      <Field label={t('Khóa tuyển sinh', 'Admission cohort')} value={cohort} keyboardType="number-pad" onChangeText={setCohort} />
      <Field label={t('Câu hỏi quy chế', 'Question about regulations')} value={question} maxLength={500} onChangeText={setQuestion} />
      <View style={styles.row}>
        <Button title={t('Đọc điều khoản', 'Read provisions')} disabled={selected.length > 4} onPress={() => void invoke('outline')} />
        <Button title={t('So sánh', 'Compare')} disabled={selected.length < 2 || selected.length > 4} onPress={() => void invoke('compare')} />
        <Button title={t('Quan hệ văn bản', 'Document relationships')} disabled={selected.length > 4} onPress={() => void invoke('graph')} />
        <Button title={t('Tìm căn cứ', 'Find supporting provisions')} disabled={selected.length > 4 || question.trim().length < 3} onPress={() => void invoke('answer')} />
      </View>
      {selected.length > 4 && <Label quiet>{t('Chọn tối đa bốn văn bản.', 'Select up to four documents.')}</Label>}
      <State busy={busy} error={error} />
      {result?.documents?.map(doc => <View key={doc.source_id}><Label role="header">{name(doc.source_id)}</Label>
        <Label quiet>{label(doc.applicability)} · {doc.total_provisions} {t('mục', 'provisions')}</Label>
        {doc.provisions.map((value, index) => <View key={index}>{provision(value)}</View>)}</View>)}
      {result?.comparisons?.map(pair => <View key={pair.left + pair.right}>
        <Label role="header">{name(pair.left)} / {name(pair.right)} · {pair.total} {t('điểm khác biệt', 'differences')}</Label>
        {pair.changes.map((change, index) => <View key={index}><Label>{label(change.status)}{change.numeric_change ? ` · ${t('Có thay đổi số liệu', 'Numbers changed')}` : ''}</Label>
          {provision(change.before)}{provision(change.after)}</View>)}
      </View>)}
      {result?.edges?.length === 0 && <Label quiet>{t('Chưa tìm thấy quan hệ giữa các văn bản này.', 'No relationships were found between these documents.')}</Label>}
      {result?.edges?.map(edge => <View key={edge.id}>
        <Label>{name(edge.from)} → {name(edge.to)}</Label>
        <Label quiet>{label(edge.relation)} · {label(labels[edge.status] ? edge.status : 'proposed')}</Label>
        {evidence(edge.evidence)}
        {profile?.university_role === 'admin' ? <View style={styles.row}>
          {(['verified', 'rejected', 'proposed'] as const).map(decision => <Button key={decision}
            title={decision === 'verified' ? t('Xác minh', 'Verify') : decision === 'rejected' ? t('Từ chối', 'Reject') : t('Trả về đề xuất', 'Return to proposed')}
            disabled={busy || edge.status === decision}
            onPress={() => Alert.alert(t('Cập nhật quan hệ văn bản?', 'Update the document relationship?'), label(decision), [
              { text: t('Hủy', 'Cancel'), style: 'cancel' }, { text: t('Xác nhận', 'Confirm'), onPress: () => void invoke('graph_review', { edge, decision }) },
            ])} />)}
        </View> : null}
      </View>)}
      {result?.answer && <Label>{result.answer}</Label>}
      {result?.citations?.map(evidence)}
      {reference ? <Card><Label>{reference}</Label><Button title={t('Đóng trích dẫn', 'Close citation')} onPress={() => setReference('')} /></Card> : null}
    </> : null}
  </Card>;
}

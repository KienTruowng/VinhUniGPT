import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ApiError, encode, messageOf } from '../src/api/client';
import { useInterfaceText, useSession } from '../src/auth/session';
import { pickDocument, pickImage, removeAsset, uploadAsset, type UploadAsset } from '../src/features/files/documents';
import { Button, Card, Heading, Label, Screen, State, styles } from '../src/ui/primitives';

type Job = { id: string; source: string };
type Task = { status: string; result?: { status?: string; progress?: number; current?: number; total?: number; success?: boolean } };

export default function Upload() {
  const { api, profile } = useSession();
  const t = useInterfaceText();
  const router = useRouter();
  const [asset, setAsset] = useState<UploadAsset>();
  const assets = useRef<UploadAsset | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const [job, setJob] = useState<Job>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => () => { request.current?.abort(); removeAsset(assets.current); }, []);

  if (profile?.university_role !== 'staff' && profile?.university_role !== 'admin') {
    return <Screen><State error={t('Cần quyền giảng viên, cán bộ hoặc quản trị viên.', 'Faculty, staff or administrator access is required.')} /></Screen>;
  }

  async function select(kind: 'file' | 'camera' | 'photo') {
    try {
      const value = await (kind === 'file' ? pickDocument() : pickImage(kind === 'camera'));
      if (!value) return;
      removeAsset(assets.current);
      assets.current = value;
      setAsset(value);
      setJob(undefined);
      setStatus(undefined);
      setError(undefined);
    } catch (failure) { setError(messageOf(failure)); }
  }

  async function run() {
    if (busy || (!asset && !job)) return;
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setBusy(true);
    try {
      let tracked = job;
      if (!tracked && asset) {
        setStatus(t('Đang tải tệp lên máy chủ…', 'Uploading file…'));
        const result = await uploadAsset(api, asset, false, controller.signal);
        if (!result.source_id || !result.task_id) throw new Error(t('Máy chủ không trả mã xử lý tài liệu.', 'The server did not return a processing ID.'));
        tracked = { source: result.source_id, id: result.task_id };
        setJob(tracked);
        removeAsset(asset);
        assets.current = undefined;
        setAsset(undefined);
      }
      if (!tracked) return;
      setStatus(t('Đã tải lên. Đang chờ OCR và lập chỉ mục…', 'Uploaded. Waiting for OCR and indexing…'));
      for (let attempt = 0; attempt < 50 && !controller.signal.aborted; attempt++) {
        const task = await api.json<Task>(`/api/task_status?task_id=${encode(tracked.id)}`, { signal: controller.signal });
        if (['FAILURE', 'REVOKED'].includes(task.status) || task.result?.success === false ||
            ['failed', 'error'].includes(task.result?.status ?? '')) {
          throw new Error(t('Xử lý tài liệu gặp lỗi. Mở chi tiết tài liệu để thử lập chỉ mục lại.',
            'Document processing failed. Open the document details to retry indexing.'));
        }
        if (task.status === 'SUCCESS') { setStatus(t('Tài liệu đã xử lý xong.', 'Document processing complete.')); return; }
        const { current, total } = task.result ?? {};
        if (typeof current === 'number' && typeof total === 'number' && total > 0) {
          setStatus(`${t('Đã xử lý', 'Processed')} ${current}/${total}`);
        }
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      if (!controller.signal.aborted) setStatus(t('Tài liệu còn xử lý trên máy chủ. Có thể kiểm tra lại.', 'The server is still processing the document. Check again later.'));
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof ApiError
        ? messageOf(failure) : `${messageOf(failure)} ${t('Nếu chưa nhận mã tải lên, kiểm tra Kho tri thức trước khi gửi lại.',
          'If there is no upload ID, check the knowledge library before retrying.')}`);
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <Screen>
    <Heading subtitle={t('Xử lý tài liệu trên máy chủ VinhUniGPT', 'Documents are processed on the VinhUniGPT server')}>{t('Thêm tài liệu', 'Add document')}</Heading>
    <Card>
      <Label quiet>{t('PDF, DOCX, JPEG hoặc PNG · Tối đa 20 MB', 'PDF, DOCX, JPEG or PNG · Up to 20 MB')}</Label>
      <View style={styles.row}>
        <Button title={t('Chọn từ Tệp', 'Choose from Files')} disabled={busy} onPress={() => void select('file')} />
        <Button title={t('Chụp tài liệu', 'Photograph a document')} disabled={busy} onPress={() => void select('camera')} />
        <Button title={t('Chọn ảnh', 'Choose a photo')} disabled={busy} onPress={() => void select('photo')} />
      </View>
      {asset ? <><Label>{asset.name}</Label><Button title={t('Tải lên', 'Upload')} primary disabled={busy} onPress={() => void run()} /></> : null}
      {status ? <Label role="alert">{status}</Label> : null}
      <State busy={busy} error={error} />
      {job ? <View style={styles.row}>
        <Button title={t('Kiểm tra lại', 'Check again')} disabled={busy} onPress={() => void run()} />
        <Button title={t('Xem tài liệu', 'View document')} onPress={() => router.replace({ pathname: '/document', params: { id: job.source } })} />
      </View> : null}
    </Card>
  </Screen>;
}

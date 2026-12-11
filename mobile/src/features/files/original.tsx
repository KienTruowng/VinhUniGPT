import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useCallback, useRef, useState } from 'react';
import { AppState, Modal, ScrollView, StyleSheet, type ViewProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { encode, messageOf } from '../../api/client';
import type { Original } from '../../api/types';
import { useInterfaceText, useSession } from '../../auth/session';
import { Button, Label, State } from '../../ui/primitives';
import { useTheme } from '../../ui/theme';
import { libraryPath } from './catalog';

const NativePdf = requireOptionalNativeModule('VinhPdf')
  ? requireNativeView<ViewProps & { uri: string; onLoadError: () => void }>('VinhPdf') : null;

export function Originals({ id, files, reviewer = false, publicSource = false, onAccessError }: {
  id: string; files: Original[]; reviewer?: boolean; publicSource?: boolean; onAccessError?: () => void;
}) {
  const { api } = useSession();
  const t = useInterfaceText();
  const { colors } = useTheme();
  const file = useRef<File | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const [preview, setPreview] = useState<{ uri: string; name: string } |
    { text: string; truncated: boolean; name: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const discard = useCallback(() => {
    const current = file.current;
    if (current?.exists) current.delete();
    file.current = undefined;
  }, []);
  useFocusEffect(useCallback(() => {
    const closePrivateFile = () => {
      request.current?.abort();
      setPreview(undefined);
      discard();
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background' && !publicSource) closePrivateFile();
    });
    return () => { subscription.remove(); closePrivateFile(); };
  }, [discard, publicSource]));

  async function open(item: Original, share = false) {
    if (busy || preview) return;
    const kind = item.kind ?? 'pdf';
    if (share && !publicSource) {
      setError(t('Chỉ tài liệu công khai được xuất từ ứng dụng.', 'Only public documents can be exported from the app.'));
      return;
    }
    if (kind === 'pdf' && !publicSource && !NativePdf) {
      setError(t('Cần bản cài VinhUniGPT để xem PDF có giới hạn quyền.', 'The installed VinhUniGPT app is required to view restricted PDFs.'));
      return;
    }
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const base = reviewer ? '/api/vinhgpt/admin/library/proposals' : libraryPath;
      const url = `${base}/${encode(id)}/${kind}/${encode(item.id)}`;
      if (kind === 'docx' && !share) {
        const word = await api.json<{ text: string; truncated: boolean }>(`${url}?preview=1`, { signal: controller.signal });
        if (!controller.signal.aborted) setPreview({ ...word, name: item.name });
        return;
      }
      const bytes = await api.bytes(url, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const temporary = new File(Paths.cache, `vinh-original-${randomUUID()}.${kind}`);
      file.current = temporary;
      temporary.create();
      temporary.write(bytes);
      if (share) await shareAsync(temporary.uri, { dialogTitle: item.name });
      else if (!NativePdf) await temporary.preview({ title: item.name });
      else { setPreview({ uri: temporary.uri, name: item.name }); return; }
      discard();
    } catch (failure) {
      discard();
      if (!controller.signal.aborted) {
        if (failure && typeof failure === 'object' && 'status' in failure &&
          [401, 403, 404].includes(Number(failure.status))) onAccessError?.();
        setError(messageOf(failure));
      }
    } finally { if (request.current === controller) setBusy(false); }
  }
  function close() { setPreview(undefined); discard(); }
  return <>
    {files.map(item => <Button key={item.id} title={`${item.kind === 'docx' ? t('Xem nội dung Word', 'Preview Word text') : t('Xem PDF', 'View PDF')} · ${item.name}`}
      disabled={busy} onPress={() => void open(item)} />)}
    {publicSource ? files.filter(item => item.kind !== 'docx').map(item => <Button key={`export:${item.id}`}
      title={`${t('Chia sẻ PDF', 'Share PDF')} · ${item.name}`} disabled={busy} onPress={() => void open(item, true)} />) : null}
    {publicSource ? files.filter(item => item.kind === 'docx').map(item => <Button key={`export:${item.id}`}
      title={`${t('Xuất Word', 'Export Word')} · ${item.name}`} disabled={busy} onPress={() => void open(item, true)} />) : null}
    <State busy={busy} error={error} />
    {preview ? <Modal animationType="slide" onRequestClose={close}>
      <SafeAreaView style={[local.viewer, { backgroundColor: colors.background }]}>
        <Button title={t('Đóng tài liệu', 'Close document')} onPress={close} />
        <Label role="header">{preview.name}</Label>
        {'uri' in preview && NativePdf
          ? <NativePdf uri={preview.uri} style={local.pdf} onLoadError={() => { close(); setError(t('Không đọc được PDF.', 'The PDF could not be opened.')); }} />
          : 'text' in preview ? <ScrollView>
            <Label quiet>{t('Bản xem trước văn bản. Hình ảnh và định dạng Word có thể cần xem trên Web.', 'Text preview. Open the Web version to view Word images or formatting.')}</Label>
            <Label>{preview.text || t('Tệp không có văn bản có thể xem trước.', 'No text is available to preview in this file.')}</Label>
            {preview.truncated ? <Label quiet>{t('Đã đến giới hạn bản xem trước.', 'The preview limit was reached.')}</Label> : null}
          </ScrollView> : null}
      </SafeAreaView>
    </Modal> : null}
  </>;
}

const local = StyleSheet.create({ viewer: { flex: 1, gap: 8, paddingHorizontal: 12 }, pdf: { flex: 1 } });

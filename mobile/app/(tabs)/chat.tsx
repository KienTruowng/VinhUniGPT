import { setStringAsync } from 'expo-clipboard';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { selectionAsync } from 'expo-haptics';
import { useFocusEffect, useRouter } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import * as Speech from 'expo-speech';
import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { encode, messageOf, deny } from '../../src/api/client';
import type { Availability, Citation, ConversationDetail, Feedback, Mode, Turn } from '../../src/api/types';
import { useInterfaceText, useSession } from '../../src/auth/session';
import { geminiStatusLabel, modelNames as modes } from '../../src/features/chat/aiSettings';
import { AnswerToolbar } from '../../src/features/chat/answerToolbar';
import { useDeviceSpeech } from '../../src/features/chat/deviceSpeech';
import { applyChatFrame, type LiveTurn } from '../../src/features/chat/conversation';
import { ChatDrawer } from '../../src/features/chat/drawer';
import { Markdown } from '../../src/features/chat/markdown';
import { spokenAnswer } from '../../src/features/chat/spokenAnswer';
import { chooseDeviceVoice } from '../../src/features/chat/speechVoices';
import { useLocalDictation } from '../../src/features/chat/voice';
import { pickDocument, pickImage, removeAsset, uploadAsset, type UploadAsset } from '../../src/features/files/documents';
import { useResource } from '../../src/hooks/useResource';
import { useWorkspace } from '../../src/state/workspace';
import { appHeaderHeight, Button, IconButton, Label, State, styles } from '../../src/ui/primitives';
import { TabIcon } from '../../src/ui/tabIcon';
import { useTheme } from '../../src/ui/theme';
import { useCampusRecorder } from '../../src/features/chat/campusRecorder';

const suggestions = [
  { icon: 'waveform', title: ['Giải thích một chủ đề', 'Explain a topic'],
    prompt: ['Giải thích thuật toán Quick Sort bằng ví dụ đơn giản.', 'Explain the Quick Sort algorithm with a simple example.'] },
  { icon: 'library', title: ['Tra cứu quy chế đào tạo', 'Find academic regulations'],
    prompt: ['Tóm tắt các nội dung chính của quy chế đào tạo.', 'Summarize the key academic regulations.'] },
  { icon: 'file', title: ['Điều kiện tốt nghiệp', 'Graduation requirements'],
    prompt: ['Theo quy chế đào tạo, sinh viên cần đáp ứng những điều kiện nào để tốt nghiệp?', 'What requirements must students meet to graduate?'] },
  { icon: 'compose', title: ['Tóm tắt văn bản', 'Summarize a document'],
    prompt: ['Tóm tắt văn bản đã chọn và trích dẫn các phần chính.', 'Summarize the selected document and cite the main provisions.'] },
] as const;
const modelDescription: Record<Mode, [string, string]> = {
  auto: ['Chọn mô hình theo câu hỏi và nguồn.', 'Choose a model based on the question and sources.'],
  gemini: ['Hội thoại và nguồn công khai đủ điều kiện.', 'For eligible conversations and public sources.'],
  qwen: ['Xử lý tại máy chủ VinhUniGPT.', 'Runs on the VinhUniGPT server.'],
};
type RetryTarget = { conversationId: string; messageId: string; index: number; prompt: string; attachments: NonNullable<Turn['attachments']> };

export default function Chat() {
  const { colors } = useTheme();
  const { api, profile } = useSession();
  const t = useInterfaceText();
  const displayModel = (mode: Mode) => mode === 'auto' ? t(modes.auto, 'Automatic') : modes[mode];
  const router = useRouter();
  const workspace = useWorkspace();
  const { preferences: speech } = useDeviceSpeech();
  const availability = useResource<Availability>('/api/vinhgpt/llm');
  const [mode, setMode] = useState<Mode>();
  const [draft, setDraft] = useState('');
  const [voiceMode, setVoiceMode] = useState(false);
  const voiceOpen = useRef(false);
  const [menu, setMenu] = useState<'attachments'>();
  const [drawer, setDrawer] = useState(false);
  const [modelSheet, setModelSheet] = useState(false);
  const [citations, setCitations] = useState<Citation[]>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [live, setLive] = useState<LiveTurn>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const backendRecorder = useCampusRecorder(api, speech.language, setDraft, setNotice);
  const dictation = useLocalDictation({ setDraft, report: setNotice, language: speech.language,
    onUnavailable: () => void backendRecorder.start() });
  const localCancel = dictation.cancel;
  const backendCancel = backendRecorder.cancel;
  const cancelDictation = useCallback(() => { localCancel(); backendCancel(); }, [localCancel, backendCancel]);
  const recording = dictation.recording || backendRecorder.state === 'recording';
  const preparing = dictation.preparing || backendRecorder.state === 'preparing' || backendRecorder.state === 'transcribing';
  const [attachment, setAttachment] = useState<{ name: string; id: string }>();
  const [attaching, setAttaching] = useState(false);
  const [speechTurn, setSpeechTurn] = useState<number>();
  const [speechState, setSpeechState] = useState<'starting' | 'reading' | 'paused'>('starting');
  const activeSpeechTurn = useRef<number | undefined>(undefined);
  const speechGeneration = useRef(0);
  const speechPaused = useRef(false);
  const speechCommand = useRef<'pause' | 'resume' | undefined>(undefined);
  const nextSpeechChunk = useRef<(() => void) | undefined>(undefined);
  const feedbackWrites = useRef(new Set<string>());
  const [pendingVotes, setPendingVotes] = useState<ReadonlySet<string>>(new Set());
  const focused = useRef(false);
  const [readOnly, setReadOnly] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const [publicAnswer, setPublicAnswer] = useState(false);
  const [conversationId, setConversationId] = useState<string>();
  const [editingRetry, setEditingRetry] = useState<RetryTarget>();
  const [refresh, setRefresh] = useState(0);
  const request = useRef<AbortController>(null);
  const attachRequest = useRef<AbortController>(null);
  const identity = useRef<string | undefined>(undefined);
  const currentMessage = useRef<string | undefined>(undefined);
  const currentLive = useRef<LiveTurn | undefined>(undefined);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  const currentExport = useRef<File | undefined>(undefined);
  const currentRevision = useRef(-1);
  const sendLock = useRef(false);
  const models = availability.data;
  const preferred = models?.user_selection ? mode ?? models.default_mode : models?.default_mode ?? 'auto';
  const selectedMode = models?.user_selection && preferred !== 'auto' && models[preferred].status !== 'ready'
    ? 'auto' : preferred;
  const latest = live?.turn ?? turns.at(-1);
  const failed = live ? live.ended && !!live.error : latest?.status === 'failed';
  const retryTarget: RetryTarget | undefined = failed && conversationId && latest?.message_id && latest.prompt
    && !latest.metadata?.history_withheld && latest.metadata?.error_code !== 'document_access_changed'
    ? { conversationId, messageId: latest.message_id, index: live ? turns.length : turns.length - 1,
      prompt: latest.prompt, attachments: latest.attachments ?? [] }
    : undefined;
  const errorCode = latest?.metadata?.error_code;

  const stopReading = useCallback(() => {
    speechGeneration.current += 1;
    activeSpeechTurn.current = undefined;
    speechPaused.current = false;
    speechCommand.current = undefined;
    nextSpeechChunk.current = undefined;
    void Speech.stop().catch(() => undefined);
    setSpeechTurn(undefined);
  }, []);

  useEffect(() => () => {
    request.current?.abort();
    attachRequest.current?.abort();
    speechGeneration.current += 1;
    void Speech.stop().catch(() => undefined);
    const file = currentExport.current;
    if (file?.exists) file.delete();
  }, []);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (currentRevision.current !== workspace.revision) {
      currentRevision.current = workspace.revision;
      follow.current = true;
      request.current?.abort();
      request.current = null;
      attachRequest.current?.abort();
      attachRequest.current = null;
      sendLock.current = false;
      setBusy(false);
      setAttaching(false);
      identity.current = workspace.conversation;
      setConversationId(workspace.conversation);
      currentLive.current = undefined;
      setLive(undefined);
      setTurns([]);
      setReadOnly(false);
      setNeedsReview(false);
      setPublicAnswer(false);
      setError(undefined);
      setNotice(undefined);
      setAttachment(undefined);
      setDraft('');
      setMenu(undefined);
      setEditingRetry(undefined);
    }
    const id = identity.current;
    const controller = new AbortController();
    if (id && !request.current) {
      setLive(undefined);
      setLoading(true);
      void api.json<ConversationDetail>(`/api/get_single_conversation?id=${encode(id)}`, { signal: controller.signal }).then(
        result => {
          if (controller.signal.aborted) return;
          currentLive.current = undefined;
          setTurns(result.queries);
          setReadOnly(!!result.agent_id || result.queries.some(turn => turn.status === 'pending' || turn.status === 'streaming'));
          setError(undefined);
          setNeedsReview(false);
          setLoading(false);
        },
        failure => {
          if (controller.signal.aborted) return;
          if (deny(failure)) { setTurns([]); workspace.clear(); }
          setError(messageOf(failure));
          setReadOnly(true);
          setLoading(false);
        },
      );
    } else setLoading(false);
    const appState = AppState.addEventListener('change', state => {
      if (state === 'background') cancelDictation();
      if (state !== 'active') stopReading();
    });
    return () => {
      focused.current = false;
      controller.abort();
      appState.remove();
      cancelDictation();
      stopReading();
    };
    // Only a new route revision reloads the selected conversation; selection is independent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, cancelDictation, stopReading, workspace.revision, refresh]));

  async function send(retryMode?: Mode) {
    const retry = retryMode ? retryTarget : editingRetry
      ?? (retryTarget && retryTarget.prompt.trim() === draft.trim() ? retryTarget : undefined);
    const question = (retryMode ? retry?.prompt ?? '' : draft).trim();
    if (!question || sendLock.current || loading || readOnly || needsReview || !availability.data ||
      attaching || recording || preparing) return;
    if (retry && (retry.messageId !== retryTarget?.messageId || retry.conversationId !== identity.current)) {
      setNeedsReview(true);
      setError(t('Hội thoại đã thay đổi. Tải lại lịch sử trước khi gửi lại.', 'The conversation changed. Reopen it before trying again.'));
      return;
    }
    sendLock.current = true;
    Keyboard.dismiss();
    if (activeSpeechTurn.current !== undefined) stopReading();
    const controller = new AbortController();
    request.current = controller;
    currentMessage.current = undefined;
    const previous = currentLive.current;
    const attachments = attachment ? [{ id: attachment.id, fileName: attachment.name }] : retry?.attachments ?? [];
    if (retry && !previous) setTurns(existing => existing.slice(0, retry.index));
    else if (previous?.ended && !retry) setTurns(existing => [...existing, previous.turn]);
    setPublicAnswer(!identity.current && !previous && !turns.length && !attachments.length &&
      !workspace.selected.length && /^(?:(?:tính|what is) )?\d+\s*[+*\/-]\s*\d+\??$/iu.test(question));
    let next: LiveTurn = { turn: { prompt: question, timestamp: new Date().toISOString(), sources: [], attachments },
      ended: false, reduced: false };
    setEditingRetry(undefined);
    setDraft('');
    setMenu(undefined);
    setNotice(undefined);
    setError(undefined);
    setLive(next);
    currentLive.current = next;
    setBusy(true);
    follow.current = true;
    const sourceIds = workspace.selected.map(source => source.id);
    try {
      await api.stream('/stream', {
        method: 'POST', signal: controller.signal,
        headers: { 'Idempotency-Key': randomUUID() },
        body: { question, conversation_id: identity.current ?? null, isNoneDoc: sourceIds.length === 0,
          ...(sourceIds.length ? { active_docs: sourceIds } : {}),
          ...(attachments.length ? { attachments: attachments.map(file => file.id) } : {}),
          ...(retry ? { index: retry.index, retry_message_id: retry.messageId } : {}),
          visibility: 'listed', save_conversation: true, vinhgpt_llm_mode: retryMode ?? selectedMode },
      }, frame => {
        if (controller.signal.aborted || request.current !== controller) return;
        next = applyChatFrame(next, frame);
        currentLive.current = next;
        currentMessage.current = next.messageId;
        if (next.conversationId && identity.current !== next.conversationId) {
          identity.current = next.conversationId;
          setConversationId(next.conversationId);
        }
        setLive(next);
        if (next.reduced) { workspace.clear(); setNotice(t('Một số tài liệu đã chọn không còn quyền đọc.', 'You no longer have access to some selected documents.')); }
        if (next.turn.metadata?.error_code === 'document_access_changed') {
          setTurns([]);
          setCitations(undefined);
          workspace.clear();
          setNeedsReview(true);
        }
        if (['stale_retry', 'retry_not_saved'].includes(next.turn.metadata?.error_code ?? '')) {
          setNeedsReview(true);
        }
      });
      if (!controller.signal.aborted && currentMessage.current) setAttachment(undefined);
      if (!controller.signal.aborted && focused.current && AppState.currentState === 'active' &&
        (speech.autoRead || voiceOpen.current) && next.ended && !next.reduced &&
        !next.error && !next.turn.metadata?.error_code && next.turn.response) {
        read(next.turn.response, retry?.index ?? turns.length + Number(!!previous?.ended), true);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(messageOf(failure));
        if (deny(failure)) { setTurns([]); setLive(undefined); workspace.clear(); }
        setNeedsReview(true);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        sendLock.current = false;
        setBusy(false);
      }
    }
  }

  function stop() {
    const controller = request.current;
    const id = currentMessage.current;
    controller?.abort();
    setNeedsReview(true);
    setNotice(t('Đã dừng nhận câu trả lời. Kiểm tra lịch sử trước khi tiếp tục.', 'Response stopped. Check your history before continuing.'));
    if (id) void api.json(`/api/messages/${encode(id)}/cancel`, { method: 'POST' })
      .catch(() => setNotice(t('Đã dừng nhận. Máy chủ chưa xác nhận hủy.', 'Response stopped. The server did not confirm cancellation.')));
  }

  async function attach(picker: () => Promise<UploadAsset | undefined>) {
    if (attachRequest.current) return;
    setMenu(undefined);
    let asset: UploadAsset | undefined;
    const controller = new AbortController();
    attachRequest.current = controller;
    setAttaching(true);
    try {
      asset = await picker();
      if (!asset || controller.signal.aborted) return;
      const result = await uploadAsset(api, asset, true, controller.signal);
      if (!result.attachment_id) throw new Error(t('Máy chủ không trả mã tệp đính kèm.', 'The server did not return an attachment ID.'));
      for (let attempt = 0; attempt < 45 && !controller.signal.aborted; attempt++) {
        const job = await api.json<{ status: string; result?: { status?: string; success?: boolean } }>(
          `/api/task_status?task_id=${encode(result.task_id)}`, { signal: controller.signal });
        if (['FAILURE', 'REVOKED'].includes(job.status) || job.result?.success === false ||
          ['failed', 'error'].includes(job.result?.status ?? '')) throw new Error(t('Tệp đính kèm không đọc được.', 'The attachment could not be read.'));
        if (job.status === 'SUCCESS') {
          setAttachment({ id: result.attachment_id, name: asset.name });
          setNotice(undefined);
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
      if (!controller.signal.aborted) throw new Error(t('Tệp vẫn đang xử lý.', 'The file is still being processed.'));
    } catch (failure) {
      if (!controller.signal.aborted) setNotice(messageOf(failure));
    } finally {
      removeAsset(asset);
      if (attachRequest.current === controller) { attachRequest.current = null; setAttaching(false); }
    }
  }

  function toggleVoiceMode() {
    voiceOpen.current = !voiceOpen.current;
    setVoiceMode(voiceOpen.current);
    if (!voiceOpen.current) {
      cancelDictation();
      stopReading();
    }
  }

  function read(text: string, index: number, auto = false) {
    if (!auto && activeSpeechTurn.current === index) { stopReading(); return; }
    const prose = spokenAnswer(text);
    if (!prose) { setNotice(t('Câu trả lời không có phần văn bản để đọc.', 'This answer has no text to read aloud.')); return; }
    const generation = ++speechGeneration.current;
    activeSpeechTurn.current = index;
    speechPaused.current = false;
    speechCommand.current = undefined;
    nextSpeechChunk.current = undefined;
    setSpeechState('starting');
    setSpeechTurn(index);
    const done = () => {
      if (speechGeneration.current !== generation) return;
      activeSpeechTurn.current = undefined;
      speechPaused.current = false;
      speechCommand.current = undefined;
      nextSpeechChunk.current = undefined;
      setSpeechTurn(undefined);
    };
    const failed = () => {
      if (speechGeneration.current !== generation) return;
      done();
      setNotice(t('iPhone không đọc được câu trả lời. Hãy kiểm tra giọng đọc trong cài đặt iOS.', 'Could not read the answer. Check the voices in iOS Settings.'));
    };
    void Speech.stop().then(() => Speech.getAvailableVoicesAsync()).then(voices => {
      if (speechGeneration.current !== generation) return;
      const voice = chooseDeviceVoice(voices, speech.language);
      if (!voice) { failed(); return; }
      const { identifier, language: voiceLanguage } = voice;
      let remaining = prose;
      function nextChunk() {
        if (speechGeneration.current !== generation) return;
        if (!remaining) { done(); return; }
        const limit = Speech.maxSpeechInputLength;
        const boundary = remaining.length > limit ? remaining.lastIndexOf(' ', limit) : -1;
        const end = boundary > 0 ? boundary : limit;
        const chunk = remaining.slice(0, end);
        remaining = remaining.slice(end).trimStart();
        Speech.speak(chunk, {
          language: voiceLanguage, voice: identifier, rate: speech.rate, useApplicationAudioSession: false,
          onStart: () => {
            if (speechGeneration.current === generation && !speechPaused.current) setSpeechState('reading');
          },
          onDone: () => {
            if (speechGeneration.current !== generation) return;
            if (!remaining) done();
            else if (speechPaused.current || speechCommand.current === 'pause') nextSpeechChunk.current = nextChunk;
            else nextChunk();
          },
          onStopped: done, onError: failed,
        });
      }
      nextChunk();
    }).catch(failed);
  }

  function togglePauseReading() {
    if (activeSpeechTurn.current === undefined || speechState === 'starting' || speechCommand.current) return;
    const generation = speechGeneration.current;
    const resume = speechPaused.current;
    speechCommand.current = resume ? 'resume' : 'pause';
    void (resume ? Speech.resume() : Speech.pause()).then(() => {
      if (generation !== speechGeneration.current || activeSpeechTurn.current === undefined) return;
      speechPaused.current = !resume;
      setSpeechState(resume ? 'reading' : 'paused');
      if (resume) {
        const next = nextSpeechChunk.current;
        nextSpeechChunk.current = undefined;
        next?.();
      }
    }).catch(failure => {
      if (generation === speechGeneration.current) setNotice(messageOf(failure));
      if (!resume && generation === speechGeneration.current) {
        const next = nextSpeechChunk.current;
        nextSpeechChunk.current = undefined;
        next?.();
      }
    }).finally(() => {
      if (generation === speechGeneration.current) speechCommand.current = undefined;
    });
  }

  async function exportText(text: string) {
    const file = new File(Paths.cache, `VinhUniGPT-${randomUUID()}.txt`);
    currentExport.current = file;
    try { file.create(); file.write(text); await shareAsync(file.uri, { mimeType: 'text/plain' }); }
    catch (failure) { setNotice(messageOf(failure)); }
    finally { if (file.exists) file.delete(); currentExport.current = undefined; }
  }

  async function feedback(turn: Turn, index: number, value: Feedback) {
    const id = identity.current;
    if (!id || needsReview || readOnly) return;
    const key = `${id}:${index}`;
    if (feedbackWrites.current.has(key)) return;
    const revision = currentRevision.current;
    feedbackWrites.current.add(key);
    setPendingVotes(new Set(feedbackWrites.current));
    try {
      const result = await api.json<{ success: boolean }>('/api/feedback', { method: 'POST', body: {
        conversation_id: id, question_index: index, feedback: value,
      } });
      if (!result.success) throw new Error(t('Không thể lưu đánh giá.', 'Could not save your feedback.'));
      if (identity.current !== id || currentRevision.current !== revision) return;
      const updated = { ...turn, feedback: value };
      if (currentLive.current?.turn === turn) {
        currentLive.current = { ...currentLive.current, turn: updated };
        setLive(currentLive.current);
      } else {
        setTurns(items => items.map((item, at) => at === index && item === turn ? updated : item));
      }
    } catch (failure) {
      if (identity.current === id && currentRevision.current === revision) setNotice(messageOf(failure));
    } finally {
      feedbackWrites.current.delete(key);
      setPendingVotes(new Set(feedbackWrites.current));
    }
  }

  const visible = live ? [...turns, live.turn] : turns;
  const empty = !loading && !visible.length && !error;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const exportAllowed = publicAnswer && !busy && !needsReview && live?.ended && !live?.error && !turns.length &&
    !live.turn.sources?.length && !workspace.selected.length && !attachment && !live.reduced;
  function newChat() {
    Keyboard.dismiss();
    setDrawer(false);
    setCitations(undefined);
    workspace.startChat();
  }
  function keepLatestVisible() {
    if (follow.current) scroll.current?.scrollToEnd({ animated: false });
  }
  return <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.flex, { backgroundColor: colors.background }]}>
    <View style={[local.header, { borderColor: colors.border }]}>
      <IconButton icon="menu" title={t('Mở điều hướng', 'Open navigation')} onPress={() => { Keyboard.dismiss(); setDrawer(true); }} />
      <Pressable style={local.modeButton} accessibilityRole="button"
        accessibilityLabel={`${t('Mô hình trả lời', 'Chat model')}, ${displayModel(selectedMode)}`} accessibilityState={{ expanded: modelSheet }}
        onPress={() => { Keyboard.dismiss(); setModelSheet(true); }}>
        <Text style={[local.headerTitle, { color: colors.ink }]}>VinhUniGPT</Text>
        <Text style={[local.modeLabel, { color: colors.accent }]}>{displayModel(selectedMode)} ▾</Text>
      </Pressable>
      <IconButton icon="compose" title={t('Cuộc trò chuyện mới', 'New conversation')} onPress={newChat} />
    </View>
    {/* The measured frame already starts below the chat header and inside the safe area. */}
    <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={0}>
      <ScrollView ref={scroll} style={styles.flex} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
        contentContainerStyle={[styles.content, empty && local.empty]}
        onScrollBeginDrag={() => setMenu(undefined)}
        onLayout={keepLatestVisible} onContentSizeChange={keepLatestVisible}
        onScroll={event => {
          const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
          follow.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 85;
        }} scrollEventThrottle={100}>
        {!models ? <State busy={availability.busy} error={availability.error} retry={availability.reload} /> : null}
        {loading ? <State busy /> : null}
        {empty ? <View style={local.starters}>
          <Text accessibilityRole="header" style={[local.greeting, { color: colors.ink }]}>{t('Tôi có thể giúp gì cho bạn?', 'What can I help with?')}</Text>
          {suggestions.filter(item => item.icon !== 'file' || profile?.university_role === 'student').map(item =>
            <Pressable key={item.icon} accessibilityRole="button" style={({ pressed }) =>
            [local.menuRow, { backgroundColor: pressed ? colors.elevated : colors.surface, borderColor: colors.border }, local.suggestion]}
            onPress={() => {
              if (item.icon === 'compose' && !attachment && !workspace.selected.length) {
                setDraft(t(item.prompt[0], item.prompt[1]));
                router.navigate('/library');
              } else {
                setDraft(t(item.prompt[0], item.prompt[1]));
                setMenu(undefined);
                input.current?.focus();
              }
            }}>
            <TabIcon name={item.icon} color={colors.accent} />
            <Label>{t(item.title[0], item.title[1])}</Label>
          </Pressable>)}
        </View> : null}
        {visible.map((turn, index) => turn.compression_summary ? null : <View key={turn.message_id || index} style={local.turn}>
          {turn.prompt ? <View style={[local.question, { backgroundColor: colors.elevated }]}>
            <Label>{turn.prompt}</Label>
            {turn.timestamp ? <Label quiet>{new Date(turn.timestamp).toLocaleTimeString(t('vi-VN', 'en-US'), { hour: '2-digit', minute: '2-digit' })}</Label> : null}
          </View> : null}
          {turn.response?.trim() ? <View style={local.answer}>
            {turn.metadata?.answer_origin && (turn.metadata.answer_origin.provider !== 'structured'
              || turn.sources?.some(citation => citation.source_id)) ? <Label quiet>{turn.metadata.answer_origin.provider === 'structured'
              ? t('Trích xuất từ văn bản', 'Extracted from documents') : `${turn.metadata.answer_origin.model ?? modes[turn.metadata.answer_origin.provider]}` + (
                turn.metadata.answer_origin.fallback === 'local_context' ? ` · ${t('Xử lý nội bộ', 'Processed on campus')}`
                  : turn.metadata.answer_origin.fallback === 'provider_unavailable' ? ` · ${t('Gemini tạm gián đoạn', 'Gemini unavailable')}` : '')}</Label> : null}
            <Markdown text={turn.response} allowCopy={exportAllowed || (turn.metadata?.answer_origin?.provider === 'gemini' && !turn.sources?.length)} />
            {turn.sources?.some(citation => citation.source_id) ? <Pressable accessibilityRole="button"
              style={[local.citationChip, { backgroundColor: colors.elevated }]}
              onPress={() => setCitations(turn.sources)}>
              <TabIcon name="library" color={colors.accent} />
              <Text style={[local.modeLabel, { color: colors.accent }]}>{t(`${turn.sources.length} nguồn trích dẫn`, `${turn.sources.length} citations`)}</Text>
            </Pressable> : null}
            {turn.prompt && !busy ? <AnswerToolbar
              copy={(exportAllowed && turn === live?.turn) || (turn.metadata?.answer_origin?.provider === 'gemini' && !turn.sources?.length)
                ? () => void setStringAsync(turn.response!).catch(failure => setNotice(messageOf(failure))) : undefined}
              read={() => read(turn.response!, index)}
              playback={index === speechTurn
                ? { state: speechState, togglePause: togglePauseReading, stop: stopReading } : undefined}
              vote={conversationId && !needsReview && !readOnly && !(turn === live?.turn && live.error)
                ? { value: turn.feedback, busy: pendingVotes.has(`${conversationId}:${index}`),
                  onChange: value => void feedback(turn, index, value) } : undefined}
              more={exportAllowed && turn === live?.turn ? [
                { title: t('Chia sẻ', 'Share'), run: () => void Share.share({ message: turn.response! }).catch(failure => setNotice(messageOf(failure))) },
                { title: t('Xuất tệp', 'Export file'), run: () => void exportText(turn.response!) },
              ] : undefined}
            /> : null}
          </View> : null}
        </View>)}
        {busy && !live?.turn.response ? <State busy /> : null}
        {notice ? <Label quiet>{notice}</Label> : null}
        <State error={error ?? live?.error ?? (failed ? latest?.metadata?.error : undefined)} />
      </ScrollView>
      <View testID="chat-composer" style={local.composer}>
        {needsReview || readOnly ? <Button title={conversationId ? t('Tải lại hội thoại', 'Reload conversation') : t('Mở lịch sử', 'Open history')}
          disabled={loading} onPress={() => identity.current ? setRefresh(value => value + 1) : router.navigate('/history')} /> : null}
        {retryTarget && !busy && !loading && !readOnly && !needsReview && !editingRetry ? (
          <View style={local.retryActions}>
            <Button title={t('Sửa câu hỏi để gửi lại', 'Edit and resend')} onPress={() => {
              setEditingRetry(retryTarget);
              setDraft(retryTarget.prompt);
              input.current?.focus();
            }} />
            {models?.user_selection && models.qwen.status === 'ready' && selectedMode !== 'qwen'
              && ['gemini_policy', 'gemini_unavailable'].includes(errorCode ?? '') ? (
                <Button title={t('Thử lại bằng Qwen', 'Try again with Qwen')} onPress={() => void send('qwen')} />
              ) : null}
            {errorCode === 'gemini_unavailable' ? (
              <Button title={t('Thử lại', 'Try again')} onPress={() => void send(selectedMode)} />
            ) : null}
          </View>
        ) : null}
        {editingRetry && !busy ? (
          <Button title={t('Hủy sửa câu hỏi', 'Cancel editing')} onPress={() => { setEditingRetry(undefined); setDraft(''); }} />
        ) : null}
        {voiceMode ? <View style={[local.popover, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={local.attachment}>
            <TabIcon name="waveform" color={colors.accent} />
            <View style={styles.flex}>
              <Label role="header">{t('Trò chuyện bằng giọng nói', 'Voice chat')}</Label>
              <Label quiet>{recording ? t('Đang ghi âm', 'Recording')
                : backendRecorder.state === 'transcribing' ? t('Đang nhận diện tại máy chủ nội bộ', 'Transcribing on the campus server')
                : preparing ? t('Đang chuẩn bị microphone', 'Preparing the microphone')
                : busy ? t('Đang xử lý câu hỏi', 'Processing your question')
                : speechTurn !== undefined ? (speechState === 'paused' ? t('Đã tạm dừng đọc', 'Reading paused') : t('Đang đọc câu trả lời', 'Reading the answer'))
                : draft.trim() ? t('Xem lại lời đã nhận diện và bấm Gửi', 'Review the transcript and tap Send')
                : t('Bấm microphone để bắt đầu lượt nói', 'Tap the microphone to start speaking')}</Label>
            </View>
            <IconButton icon="close" title={t('Thoát trò chuyện bằng giọng nói', 'Exit voice chat')} onPress={toggleVoiceMode} />
          </View>
        </View> : null}
        {menu === 'attachments' ? <View style={[local.popover, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <MenuAction icon="camera" title="Camera" disabled={!!attachment} onPress={() => void attach(() => pickImage(true))} />
            <MenuAction icon="image" title={t('Ảnh', 'Photos')} disabled={!!attachment} onPress={() => void attach(() => pickImage(false))} />
            <MenuAction icon="file" title={t('Tệp PDF, Word', 'PDF or Word file')} disabled={!!attachment} onPress={() => void attach(pickDocument)} />
            <MenuAction icon="library" title={t('Kho tri thức', 'Knowledge Base')} onPress={() => { setMenu(undefined); router.navigate('/library'); }} />
        </View> : null}
        {workspace.selected.length > 0 ? <Pressable accessibilityRole="button" style={local.detailButton}
            onPress={() => { setMenu(undefined); router.navigate('/library'); }}>
            <Text style={{ color: colors.quiet }}>{t(`${workspace.selected.length} nguồn đã chọn`, `${workspace.selected.length} sources selected`)}</Text>
          </Pressable> : null}
        {attaching ? <Label quiet>{t('Đang đọc tệp…', 'Reading file…')}</Label> : null}
        {(recording || preparing) && <Button title={t('Hủy ghi hoặc nhận diện', 'Cancel recording or transcription')} onPress={cancelDictation} />}
        {attachment ? <View style={local.attachment}>
          <TabIcon name="file" color={colors.accent} />
          <Text numberOfLines={1} style={{ flex: 1, color: colors.ink }}>{attachment.name}</Text>
          <IconButton icon="close" title={t('Bỏ tệp đính kèm', 'Remove attachment')} onPress={() => setAttachment(undefined)} disabled={busy} />
        </View> : null}
        <View style={[local.inputFrame, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <IconButton icon={menu === 'attachments' ? 'close' : 'add'} title={menu === 'attachments' ? t('Đóng đính kèm', 'Close attachments') : t('Thêm đính kèm hoặc nguồn', 'Add an attachment or a source')}
            selected={menu === 'attachments'} disabled={busy || attaching || readOnly}
            onPress={() => setMenu(menu === 'attachments' ? undefined : 'attachments')} />
          <TextInput ref={input} accessibilityLabel={t('Hỏi VinhUniGPT', 'Ask VinhUniGPT')} multiline maxLength={12000} value={draft}
            onChangeText={setDraft} onPressIn={() => setMenu(undefined)}
            placeholder={t('Hỏi VinhUniGPT', 'Ask VinhUniGPT')} placeholderTextColor={colors.quiet}
            editable={!busy && !readOnly} style={[local.input, { color: colors.ink }]} />
          {busy ? <IconButton icon="stop" title={t('Dừng trả lời', 'Stop response')} primary onPress={stop} /> : <>
            {dictation.available ? <>
              <IconButton icon={recording ? 'stop' : 'mic'} title={recording ? t('Dừng ghi âm', 'Stop recording') : t('Nhập giọng nói', 'Dictate')}
                selected={recording} disabled={readOnly || preparing} onPress={() => {
                  if (!recording) stopReading();
                  if (backendRecorder.state === 'recording') void backendRecorder.stop();
                  else void dictation.toggle();
                }} />
              {!draft.trim() && !voiceMode && !recording && !preparing
                ? <IconButton icon="waveform" title={t('Trò chuyện bằng giọng nói', 'Voice chat')} disabled={readOnly} onPress={toggleVoiceMode} /> : null}
            </> : null}
            {draft.trim() ? <IconButton icon="send" title={t('Gửi câu hỏi', 'Send question')} primary onPress={() => void send()}
              disabled={!models || needsReview || readOnly || loading || attaching || recording || preparing} /> : null}
          </>}
        </View>
      </View>
    </KeyboardAvoidingView>
    {drawer ? <ChatDrawer close={() => setDrawer(false)} newChat={newChat} /> : null}
    {modelSheet ? <ChatSheet title={t('Mô hình trả lời', 'Chat model')} close={() => setModelSheet(false)}>
      {!models ? <State busy={availability.busy} error={availability.error} retry={availability.reload} /> : null}
      {(['auto', 'gemini', 'qwen'] as const).map(value => {
        const unavailable = value !== 'auto' && models?.[value].status !== 'ready';
        const disabled = busy || !models?.user_selection || unavailable;
        const status = models?.gemini.status ?? 'unavailable';
        const description = unavailable && value === 'gemini'
          ? geminiStatusLabel(status, t)
          : unavailable ? t('Tạm thời không khả dụng.', 'Temporarily unavailable.') : t(...modelDescription[value]);
        return <Pressable key={value} accessibilityRole="button" accessibilityState={{ disabled, selected: selectedMode === value }}
          disabled={disabled} style={[local.sheetRow, { borderColor: colors.border, opacity: disabled ? 0.6 : 1 }]}
          onPress={() => { setMode(value); setModelSheet(false); void selectionAsync().catch(() => undefined); }}>
          <View style={styles.flex}><Label>{displayModel(value)}</Label><Label quiet>{description}</Label></View>
          {selectedMode === value ? <Text style={{ color: colors.accent }}>✓</Text> : null}
        </Pressable>;
      })}
    </ChatSheet> : null}
    {citations ? <ChatSheet title={t('Nguồn trích dẫn', 'Citations')} close={() => setCitations(undefined)}>
      {citations.map((citation, index) => citation.source_id ? <Pressable key={index} accessibilityRole="button"
        style={[local.sheetRow, { borderColor: colors.border }]} onPress={() => {
          setCitations(undefined);
          router.push({ pathname: '/document', params: { id: citation.source_id!, chunk: citation.chunk_key,
            title: citation.title || citation.source } });
        }}><View style={styles.flex}>
          <Label>{index + 1}. {citation.title || citation.source || t('Tài liệu', 'Document')}</Label>
          {citation.text ? <Text numberOfLines={4} style={[local.modeLabel, { color: colors.quiet }]}>{citation.text}</Text> : null}
        </View><TabIcon name="chevron" color={colors.accent} /></Pressable> : null)}
    </ChatSheet> : null}
  </SafeAreaView>;
}

function ChatSheet({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const { colors } = useTheme();
  const t = useInterfaceText();
  return <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={[styles.flex, { backgroundColor: colors.background }]}>
      <View style={local.header}>
        <Label role="header">{title}</Label><IconButton icon="close" title={t('Đóng', 'Close')} onPress={close} />
      </View>
      <ScrollView contentContainerStyle={local.sheetContent}>{children}</ScrollView>
    </SafeAreaView>
  </Modal>;
}

function MenuAction({ icon, title, disabled, onPress }: {
  icon: 'camera' | 'image' | 'file' | 'library'; title: string; disabled?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [local.menuRow, { opacity: disabled ? 0.42 : 1, backgroundColor: pressed ? colors.elevated : 'transparent' }]}>
    <TabIcon name={icon} color={colors.accent} /><Label>{title}</Label>
  </Pressable>;
}

const local = StyleSheet.create({
  header: { minHeight: appHeaderHeight, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  headerTitle: { fontSize: 16, fontWeight: '700', letterSpacing: -0.25 },
  modeLabel: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  modeButton: { minHeight: 44, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  turn: { gap: 12 }, question: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, maxWidth: '88%', alignSelf: 'flex-end' },
  answer: { gap: 8, paddingVertical: 7 },
  empty: { flexGrow: 1, justifyContent: 'center', paddingBottom: 18 },
  starters: { gap: 8 },
  greeting: { fontSize: 26, lineHeight: 34, letterSpacing: -0.5, fontWeight: '700', marginBottom: 12 },
  suggestion: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 13 },
  composer: { paddingHorizontal: 14, paddingBottom: 8, gap: 4 },
  retryActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  detailButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  inputFrame: { minHeight: 54, flexDirection: 'row', alignItems: 'flex-end', padding: 4, borderRadius: 23,
    borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, fontSize: 16, maxHeight: 105, minHeight: 44, paddingVertical: 12, paddingHorizontal: 5 },
  attachment: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10, gap: 6 },
  popover: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 8, gap: 4 },
  menuRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 10, borderRadius: 8, gap: 11 },
  sheetContent: { paddingHorizontal: 18, paddingBottom: 22 },
  sheetRow: { flexDirection: 'row', minHeight: 58, alignItems: 'center', gap: 13, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  citationChip: { minHeight: 44, alignSelf: 'flex-start', paddingHorizontal: 10, gap: 6, borderRadius: 14, flexDirection: 'row', alignItems: 'center' },
});

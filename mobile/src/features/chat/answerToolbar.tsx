import { selectionAsync } from 'expo-haptics';
import { ActionSheetIOS, Pressable, StyleSheet, View } from 'react-native';
import type { Feedback } from '../../api/types';
import { useInterfaceText } from '../../auth/session';
import { TabIcon, type IconName } from '../../ui/tabIcon';
import { useTheme } from '../../ui/theme';

type Action = { title: string; run: () => void };
type Vote = { value?: Feedback; busy: boolean; onChange: (value: Feedback) => void };
type Playback = { state: 'starting' | 'reading' | 'paused'; togglePause: () => void; stop: () => void };

export function AnswerToolbar({ copy, read, playback, vote, more }: {
  copy?: () => void; read: () => void; playback?: Playback; vote?: Vote; more?: readonly Action[];
}) {
  const { dark } = useTheme();
  const t = useInterfaceText();
  return <View style={local.row}>
    {copy ? <ActionButton icon="copy" title={t('Sao chép', 'Copy')} onPress={copy} /> : null}
    {playback ? <>
      <ActionButton icon={playback.state === 'paused' ? 'play' : 'pause'}
        title={playback.state === 'paused' ? t('Tiếp tục đọc', 'Resume reading') : t('Tạm dừng đọc', 'Pause reading')}
        disabled={playback.state === 'starting'} onPress={playback.togglePause} />
      <ActionButton icon="stop" title={t('Dừng đọc', 'Stop reading')} onPress={playback.stop} />
    </> : <ActionButton icon="volume" title={t('Đọc to', 'Read aloud')} onPress={read} />}
    {vote ? <>
      <ActionButton icon="thumbsUp" title={vote.value === 'like' ? t('Bỏ đánh giá hữu ích', 'Remove helpful vote') : t('Hữu ích', 'Helpful')}
        selected={vote.value === 'like'} disabled={vote.busy}
        onPress={() => vote.onChange(vote.value === 'like' ? null : 'like')} />
      <ActionButton icon="thumbsDown" title={vote.value === 'dislike' ? t('Bỏ đánh giá chưa hữu ích', 'Remove not helpful vote') : t('Chưa hữu ích', 'Not helpful')}
        selected={vote.value === 'dislike'} disabled={vote.busy}
        onPress={() => vote.onChange(vote.value === 'dislike' ? null : 'dislike')} />
    </> : null}
    {more?.length ? <ActionButton icon="more" title={t('Tùy chọn câu trả lời', 'Answer options')} onPress={() => {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [t('Hủy', 'Cancel'), ...more.map(action => action.title)], cancelButtonIndex: 0, userInterfaceStyle: dark ? 'dark' : 'light' },
        index => more[index - 1]?.run(),
      );
    }} /> : null}
  </View>;
}

function ActionButton({ title, icon, onPress, selected, disabled }: {
  title: string; icon: IconName; onPress: () => void; selected?: boolean; disabled?: boolean;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title}
    accessibilityState={{ selected, disabled }} disabled={disabled}
    onPress={() => {
      void selectionAsync().catch(() => undefined);
      onPress();
    }}
    style={({ pressed }) => [local.button, {
      backgroundColor: selected || pressed ? colors.elevated : 'transparent',
      opacity: disabled ? 0.58 : 1,
    }]}>
    <TabIcon name={icon} size={19} color={selected
      ? (icon === 'thumbsDown' ? colors.danger : colors.accent)
      : colors.quiet} />
  </Pressable>;
}

const local = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  button: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
});

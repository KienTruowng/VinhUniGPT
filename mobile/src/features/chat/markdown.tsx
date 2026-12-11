import { setStringAsync } from 'expo-clipboard';
import { memo, useMemo } from 'react';
import { View, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';
import { Renderer, useMarkdown } from 'react-native-marked';
import { Button } from '../../ui/primitives';
import { useTheme } from '../../ui/theme';

// Keep document/model-controlled content local. Links and images render as text.
class InlineRenderer extends Renderer {
  constructor(private readonly allowCopy: boolean) { super({ selectable: false }); }

  code(text: string, language?: string, containerStyle?: ViewStyle, textStyle?: TextStyle) {
    const content = super.code(text, language, containerStyle, textStyle);
    return this.allowCopy ? <View key={this.getKey()} style={{ gap: 4 }}>
      <Button title="Sao chép mã" onPress={() => void setStringAsync(text).catch(() => undefined)} />
      {content}
    </View> : content;
  }

  link(children: Parameters<Renderer['link']>[0], _url: string, style?: TextStyle) {
    return this.text(children, style);
  }
  image(_url: string, alt?: string, _style?: ImageStyle) {
    return alt ? this.text(alt) : null;
  }
  linkImage(_url: string, _image: string, alt?: string) {
    return alt ? this.text(alt) : null;
  }
}

export const Markdown = memo(function Markdown({ text, allowCopy = false }: { text: string; allowCopy?: boolean }) {
  const { dark } = useTheme();
  const renderer = useMemo(() => new InlineRenderer(allowCopy), [allowCopy]);
  const nodes = useMarkdown(text, { renderer, colorScheme: dark ? 'dark' : 'light' });
  return <View>{nodes}</View>;
});

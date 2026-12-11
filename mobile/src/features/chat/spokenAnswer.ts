import { MarkedLexer, type Token, type Tokens } from 'react-native-marked';

function tokenSpeech(token: Token): string {
  switch (token.type) {
    case 'code':
    case 'html':
    case 'hr':
      return '';
    case 'br':
    case 'space':
      return ' ';
    case 'list':
      return (token as Tokens.List).items.map(tokenSpeech).join(' ');
    case 'table': {
      const { header, rows } = token as Tokens.Table;
      return [header, ...rows].map(row => row.map(cell => cell.tokens.map(tokenSpeech).join('')).join(', ')).join('. ');
    }
    default:
      if ('tokens' in token && Array.isArray(token.tokens)) return token.tokens.map(tokenSpeech).join('');
      return 'text' in token && typeof token.text === 'string' ? token.text : '';
  }
}

export function spokenAnswer(markdown: string): string {
  return MarkedLexer(markdown).map(tokenSpeech).join(' ')
    .replace(/\s*\[\d+\](?:\[\d+\])*/gu, '')
    .replace(/\s+/gu, ' ').trim();
}

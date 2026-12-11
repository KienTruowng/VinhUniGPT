import type { Citation, Origin, Turn } from '../../api/types';
import type { SSEFrame } from '../../api/sse';

export type LiveTurn = {
  turn: Turn; messageId?: string; conversationId?: string; error?: string; ended: boolean; reduced: boolean;
};

export function applyChatFrame(live: LiveTurn, frame: SSEFrame): LiveTurn {
  const { turn } = live;
  switch (frame.type) {
    case 'message_id':
      return typeof frame.message_id === 'string'
        ? { ...live, messageId: frame.message_id, turn: { ...turn, message_id: frame.message_id } } : live;
    case 'id':
      return typeof frame.id === 'string' && /^[a-f0-9-]{36}$/i.test(frame.id)
        ? { ...live, conversationId: frame.id } : live;
    case 'answer':
      return typeof frame.answer === 'string' && turn.metadata?.error_code !== 'document_access_changed'
        ? { ...live, turn: { ...turn, response: (turn.response ?? '') + frame.answer } } : live;
    case 'answer_origin': {
      const { provider, model, fallback } = frame;
      if (!['qwen', 'gemini', 'structured'].includes(String(provider))) return live;
      const origin: Origin = { provider: provider as Origin['provider'], model: typeof model === 'string' ? model : undefined,
        ...(fallback === 'local_context' || fallback === 'provider_unavailable' ? { fallback } : {}) };
      return { ...live, turn: { ...turn, metadata: { ...turn.metadata, answer_origin: origin } } };
    }
    case 'source':
      return Array.isArray(frame.source) && turn.metadata?.error_code !== 'document_access_changed'
        ? { ...live, turn: { ...turn, sources: frame.source.filter(x => x && typeof x === 'object') as Citation[] } } : live;
    case 'document_selection_reduced':
      return { ...live, reduced: true };
    case 'error': {
      const revoked = frame.code === 'document_access_changed';
      return { ...live, error: typeof frame.error === 'string' ? frame.error : 'Máy chủ không hoàn tất câu trả lời.',
        turn: { ...turn, response: revoked ? '' : turn.response, sources: revoked ? [] : turn.sources,
          metadata: { ...turn.metadata, error_code: typeof frame.code === 'string' ? frame.code : undefined } } };
    }
    case 'end':
      return { ...live, ended: true, turn: turn.response?.trim() ? turn : { ...turn, sources: [] } };
    default:
      return live;
  }
}

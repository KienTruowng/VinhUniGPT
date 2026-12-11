export const universityModes = ['auto', 'gemini', 'qwen'] as const;
export type UniversityMode = (typeof universityModes)[number];

export type ProviderStatus =
  | 'ready'
  | 'notConfigured'
  | 'disabled'
  | 'egressLocked'
  | 'adminLocked'
  | 'roleDisabled'
  | 'approvalRequired'
  | 'approvalPending'
  | 'accessDenied'
  | 'accessRevoked'
  | 'optedOut'
  | 'connected'
  | 'unavailable';

export type UniversityModelAvailability = {
  default_mode: UniversityMode;
  user_selection: boolean;
  qwen: { model: string; status: ProviderStatus };
  gemini: { model: string; status: ProviderStatus; accepted_for_auto: boolean };
  preferences?: {
    gemini_opt_in: boolean;
    default_mode: UniversityMode | null;
    access: 'none' | 'pending' | 'granted' | 'denied' | 'revoked';
    permission: 'allowed' | ProviderStatus;
  };
};

export const universityModelPath = '/api/vinhgpt/llm';
export const universityPreferencesChanged = 'vinhunigpt:ai-preferences-changed';

export function allowedUniversityMode(
  value: string | undefined,
  availability: UniversityModelAvailability,
): UniversityMode | undefined {
  if (!availability.user_selection) return undefined;
  if (value === 'auto') return value;
  if (value === 'gemini' || value === 'qwen') {
    return availability[value].status === 'ready' ? value : undefined;
  }
  return undefined;
}

export type AnswerOrigin = {
  provider: 'gemini' | 'qwen' | 'structured';
  model?: string;
  fallback?: 'local_context' | 'provider_unavailable';
};

export function answerOrigin(raw: unknown): AnswerOrigin | undefined {
  if (!raw || typeof raw !== 'object' || !('provider' in raw)) return;
  const { provider } = raw;
  if (provider === 'structured') return { provider };
  if (
    (provider === 'gemini' || provider === 'qwen') &&
    'model' in raw &&
    typeof raw.model === 'string'
  ) {
    const fallback = 'fallback' in raw ? raw.fallback : undefined;
    return {
      provider,
      model: raw.model,
      ...((fallback === 'local_context' ||
        fallback === 'provider_unavailable') && { fallback }),
    };
  }
}

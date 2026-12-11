export type Role = 'student' | 'staff' | 'admin';
export type Mode = 'auto' | 'gemini' | 'qwen';
export type Feedback = 'like' | 'dislike' | null;
export type Scope = 'personal' | 'public' | 'staff_only' | 'admin_only';
export type Status = 'ready' | 'processing' | 'failed';
export type InterfaceLanguage = 'vi' | 'en';
export type Profile = { user_id: string; university_role: Role | null; name?: string; email?: string;
  ui_language?: string | null; in_app_notifications?: boolean };
export type Availability = {
  default_mode: Mode;
  user_selection: boolean;
  qwen: { model: string; status: string };
  gemini: { model: string; status: string; accepted_for_auto: boolean };
  preferences?: {
    gemini_opt_in: boolean; default_mode: Mode | null;
    access: 'none' | 'pending' | 'granted' | 'denied' | 'revoked'; permission: string;
  };
};
export type Origin = { provider: 'qwen' | 'gemini' | 'structured'; model?: string;
  fallback?: 'local_context' | 'provider_unavailable' };
export type Original = { id: string; name: string; kind?: 'pdf' | 'docx' };
export type LibraryMetadata = {
  title?: string; number?: string; document_type?: string; description?: string; issuer?: string;
  issued_on?: string; signed_on?: string; effective_on?: string; category?: string;
  effective_state?: string; pages?: number; keywords?: string[];
};
export type Source = {
  id: string; name: string; scope: Scope; status: Status;
  metadata: LibraryMetadata;
  can_edit_metadata?: boolean;
  pdfs: Original[]; word_files?: Original[];
};
export type Catalog = { sources: Source[]; has_more: boolean };
export type Citation = { source_id?: string; chunk_key?: string; title?: string; text?: string; source?: string };
export type Turn = {
  prompt?: string | null; response?: string | null; timestamp?: string; message_id?: string;
  feedback?: Feedback;
  attachments?: { id: string; fileName: string }[];
  sources?: Citation[]; status?: string; compression_summary?: boolean;
  metadata?: { answer_origin?: Origin; error_code?: string; error?: string; history_withheld?: boolean };
};
export type Conversation = { id: string; name: string; date: string; unread?: boolean; match_snippet?: string };
export type ConversationDetail = { queries: Turn[]; agent_id?: string | null };
export type Proposal = { source_id: string; name: string; scope: Scope; status: string; author_note: string;
  review_note: string; pdfs?: Original[]; word_files?: Original[]; draft_metadata?: LibraryMetadata };
export type UserEvent = { type: string; data?: Record<string, unknown> };

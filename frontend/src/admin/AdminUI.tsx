import { adminText } from './adminText';
import type { VariantProps } from 'class-variance-authority';
import i18next from 'i18next';

import { EmptyState } from '@/components/ui/empty-state';
import type { badgeVariants } from '../components/ui/badge';
import {
  EMPTY_VALUE,
  formatDateOnly,
  formatRelative,
  formatTimestamp,
  intlLocale,
} from '../utils/dateTimeUtils';

/** A failed admin fetch: a red message with a Retry that re-runs the fetch. */
export function LoadError({
  message = adminText('failed_to_load'),
  onRetry,
}: {
  message?: string;
  onRetry: () => void;
}) {
  return (
    <EmptyState
      tone="destructive"
      size="sm"
      illustration="none"
      title={message}
      onRetry={onRetry}
    />
  );
}

/** The email on file, or null when there is none. */
function emailOf(email?: string | null): string | null {
  return email?.trim() || null;
}

/** How a confirm or a dialog title names a user: the email, else the id. */
export function userName(userId: string, email?: string | null): string {
  return emailOf(email) ?? userId;
}

/**
 * A user in an admin table: the label (the server's name for the account:
 * the email, or "Team <name>" for a team's own account), else the email on
 * file, over the full user id; or the id alone. Admins filter and set
 * quotas by the id, so it is never cut.
 */
export function UserIdentity({
  userId,
  email,
  label,
}: {
  userId: string;
  email?: string | null;
  label?: string | null;
}) {
  const mail = emailOf(label) ?? emailOf(email);
  if (!mail) {
    return <span className="font-mono text-xs wrap-anywhere">{userId}</span>;
  }
  return (
    <span className="flex min-w-0 flex-col">
      <span className="wrap-anywhere">{mail}</span>
      <span className="text-muted-foreground font-mono text-xs wrap-anywhere">
        {userId}
      </span>
    </span>
  );
}

// Audit-feed pills render as Badge; these helpers pick its variant.
type Tone = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

/** Date and time, or the em dash: the app's shared `formatTimestamp`. */
export const fmtDate = formatTimestamp;

export function fmtDateShort(value?: string | null): string {
  return value ? formatDateOnly(value) : EMPTY_VALUE;
}

/** "3 minutes ago" in the UI language; `never` when there is no value. */
export function fmtRelative(value?: string | null): string {
  if (!value) return adminText('never');
  return formatRelative(value) ?? String(value);
}

export function fmtNumber(n?: number | null): string {
  return new Intl.NumberFormat(intlLocale(i18next.resolvedLanguage)).format(
    n ?? 0,
  );
}

/**
 * USD, with enough precision that a fraction of a cent is not rendered as $0.
 * An instance on a cheap model can run whole days under a dollar, and "$0"
 * next to a cost quota reads as "nothing is being counted".
 */
export function fmtUsd(n?: number | null): string {
  const value = n ?? 0;
  const digits = value !== 0 && Math.abs(value) < 0.01 ? 4 : 2;
  return new Intl.NumberFormat(intlLocale(i18next.resolvedLanguage), {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  }).format(value);
}

/** Milliseconds as ms or s, or an em dash when nothing was measured. */
export function fmtMs(n?: number | null): string {
  if (n === null || n === undefined) return EMPTY_VALUE;
  return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`;
}

// Humanized event labels + semantic color tier, shared by the activity feed
// and the user-detail modal so the same event reads identically everywhere.
// Unknown names fall back to a title-cased form of the name itself, so an
// event added by a newer release is still legible here.
const EVENT_LABELS: Record<string, string> = {
  oidc_login: 'login',
  oidc_login_denied: 'login_denied',
  oidc_refresh: 'token_refresh',
  backchannel_logout: 'logout_sso',
  role_granted: 'admin_granted',
  role_revoked: 'admin_revoked',
  vinhgpt_role_granted: 'university_role_granted',
  vinhgpt_role_changed: 'university_role_changed',
  vinhgpt_local_login: 'login',
  vinhgpt_local_logout: 'local_logout',
  vinhgpt_local_sessions_revoked: 'local_sessions_revoked',
  vinhgpt_local_account_created: 'account_created',
  vinhgpt_local_account_renamed: 'account_renamed',
  vinhgpt_local_password_reset: 'password_reset',
  vinhgpt_local_password_changed: 'password_changed',
  vinhgpt_local_account_enabled: 'activated',
  vinhgpt_local_account_disabled: 'deactivated',
  vinhgpt_local_demo_account_configured: 'demo_account_configured',
  admin_user_deactivated: 'deactivated',
  admin_user_activated: 'activated',
  admin_sessions_revoked: 'sessions_revoked',
  scim_created: 'provisioned',
  scim_deactivated: 'deactivated_scim',
  scim_reactivated: 'activated_scim',
  quota_policy_set: 'quota_set',
  quota_policy_deleted: 'quota_removed',
  connector_policy_set: 'connector_policy_changed',
  source_defaults_set: 'source_defaults_changed',
  agent_defaults_set: 'agent_defaults_changed',
  model_defaults_set: 'model_defaults_changed',
  guardrails_settings_set: 'guardrails_changed',
  pat_created: 'token_created',
  pat_revoked: 'token_revoked',
  pat_regenerated: 'token_regenerated',
  'team.create': 'team_created',
  'team.delete': 'team_deleted',
  'team.member_add': 'member_added',
  // Older rows; the event is `team.member_role_changed` now.
  'team.member_role': 'member_role_changed',
  'team.member_role_changed': 'member_role_changed',
  'team.member_remove': 'member_removed',
  'team.share': 'resource_shared',
  'team.unshare': 'resource_unshared',
  'team.transfer_owner': 'ownership_transferred',
  'team.item_moved_in': 'item_moved_into_team',
  'team.item_moved_out': 'item_moved_out_of_team',
  'team.folder_moved_in': 'folder_moved_into_team',
  'team.folder_moved_out': 'folder_moved_out_of_team',
  'team.schedule_taken_over': 'schedule_taken_over',
  'team.outside_access_taken_over': 'outside_access_taken_over',
  'team.chats_exported': 'team_chats_exported',
  'team.outside_policy_changed': 'outside_policy_changed',
  'team.item_shared_with_team': 'item_shared_with_another_team',
  'team.item_unshared_from_team': 'item_unshared_from_another_team',
  'team.connection_added': 'team_account_connected',
  'team.connection_reconnected': 'team_account_reconnected',
  'team.connection_disconnected': 'team_account_disconnected',
  'team.connection_removed': 'team_account_removed',
  'team.model_added': 'team_model_added',
  'team.model_updated': 'team_model_changed',
  'team.model_removed': 'team_model_removed',
  'source.created': 'source_created',
  'source.deleted': 'source_deleted',
  'source.reingested': 'source_reingested',
  'agent.created': 'agent_created',
  'agent.updated': 'agent_updated',
  'agent.deleted': 'agent_deleted',
  'agent.key_regenerated': 'agent_key_rotated',
  'conversation.deleted': 'conversation_deleted',
  'conversation.deleted_all': 'all_conversations_deleted',
  'device.run_command': 'device_command',
  'tool_call.approved': 'tool_call_approved',
  'tool_call.denied': 'tool_call_denied',
  'tool.action_permission_changed': 'tool_permission_changed',
  'request.created': 'request_made',
  'request.answered': 'request_answered',
  'request.expired': 'request_expired',
  'request.cancelled': 'request_cancelled',
  'guardrail.input': 'guardrail_input',
  'guardrail.retrieval': 'guardrail_retrieval',
  'guardrail.tool_result': 'guardrail_tool_result',
  'guardrail.output': 'guardrail_output',
  'guardrail.attachment': 'guardrail_attachment',
};

/**
 * How an audit event reads. A team model added by copying a person's own
 * (`detail.copied`) says so.
 *
 * Args:
 *   event: The event name.
 *   detail: The row's metadata, when the caller has it.
 *
 * Returns:
 *   The label.
 */
export function eventLabel(
  event: string,
  detail?: Record<string, unknown> | null,
): string {
  if (event === 'team.model_added' && detail?.copied === true)
    return adminText('team_model_copied_from_personal');
  const known = EVENT_LABELS[event];
  if (known) return adminText(known);
  // "source.reingested" -> "Source reingested"
  return event.replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

// Events that describe something being taken away or refused.
const DANGER_EVENTS = new Set([
  'oidc_login_denied',
  'admin_user_deactivated',
  'scim_deactivated',
  'source.deleted',
  'agent.deleted',
  'conversation.deleted',
  'conversation.deleted_all',
  'team.delete',
]);

const WARNING_EVENTS = new Set([
  'role_revoked',
  'admin_sessions_revoked',
  'pat_revoked',
  'agent.key_regenerated',
  'quota_policy_deleted',
  'team.member_remove',
  'team.unshare',
  'team.item_unshared_from_team',
  'team.connection_disconnected',
  'team.connection_removed',
  'team.model_removed',
]);

export function eventTone(event: string): Tone {
  if (DANGER_EVENTS.has(event)) return 'destructive';
  if (event === 'role_granted') return 'default';
  if (WARNING_EVENTS.has(event)) return 'warning';
  return 'neutral';
}

// Category facet colors. Mirrors docsgpt/audit_events.py.
const CATEGORY_TONES: Record<string, Tone> = {
  identity: 'outline',
  access: 'default',
  config: 'warning',
  data: 'success',
  device: 'warning',
  safety: 'destructive',
  other: 'neutral',
};

export function categoryTone(category: string): Tone {
  return CATEGORY_TONES[category] ?? 'neutral';
}

export function categoryLabel(category: string): string {
  return Object.hasOwn(CATEGORY_TONES, category)
    ? adminText(`audit_category_${category}`)
    : category;
}

// Outcome values the two side journals actually write.
//
// guardrail_events.outcome is "triggered" / "not_evaluated"
// (guardrails/runtime.py) and its .action carries flag/block; the device feed
// writes decision="dispatched" (agents/tools/remote_device.py). An earlier
// map here guessed at blocked/denied/allowed, none of which are ever
// produced, so every outcome rendered neutral grey -- including a guardrail
// that fired, which is the one signal the merged feed exists to surface.
const OUTCOME_TONES: Record<string, Tone> = {
  triggered: 'destructive',
  not_evaluated: 'neutral',
  dispatched: 'success',
};

export function outcomeTone(outcome: string): Tone {
  return OUTCOME_TONES[outcome] ?? 'neutral';
}

const OUTCOME_LABELS: Record<string, string> = {
  triggered: 'triggered',
  not_evaluated: 'not_evaluated',
  dispatched: 'dispatched',
};

export function outcomeLabel(outcome: string): string {
  return (
    (OUTCOME_LABELS[outcome]
      ? adminText(OUTCOME_LABELS[outcome])
      : undefined) ??
    outcome.replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
  );
}

// 127.0.0.1 / ::1 are noise in dev — collapse to a muted "local" chip so real
// external IPs stand out in the audit feed.
export function isLoopback(ip?: string | null): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

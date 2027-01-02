import type { ColumnType, Generated } from 'kysely';

/**
 * Row types for the tables created by db/migrations. Keep in step with the SQL:
 * the migration files are the source of truth for the schema.
 */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

export interface SchemaMigrationsTable {
  version: string;
  checksum: string;
  applied_at: Generated<Date>;
}

/** Optional on insert (nullable or defaulted column added by a later migration). */
type Opt<T> = ColumnType<T, T | undefined, T>;
/** Optional nullable column. */
type OptNull<T> = ColumnType<T | null, T | null | undefined, T | null>;
type Json = ColumnType<unknown, string | undefined, string>;
/** numeric columns come back from pg as strings. */
type Numeric = ColumnType<string | null, string | number | null | undefined, string | number | null>;

export interface RetailersTable {
  id: Generated<string>;
  legal_name: string;
  is_synthetic: Generated<boolean>;
  created_at: Generated<Date>;
  // 0004_retail_billing
  country_code: OptNull<string>;
  trade_name: OptNull<string>;
  billing_email: OptNull<string>;
  whatsapp_billing_opt_in: Opt<boolean>;
  tax_registered: OptNull<boolean>;
  created_by: OptNull<string>;
  registered_at: OptNull<Date>;
  // 0006_programs_ledger
  contact_email_verified_at: OptNull<Date>;
  contact_email_verified_address: OptNull<string>;
}

export interface BrandsTable {
  id: Generated<string>;
  retailer_id: string;
  name: string;
  created_at: Generated<Date>;
  third_party_brand: Opt<boolean>;
}

export type ShopLifecycle = 'draft' | 'pending_verification' | 'active' | 'rejected' | 'removed';
export type ProfileStatus = 'not_submitted' | 'pending_moderation' | 'approved' | 'rejected';

export interface ShopsTable {
  id: Generated<string>;
  retailer_id: string;
  brand_id: string;
  name: string;
  time_zone: string;
  created_at: Generated<Date>;
  // 0004_retail_billing
  lifecycle_status: Opt<ShopLifecycle>;
  address_line: OptNull<string>;
  city: OptNull<string>;
  country_code: OptNull<string>;
  latitude: Numeric;
  longitude: Numeric;
  floor_unit: OptNull<string>;
  profile_status: Opt<ProfileStatus>;
  profile_reason: OptNull<string>;
  activated_at: OptNull<Date>;
  // 0010_checkout_corrections
  pos_parking: Opt<'supported' | 'unsupported' | 'unknown'>;
}

export interface JobsTable {
  id: Generated<string>;
  kind: string;
  payload: ColumnType<unknown, string, string>;
  status: Generated<'queued' | 'running' | 'succeeded' | 'failed' | 'dead'>;
  run_at: Timestamp;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  locked_by: string | null;
  locked_until: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OutboxTable {
  id: Generated<string>;
  event_id: Generated<string>;
  topic: string;
  payload: ColumnType<unknown, string, string>;
  created_at: Generated<Date>;
  published_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  attempts: Generated<number>;
  // 0004_retail_billing
  next_attempt_at: OptNull<Date>;
  last_error: OptNull<string>;
  dead_at: OptNull<Date>;
}

export interface WorkerHeartbeatsTable {
  worker_id: string;
  started_at: Timestamp;
  last_beat_at: Timestamp;
  beats: ColumnType<string, number, number | string>;
}

// 0002_identity

export type SignInMethod = 'google' | 'apple' | 'facebook' | 'phone';
export type StaffRole = 'owner' | 'manager' | 'cashier';

export interface UsersTable {
  id: Generated<string>;
  display_name: string | null;
  status: Generated<'active' | 'disabled'>;
  is_synthetic: Generated<boolean>;
  created_at: Generated<Date>;
  disabled_at: Date | null;
}

export interface LinkedIdentitiesTable {
  id: Generated<string>;
  user_id: string;
  method: SignInMethod;
  issuer: string;
  subject: string;
  upstream_provider: string | null;
  upstream_subject: string | null;
  linked_at: Timestamp;
  last_sign_in_at: Timestamp | null;
  unlinked_at: Timestamp | null;
}

export interface VerifiedPhonesTable {
  id: Generated<string>;
  user_id: string;
  e164: string;
  status: Generated<'active' | 'released'>;
  verified_via: 'whatsapp_code' | 'provider_claim';
  verified_at: Timestamp;
  released_at: Timestamp | null;
  release_reason: 'user_released' | 'replaced' | 'user_disabled' | 'support' | null;
}

export interface PhoneChallengesTable {
  id: Generated<string>;
  purpose: 'sign_in' | 'verify' | 'deletion_request' | 'identity_change';
  e164: string;
  user_id: string | null;
  code_digest: string;
  attempts: Generated<number>;
  max_attempts: number;
  created_at: Timestamp;
  expires_at: Timestamp;
  consumed_at: Timestamp | null;
  superseded_at: Timestamp | null;
  /** 0003: the key behind code_digest; null for challenges that can never be confirmed. */
  code_key_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** 0019, 0020: the session and the linked method a code that proves who you are belongs to; null for the others. */
  session_id: OptNull<string>;
  identity_id: OptNull<string>;
  /** 0020: the one change of the sign-in methods a code for `identity_change` was asked for. */
  change_operation: OptNull<'add' | 'remove'>;
  change_method: OptNull<Exclude<SignInMethod, 'phone'>>;
  change_identity_id: OptNull<string>;
}

export type SessionRevokeReason =
  'sign_out' | 'sign_out_all' | 'refresh_reuse' | 'user_disabled' | 'identity_unlinked' | 'support';

export interface SessionsTable {
  id: Generated<string>;
  user_id: string;
  identity_id: string | null;
  client_kind: 'web' | 'mobile';
  access_token_digest: string;
  access_expires_at: Timestamp;
  refresh_token_digest: string;
  previous_refresh_digest: string | null;
  csrf_token_digest: string | null;
  refresh_count: Generated<number>;
  created_at: Timestamp;
  authenticated_at: Timestamp;
  mfa_verified_at: Timestamp | null;
  idle_expires_at: Timestamp;
  expires_at: Timestamp;
  revoked_at: Timestamp | null;
  revoke_reason: SessionRevokeReason | null;
  active_retailer_id: string | null;
  active_shop_id: string | null;
  /** 0019: the proof of identity for a deletion request, and the newest authentication accepted for one. */
  deletion_proved_at: OptNull<Date>;
  deletion_proof_identity_id: OptNull<string>;
  deletion_proof_latest: OptNull<Date>;
}

/** 0020: the proof of identity for one change of the sign-in methods, one row for each session that gave one. */
export interface IdentityChangeProofsTable {
  session_id: string;
  change_operation: OptNull<'add' | 'remove'>;
  change_method: OptNull<Exclude<SignInMethod, 'phone'>>;
  change_identity_id: OptNull<string>;
  proved_at: OptNull<Date>;
  proof_identity_id: OptNull<string>;
  latest: Date;
}

export interface RoleAssignmentsTable {
  id: Generated<string>;
  user_id: string;
  role: StaffRole;
  retailer_id: string;
  shop_id: string | null;
  status: Generated<'active' | 'revoked'>;
  granted_by: string | null;
  granted_at: Timestamp;
  revoked_by: string | null;
  revoked_at: Timestamp | null;
  revoke_reason: string | null;
}

export interface AuditEventsTable {
  id: Generated<string>;
  occurred_at: Timestamp;
  action: string;
  actor_user_id: string | null;
  subject_user_id: string | null;
  retailer_id: string | null;
  shop_id: string | null;
  details: ColumnType<unknown, string | undefined, string>;
}

export interface RateLimitCountersTable {
  bucket: string;
  window_start: Timestamp;
  window_end: Timestamp;
  hits: number;
}

// 0003_auth_hardening

export interface RetiredRefreshTokensTable {
  token_digest: string;
  session_id: string;
  retired_at: Timestamp;
  expires_at: Timestamp;
}

export interface MfaBackupCodeRedemptionsTable {
  user_id: string;
  code_digest: string;
  redeemed_at: Timestamp;
}

// 0004_retail_billing

export interface MarketsTable {
  country_code: string;
  signup_enabled: boolean;
  billing_supported: boolean;
  activation_supported: boolean;
  billing_currency: string | null;
  tax_rate_bps: number;
  tax_confirmed: boolean;
  bank_transfer_supported: boolean;
  verification_policy: string | null;
  /** 0007: IANA zone that dates date-only bank records (bank value dates). */
  time_zone: OptNull<string>;
}

export type PlatformRoleName =
  | 'platform_admin'
  | 'verification_reviewer'
  | 'moderator'
  | 'finance_operator'
  | 'finance_approver'
  /** 0013: reward complaints only (owner decision 51, D13). */
  | 'support_agent';

export interface PlatformStaffAssignmentsTable {
  id: Generated<string>;
  user_id: string;
  role: PlatformRoleName;
  status: Generated<'active' | 'revoked'>;
  granted_by: string | null;
  granted_at: Timestamp;
  revoked_by: OptNull<string>;
  revoked_at: OptNull<Date>;
  revoke_reason: OptNull<string>;
}

export type CaseSubject = 'business' | 'brand' | 'shop';
export type CaseStatus = 'draft' | 'pending_review' | 'info_requested' | 'approved' | 'rejected';

export interface VerificationCasesTable {
  id: Generated<string>;
  retailer_id: string;
  subject_kind: CaseSubject;
  brand_id: OptNull<string>;
  shop_id: OptNull<string>;
  policy: string;
  status: CaseStatus;
  assigned_reviewer_id: OptNull<string>;
  created_at: Timestamp;
  submitted_at: OptNull<Date>;
  decided_at: OptNull<Date>;
  decided_by: OptNull<string>;
  decision_reason: OptNull<string>;
  version: Generated<number>;
}

export interface ReviewDecisionsTable {
  id: Generated<string>;
  retailer_id: string;
  case_id: string;
  action:
    | 'created'
    | 'submitted'
    | 'resubmitted'
    | 'claimed'
    | 'released'
    | 'approved'
    | 'info_requested'
    | 'rejected';
  actor_user_id: string | null;
  reason: OptNull<string>;
  occurred_at: Timestamp;
}

export interface EvidenceObjectsTable {
  id: Generated<string>;
  retailer_id: string;
  case_id: string;
  requirement_code: string;
  object_key: string;
  content_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  byte_size: number;
  sha256: string;
  scan_status: 'quarantined' | 'clean' | 'rejected';
  uploaded_by: string;
  uploaded_at: Timestamp;
  scanned_at: OptNull<Date>;
  superseded_at: OptNull<Date>;
  deleted_at: OptNull<Date>;
}

export interface InvitationsTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  role: 'manager' | 'cashier';
  token_digest: string;
  invited_user_id: OptNull<string>;
  status: 'pending' | 'accepted' | 'revoked';
  created_by: string;
  created_at: Timestamp;
  expires_at: Timestamp;
  accepted_by: OptNull<string>;
  accepted_at: OptNull<Date>;
  assignment_id: OptNull<string>;
  revoked_by: OptNull<string>;
  revoked_at: OptNull<Date>;
}

export interface PlansTable {
  id: string;
  catalog_version: number;
  code: 'basic' | 'growth' | 'platinum';
  rank: number;
  currency: string;
  base_monthly_minor: number;
  addon_monthly_minor: number;
  annual_months_charged: number;
  status: 'provisional' | 'approved' | 'retired';
}

export interface PaymentMethodsTable {
  id: Generated<string>;
  retailer_id: string;
  provider: string;
  provider_token: string;
  label: string;
  status: 'active' | 'removed';
  created_at: Timestamp;
}

export type SubscriptionStatusName =
  | 'awaiting_approval'
  | 'awaiting_initial_payment'
  | 'active'
  | 'renewal_pending_confirmation'
  | 'frozen'
  | 'ended';

export interface SubscriptionsTable {
  id: Generated<string>;
  retailer_id: string;
  plan_id: string;
  term_months: 1 | 3 | 12;
  renewal_mode: 'automatic' | 'manual';
  status: SubscriptionStatusName;
  term_started_at: OptNull<Date>;
  paid_through: OptNull<Date>;
  cancel_at_period_end: Opt<boolean>;
  scheduled_plan_id: OptNull<string>;
  payment_method_id: OptNull<string>;
  frozen_at: OptNull<Date>;
  freeze_reason: OptNull<'renewal_failed' | 'manual_unpaid' | 'confirmation_grace_expired'>;
  ended_at: OptNull<Date>;
  version: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CoveredPeriodsTable {
  id: Generated<string>;
  retailer_id: string;
  subscription_id: string;
  plan_id: string;
  term_months: 1 | 3 | 12;
  starts_at: Timestamp;
  ends_at: Timestamp;
  source: 'initial' | 'renewal' | 'extension' | 'upgrade';
  invoice_id: string;
  superseded_at: OptNull<Date>;
  /** 0008: IANA zone whose local calendar counted this period's months; null = UTC calendar. */
  calendar_zone: OptNull<string>;
}

export type SlotStatus =
  'pending_payment' | 'active' | 'removal_scheduled' | 'removed' | 'rejected_refunded' | 'void';

export interface SubscriptionSlotsTable {
  id: Generated<string>;
  retailer_id: string;
  subscription_id: string;
  kind: 'included' | 'addon';
  shop_id: OptNull<string>;
  status: SlotStatus;
  subscribed_at: OptNull<Date>;
  ended_at: OptNull<Date>;
  created_at: Timestamp;
  // 0005
  removal_effective_at: OptNull<Date>;
  /** 0008: when the settlement that confirmed the slot's payment made its benefits live. */
  activated_at: OptNull<Date>;
}

export interface QuotesTable {
  id: Generated<string>;
  retailer_id: string;
  subscription_id: string;
  kind: 'addon' | 'extension' | 'upgrade';
  status: 'open' | 'committed' | 'expired';
  payload: Json;
  total_minor: number;
  currency: string;
  catalog_version: number;
  subscription_version: number;
  created_by: string;
  created_at: Timestamp;
  expires_at: Timestamp;
  committed_at: OptNull<Date>;
}

export type InvoiceKind = 'initial' | 'addon' | 'extension' | 'upgrade' | 'renewal';

export interface InvoicesTable {
  id: Generated<string>;
  retailer_id: string;
  subscription_id: string;
  reference: string;
  kind: InvoiceKind;
  status: 'open' | 'paid' | 'void';
  currency: string;
  plan_id: string;
  term_months: OptNull<1 | 3 | 12>;
  subtotal_minor: number;
  unused_credit_minor: Opt<number>;
  account_credit_minor: Opt<number>;
  tax_minor: Opt<number>;
  tax_rate_bps: Opt<number>;
  tax_confirmed: Opt<boolean>;
  total_minor: number;
  excess_credit_minor: Opt<number>;
  quote_id: OptNull<string>;
  base_subscription_version: OptNull<number>;
  renewal_for: OptNull<Date>;
  service_start: OptNull<Date>;
  service_end: OptNull<Date>;
  due_at: Timestamp;
  paid_at: OptNull<Date>;
  paid_by_attempt_id: OptNull<string>;
  voided_at: OptNull<Date>;
  void_reason: OptNull<string>;
  created_at: Timestamp;
}

export interface InvoiceLinesTable {
  id: Generated<string>;
  retailer_id: string;
  invoice_id: string;
  kind: 'base' | 'addon' | 'unused_credit';
  slot_id: OptNull<string>;
  plan_id: string;
  service_start: Timestamp;
  service_end: Timestamp;
  amount_minor: number;
  source_line_id: OptNull<string>;
  active: Opt<boolean>;
}

export interface AccountCreditsTable {
  id: Generated<string>;
  retailer_id: string;
  amount_minor: number;
  remaining_minor: number;
  currency: string;
  source_kind: 'upgrade_excess' | 'compensation' | 'refund_to_credit';
  source_ref: string;
  source_invoice_id: OptNull<string>;
  source_slot_id: OptNull<string>;
  created_at: Timestamp;
}

export interface CreditApplicationsTable {
  id: Generated<string>;
  retailer_id: string;
  credit_id: string;
  invoice_id: string;
  amount_minor: number;
  created_at: Timestamp;
  released_at: OptNull<Date>;
}

export type AttemptStatus = 'created' | 'pending' | 'uncertain' | 'succeeded' | 'failed' | 'not_settled';
export type AttemptPurpose =
  'initial' | 'addon' | 'extension' | 'upgrade' | 'renewal' | 'renewal_retry' | 'pay_now';

export interface PaymentAttemptsTable {
  id: Generated<string>;
  retailer_id: string;
  invoice_id: string;
  channel: 'hosted_checkout' | 'stored_method' | 'bank_transfer' | 'zero_amount';
  purpose: AttemptPurpose;
  retry_number: Opt<number>;
  status: AttemptStatus;
  amount_minor: number;
  currency: string;
  provider: string;
  provider_reference: OptNull<string>;
  redirect_url: OptNull<string>;
  store_method: Opt<boolean>;
  grace_applies: Opt<boolean>;
  created_by: OptNull<string>;
  created_at: Timestamp;
  uncertain_since: OptNull<Date>;
  next_lookup_at: OptNull<Date>;
  lookup_count: Opt<number>;
  escalated_at: OptNull<Date>;
  captured_at: OptNull<Date>;
  resolved_at: OptNull<Date>;
  failure_code: OptNull<string>;
  // 0005
  lease_until: OptNull<Date>;
}

export interface PaymentLookupsTable {
  id: Generated<string>;
  retailer_id: string;
  attempt_id: string;
  looked_up_at: Timestamp;
  outcome: 'pending' | 'succeeded' | 'failed' | 'not_settled' | 'not_found' | 'error';
}

export interface PaymentEventsTable {
  id: Generated<string>;
  provider: string;
  provider_event_id: string;
  raw_digest: string;
  event_type: string;
  provider_reference: OptNull<string>;
  order_reference: OptNull<string>;
  amount_minor: OptNull<number>;
  currency: OptNull<string>;
  occurred_at: OptNull<Date>;
  received_at: Timestamp;
  processed_at: OptNull<Date>;
  outcome: OptNull<string>;
  attempts: Opt<number>;
}

export interface BankTransfersTable {
  id: Generated<string>;
  retailer_id: string;
  invoice_id: string;
  amount_minor: number;
  currency: string;
  bank_reference: string;
  /**
   * A date column: pg returns a Date at local midnight of the Node process (or a string from other
   * drivers). Read it with `localDateText`; written as "YYYY-MM-DD".
   */
  value_date: ColumnType<Date | string, string, string>;
  status: 'proposed' | 'approved' | 'rejected';
  proposed_by: string;
  approved_by: OptNull<string>;
  decision_reason: OptNull<string>;
  attempt_id: OptNull<string>;
  created_at: Timestamp;
  decided_at: OptNull<Date>;
}

export interface ReconciliationCasesTable {
  id: Generated<string>;
  retailer_id: OptNull<string>;
  attempt_id: OptNull<string>;
  invoice_id: OptNull<string>;
  payment_event_id: OptNull<string>;
  reason: 'uncertain_payment' | 'unmatched_event' | 'amount_mismatch';
  status: 'open' | 'resolution_proposed' | 'resolved';
  opened_at: Timestamp;
  due_at: Timestamp;
  overdue_alerted_at: OptNull<Date>;
  proposed_resolution: OptNull<'settled' | 'not_settled'>;
  proposed_captured_at: OptNull<Date>;
  evidence_reference: OptNull<string>;
  proposal_note: OptNull<string>;
  proposed_by: OptNull<string>;
  proposed_at: OptNull<Date>;
  approved_by: OptNull<string>;
  approved_at: OptNull<Date>;
  resolved_at: OptNull<Date>;
  resolved_by_system: Opt<boolean>;
}

export type RefundStatus =
  | 'suggested'
  | 'pending_approval'
  | 'approved'
  | 'submitted'
  | 'uncertain'
  | 'succeeded'
  | 'failed'
  | 'rejected';

export interface RefundsTable {
  id: Generated<string>;
  retailer_id: string;
  invoice_id: OptNull<string>;
  attempt_id: OptNull<string>;
  slot_id: OptNull<string>;
  reason: 'shop_rejected' | 'duplicate_payment' | 'adjustment';
  destination: 'original_method' | 'account_credit';
  amount_minor: number;
  currency: string;
  status: RefundStatus;
  source_key: string;
  reconciliation: Json;
  proposed_by: OptNull<string>;
  approved_by: OptNull<string>;
  provider_refund_reference: OptNull<string>;
  failure_code: OptNull<string>;
  // 0005
  approval_basis: OptNull<'automatic_rule' | 'dual_control'>;
  proposed_at: OptNull<Date>;
  root_kind: OptNull<'cash' | 'account_credit'>;
  credit_id: OptNull<string>;
  created_at: Timestamp;
  approved_at: OptNull<Date>;
  submitted_at: OptNull<Date>;
  resolved_at: OptNull<Date>;
}

export interface EntitlementCompensationsTable {
  id: Generated<string>;
  retailer_id: string;
  subscription_id: string;
  attempt_id: string;
  invoice_id: string;
  unavailable_from: Timestamp;
  unavailable_until: Timestamp;
  suggested_amount_minor: number;
  amount_minor: OptNull<number>;
  currency: string;
  status: 'suggested' | 'pending_rule_confirmation' | 'proposed' | 'granted' | 'declined';
  proposed_by: OptNull<string>;
  approved_by: OptNull<string>;
  credit_id: OptNull<string>;
  note: OptNull<string>;
  created_at: Timestamp;
  decided_at: OptNull<Date>;
  // 0005
  net_charge_minor: OptNull<number>;
  service_start: OptNull<Date>;
  service_end: OptNull<Date>;
  proposed_at: OptNull<Date>;
  /** 0008: the counted unavailable intervals, `[{ from, until }]` in ISO 8601; null before 0008. */
  unavailable_intervals: ColumnType<unknown, string | null | undefined, string | null>;
}

export interface RenewalRetriesTable {
  id: Generated<string>;
  retailer_id: string;
  invoice_id: string;
  retry_number: 1 | 2;
  due_at: Timestamp;
  status: 'scheduled' | 'done' | 'cancelled' | 'skipped' | 'exhausted';
  attempt_id: OptNull<string>;
  // 0005
  threshold_at: OptNull<Date>;
  decision_reason: OptNull<string>;
  decided_at: OptNull<Date>;
}

export interface RenewalRemindersTable {
  subscription_id: string;
  paid_through: Timestamp;
  sent_at: Timestamp;
}

export interface AccountingEventsTable {
  id: Generated<string>;
  retailer_id: string;
  kind: 'invoice_settled' | 'refund_settled' | 'credit_issued';
  source_id: string;
  amount_minor: number;
  currency: string;
  payload: Json;
  status: 'pending' | 'posted';
  created_at: Timestamp;
  posted_at: OptNull<Date>;
  external_reference: OptNull<string>;
}

export interface RetailerNoticesTable {
  id: Generated<string>;
  retailer_id: string;
  kind: string;
  details: Json;
  created_at: Timestamp;
}

export interface NotificationDeliveriesTable {
  outbox_event_id: string;
  channel: 'email' | 'whatsapp';
  status: 'sent' | 'skipped' | 'failed';
  detail: OptNull<string>;
  delivered_at: Timestamp;
}

export interface IdempotencyRecordsTable {
  actor_user_id: string;
  command: string;
  idempotency_key: string;
  request_hash: string;
  response_status: number;
  response_body: Json;
  created_at: Timestamp;
}

// 0005_billing_corrections

export interface InvoiceLineFundingTable {
  id: Generated<string>;
  retailer_id: string;
  invoice_id: string;
  line_id: string;
  root_kind: 'cash' | 'account_credit';
  attempt_id: OptNull<string>;
  credit_id: OptNull<string>;
  via_line_id: OptNull<string>;
  amount_minor: number;
  created_at: Timestamp;
}

// 0006_programs_ledger

export interface ContactEmailChallengesTable {
  id: Generated<string>;
  retailer_id: string;
  email: string;
  requested_by: string;
  code_digest: string;
  code_key_id: string;
  attempts: Generated<number>;
  max_attempts: number;
  created_at: Timestamp;
  expires_at: Timestamp;
  consumed_at: OptNull<Date>;
  superseded_at: OptNull<Date>;
}

export type ProgramStatus = 'draft' | 'published';
export type ProgramMechanicColumn = 'stamps' | 'visits' | 'points';

/**
 * A bigint column. pg returns int8 as a string; convert it with `safeInteger` (@tornaki/db), which
 * refuses a value JavaScript cannot represent exactly. Written as a number or string.
 */
export type Int8 = ColumnType<string, number | string | bigint, number | string | bigint>;

export interface ProgramsTable {
  id: Generated<string>;
  retailer_id: string;
  brand_id: string;
  status: Generated<ProgramStatus>;
  name: string;
  description: Opt<string>;
  emblem: string;
  mechanic: ProgramMechanicColumn;
  threshold: number;
  stamps_per_item: OptNull<number>;
  /** 0007: the item stamp card's qualifying item; null on programs written before 0007. */
  qualifying_item: OptNull<string>;
  /** 0007 (bigint, string from pg): the Visit card's minimum qualifying transaction spend. */
  min_spend_minor: ColumnType<string | null, number | string | null | undefined, number | string | null>;
  spend_currency: OptNull<'USD' | 'LBP'>;
  /** bigint: returned as a string by pg. */
  unit_minor: ColumnType<string | null, number | string | null | undefined, number | string | null>;
  points_per_unit: OptNull<number>;
  reward_kind: 'item' | 'discount';
  reward_description: string;
  reward_percent: OptNull<number>;
  reward_amount_minor: ColumnType<string | null, number | string | null | undefined, number | string | null>;
  reward_currency: OptNull<'USD' | 'LBP'>;
  sharing: 'sharing' | 'exclusive';
  return_policy: 'honor_until_deadline' | 'pause_until_requalified';
  time_zone: string;
  /**
   * date columns: pg returns a Date at local midnight of the Node process; convert with
   * `localDateText` (@tornaki/db), never toISOString. Written as "YYYY-MM-DD".
   */
  start_date: ColumnType<Date, string, string>;
  end_date: ColumnType<Date, string, string>;
  end_cutoff: string;
  starts_at: Timestamp;
  ends_at: Timestamp;
  draft_revision: Generated<number>;
  current_version: OptNull<number>;
  created_by: string;
  created_at: Timestamp;
  updated_by: string;
  updated_at: Timestamp;
  published_by: OptNull<string>;
  published_at: OptNull<Date>;
}

export interface ProgramShopsTable {
  program_id: string;
  retailer_id: string;
  brand_id: string;
  shop_id: string;
}

export interface ProgramVersionsTable {
  program_id: string;
  retailer_id: string;
  version: number;
  change_kind: 'publication' | 'content_correction' | 'extension';
  terms: Json;
  shop_ids: ColumnType<string[], string[], string[]>;
  ends_at: Timestamp;
  reason: OptNull<string>;
  created_by: string;
  created_at: Timestamp;
}

export type LedgerEntryKind = 'earn' | 'reversal' | 'adjustment';
export type LedgerSourceKind = 'sale' | 'manager_correction' | 'synthetic' | 'outage_claim' | 'return';

export interface LedgerEntriesTable {
  id: Generated<string>;
  retailer_id: string;
  program_id: string;
  program_version: number;
  customer_id: string;
  shop_id: string;
  entry_kind: LedgerEntryKind;
  /** bigint since 0007. */
  quantity: Int8;
  source_kind: LedgerSourceKind;
  source_ref: string;
  earning_inputs: Json;
  reverses_entry_id: OptNull<string>;
  reason: OptNull<string>;
  actor_user_id: OptNull<string>;
  occurred_at: Timestamp;
  recorded_at: Timestamp;
}

export interface ProgramProgressTable {
  program_id: string;
  retailer_id: string;
  customer_id: string;
  /** bigint since 0007. */
  balance: Int8;
  entry_count: number;
  last_entry_id: string;
  completed_at: OptNull<Date>;
  updated_at: Timestamp;
}

export interface ProgramRewardsTable {
  id: Generated<string>;
  program_id: string;
  retailer_id: string;
  customer_id: string;
  program_version: number;
  earned_entry_id: string;
  earned_at: Timestamp;
  /** `earned` is an available reward; 0013 adds `paused` and `collected`. Expiry is derived. */
  status: Generated<RewardStatus>;
  individual_collect_until: OptNull<Date>;
  paused_at: OptNull<Date>;
  collected_at: OptNull<Date>;
  collected_shop_id: OptNull<string>;
  collected_attempt_id: OptNull<string>;
}

export type RewardStatus = 'earned' | 'paused' | 'collected';

// 0007_loyalty_integrity

/** The result each ledger operation returned when it committed (append-only). */
export interface LedgerOperationsTable {
  entry_id: string;
  retailer_id: string;
  program_id: string;
  customer_id: string;
  shop_id: string;
  operation_kind: LedgerEntryKind;
  request_digest: string;
  program_version: number;
  quantity: Int8;
  balance_after: Int8;
  completed_now: boolean;
  reward_id: string | null;
  recorded_at: Timestamp;
}

// 0009_checkout (phase 04; docs/decisions/0017-checkout-transactions.md)

export type SaleStatus =
  | 'issued'
  | 'editing'
  | 'qr_expired'
  | 'scanned'
  | 'parked'
  | 'approved'
  | 'claimed'
  | 'settled'
  | 'voided'
  | 'expired';
export type OfferStatus =
  'none' | 'open' | 'approved' | 'settled' | 'released' | 'closed_without_offer' | 'lapsed';
type DateCol = ColumnType<Date, string, string>;
type Int8Null = ColumnType<
  string | null,
  number | string | bigint | null | undefined,
  number | string | bigint | null
>;

export interface ServiceOutagesTable {
  id: Generated<string>;
  started_at: Timestamp;
  restored_at: Timestamp;
  note: Opt<string>;
  is_synthetic: Opt<boolean>;
  created_at: Timestamp;
}

export interface OffersTable {
  id: Generated<string>;
  retailer_id: string;
  brand_id: string;
  title: string;
  kind: 'capped' | 'customer_specific';
  value_minor: Int8;
  currency: 'USD' | 'LBP';
  earns_loyalty: boolean;
  once_per_number: Opt<boolean>;
  starts_at: Timestamp;
  ends_at: Timestamp;
  global_cap: OptNull<number>;
  global_remaining: OptNull<number>;
  cashier_limit: OptNull<number>;
  is_synthetic: Opt<boolean>;
  created_at: Timestamp;
}

export interface OfferBranchAllocationsTable {
  offer_id: string;
  retailer_id: string;
  shop_id: string;
  allocated: number;
  remaining: number;
}

export interface OfferRecipientsTable {
  offer_id: string;
  retailer_id: string;
  customer_id: string;
}

export interface SalesTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  reference: string;
  issued_by: string;
  create_key: string;
  status: SaleStatus;
  version: Opt<number>;
  purchased_at: Timestamp;
  business_date: DateCol;
  inputs: Json;
  selection: Json;
  pos_can_park: Opt<boolean>;
  offer_id: OptNull<string>;
  offer_status: Opt<OfferStatus>;
  offer_refusal: OptNull<string>;
  receipt_reference: OptNull<string>;
  till_id: OptNull<string>;
  parked_at: OptNull<Date>;
  park_expires_at: OptNull<Date>;
  parked_by: OptNull<string>;
  customer_id: OptNull<string>;
  claimed_at: OptNull<Date>;
  approved_at: OptNull<Date>;
  settled_at: OptNull<Date>;
  settled_by: OptNull<string>;
  voided_at: OptNull<Date>;
  voided_by: OptNull<string>;
  void_reason: OptNull<'payment_failed' | 'bill_cancelled'>;
  offer_closed_at: OptNull<Date>;
  offer_closed_by: OptNull<string>;
  closed_at: OptNull<Date>;
  /** 0011: the outage claim that credited this purchase instead; the sale is closed. */
  outage_claim_id: OptNull<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface QrTokensTable {
  id: Generated<string>;
  retailer_id: string;
  sale_id: string;
  token_digest: string;
  issued_at: Timestamp;
  first_scan_deadline: Timestamp;
  scanned_at: OptNull<Date>;
  invalidated_at: OptNull<Date>;
  invalidated_reason: OptNull<'edited' | 'regenerated' | 'expired' | 'voided'>;
}

export interface PendingClaimsTable {
  id: Generated<string>;
  retailer_id: string;
  sale_id: string;
  qr_token_id: string;
  token_digest: string;
  status: 'open' | 'completed' | 'expired';
  created_at: Timestamp;
  expires_at: Timestamp;
  completed_at: OptNull<Date>;
  customer_id: OptNull<string>;
}

export interface ClaimsTable {
  id: Generated<string>;
  retailer_id: string;
  sale_id: string;
  pending_claim_id: string;
  qr_token_id: string;
  customer_id: string;
  kind: 'ordinary' | 'promotional';
  selection_kind: 'automatic' | 'sharing_set' | 'exclusive' | 'none';
  receipt: Json;
  created_at: Timestamp;
}

export interface SaleCreditsTable {
  sale_id: string;
  retailer_id: string;
  program_id: string;
  program_version: number;
  quantity: Int8;
  inputs: Json;
  status: 'provisional' | 'credited' | 'cancelled';
  ledger_entry_id: OptNull<string>;
  balance_after: Int8Null;
  reward_id: OptNull<string>;
  created_at: Timestamp;
  resolved_at: OptNull<Date>;
}

export interface RedemptionsTable {
  id: Generated<string>;
  retailer_id: string;
  offer_id: string;
  sale_id: string;
  shop_id: string;
  customer_id: string;
  verified_phone_id: string;
  per_number_key: OptNull<string>;
  issued_by: string;
  status: 'approved' | 'settled' | 'voided';
  approved_at: Timestamp;
  settled_at: OptNull<Date>;
  voided_at: OptNull<Date>;
}

export interface ReceiptGroupsTable {
  retailer_id: string;
  shop_id: string;
  business_date: DateCol;
  receipt_reference: string;
}

export interface ReceiptCreditsTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  business_date: DateCol;
  receipt_reference: string;
  till_id: OptNull<string>;
  source_kind: 'sale' | 'outage_claim';
  sale_id: OptNull<string>;
  outage_claim_id: OptNull<string>;
  created_at: Timestamp;
}

export interface OutageClaimsTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  customer_id: string;
  outage_id: string;
  submit_key: string;
  purchased_at: Timestamp;
  business_date: DateCol;
  receipt_reference: string;
  till_id: OptNull<string>;
  status: 'pending' | 'approved' | 'rejected' | 'needs_support';
  version: Opt<number>;
  submitted_at: Timestamp;
  inputs: ColumnType<unknown, string | null | undefined, string | null>;
  credited: ColumnType<unknown, string | null | undefined, string | null>;
  decided_at: OptNull<Date>;
  decided_by: OptNull<string>;
  decision_reason: OptNull<string>;
  closed_at: OptNull<Date>;
}

export interface OutageEvidenceTable {
  id: Generated<string>;
  retailer_id: string;
  outage_claim_id: string;
  object_key: string;
  content_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  byte_size: number;
  sha256: string;
  scan_status: 'quarantined' | 'clean' | 'rejected';
  uploaded_by: string;
  uploaded_at: Timestamp;
  scan_attempted_at: OptNull<Date>;
  scanned_at: OptNull<Date>;
  retain_until: OptNull<Date>;
  deleted_at: OptNull<Date>;
}

export type CustomerNoticeKind =
  | 'reward_ready'
  | 'return_recorded'
  | 'reward_paused'
  | 'reward_resumed'
  | 'review_resolved'
  | 'handover_reported'
  | 'complaint_response'
  | 'complaint_escalated'
  | 'complaint_rejected'
  | 'complaint_upheld'
  | 'pickup_available'
  | 'deletion_received';

export interface CustomerNoticesTable {
  id: Generated<string>;
  customer_id: string;
  /** Null only for a deletion notice (0013). */
  retailer_id: string | null;
  kind: CustomerNoticeKind;
  reward_id: OptNull<string>;
  complaint_id: OptNull<string>;
  change_id: OptNull<string>;
  case_id: OptNull<string>;
  deletion_request_id: OptNull<string>;
  outbox_event_id: string;
  delivered_at: Timestamp;
}

/** 0021: how many notices an account received, and how many it was shown. `arrived` is raised by the database only. */
export interface CustomerNoticeCountersTable {
  customer_id: string;
  /** bigint: read as text by the driver (`safeInteger`). */
  arrived: ColumnType<string, never, never>;
  seen: ColumnType<string, never, number>;
}

// 0013_returns_rewards_complaints (phase 05; docs/decisions/0021-returns-rewards-complaints.md)

export type PurchaseKind = 'sale' | 'outage_claim';

export interface PurchaseCreditsTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  customer_id: string;
  program_id: string;
  purchase_kind: PurchaseKind;
  sale_id: string | null;
  outage_claim_id: string | null;
  earn_entry_id: string;
  program_version: number;
  original_inputs: Json;
  corrected_inputs: Json;
  returned_inputs: Json;
  original_quantity: Int8;
  credited_quantity: Int8;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type PurchaseChangeKind = 'return' | 'correction' | 'return_correction';

export interface PurchaseChangesTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  purchase_kind: PurchaseKind;
  sale_id: string | null;
  outage_claim_id: string | null;
  customer_id: string;
  kind: PurchaseChangeKind;
  full_return: Opt<boolean>;
  corrects_change_id: OptNull<string>;
  reason: string;
  pos_reference: OptNull<string>;
  pos_till_id: OptNull<string>;
  pos_business_date: ColumnType<Date | null, string | null | undefined, string | null>;
  /**
   * 0014 (owner decision 52, D5): 'pos_refund' when `pos_business_date` is the refund's own POS business
   * date; null on rows recorded under 0013, whose date is the Tornaki recording date in the shop's zone.
   */
  pos_date_basis: OptNull<'pos_refund'>;
  redemption_id: OptNull<string>;
  requested_inputs: Json;
  request_digest: string;
  operation_key: string;
  recorded_by: string;
  recorded_at: Timestamp;
}

export type ChangeOutcome = 'recalculated' | 'unchanged' | 'program_ended';
export type RewardEffect = 'none' | 'honored' | 'paused' | 'resumed' | 'review_opened';

export interface PurchaseChangeLinesTable {
  change_id: string;
  retailer_id: string;
  purchase_credit_id: string;
  program_id: string;
  inputs_delta: Json;
  quantity_before: Int8;
  quantity_after: Int8;
  ledger_entry_id: OptNull<string>;
  outcome: ChangeOutcome;
  reward_effect: Opt<RewardEffect>;
}

export interface RewardCodesTable {
  id: Generated<string>;
  retailer_id: string;
  reward_id: string;
  code_digest: string;
  code_key_id: string;
  issued_at: Timestamp;
  expires_at: Timestamp;
  superseded_at: OptNull<Date>;
}

export type CollectionAttemptStatus =
  'reserved' | 'qr_issued' | 'confirmed' | 'expired' | 'cancelled' | 'handover_review' | 'review_closed';
export type AttemptEndReason =
  | 'qr_expired'
  | 'reservation_expired'
  | 'cancelled'
  | 'reward_paused'
  | 'reward_expired'
  | 'customer_confirmed'
  | 'customer_denied'
  | 'manager_released'
  | 'superseded';

export interface RewardCollectionAttemptsTable {
  id: Generated<string>;
  retailer_id: string;
  reward_id: string;
  program_id: string;
  shop_id: string;
  cashier_id: string;
  status: CollectionAttemptStatus;
  verified_at: Timestamp;
  active_until: Timestamp;
  ended_at: OptNull<Date>;
  end_reason: OptNull<AttemptEndReason>;
  confirmed_by: OptNull<string>;
  confirmed_at: OptNull<Date>;
  operation_key: string;
}

export interface RewardCollectionQrsTable {
  id: Generated<string>;
  retailer_id: string;
  attempt_id: string;
  reward_id: string;
  token_digest: string;
  issued_at: Timestamp;
  expires_at: Timestamp;
  consumed_at: OptNull<Date>;
  invalidated_at: OptNull<Date>;
}

export type RewardCaseKind = 'post_collection_return' | 'unconfirmed_handover';
export type RewardCaseOutcome =
  | 'kept_by_customer'
  | 'settled_at_till'
  | 'other'
  | 'customer_confirmed'
  | 'customer_denied'
  | 'manager_released'
  | 'reward_ended'
  // 0014 (owner decision 52, P05-05): a pause ended the exceptional handover review.
  | 'reward_paused';

export interface RewardCasesTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  reward_id: string;
  customer_id: string;
  kind: RewardCaseKind;
  change_id: OptNull<string>;
  attempt_id: OptNull<string>;
  status: 'open' | 'resolved';
  opened_at: Timestamp;
  opened_by: OptNull<string>;
  note: OptNull<string>;
  outcome: OptNull<RewardCaseOutcome>;
  resolution_reason: OptNull<string>;
  resolved_by: OptNull<string>;
  resolved_at: OptNull<Date>;
}

export type ComplaintStatus = 'open' | 'rejected' | 'upheld' | 'closed';
export type EscalationCause = 'first_response_missed' | 'customer' | 'subscription_expired';

export interface RewardComplaintsTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  program_id: string;
  reward_id: string;
  customer_id: string;
  reference: string;
  description: string;
  status: ComplaintStatus;
  filed_at: Timestamp;
  first_response_due_at: Timestamp;
  first_responded_at: OptNull<Date>;
  escalated_at: OptNull<Date>;
  escalation_cause: OptNull<EscalationCause>;
  escalation_due_at: OptNull<Date>;
  decided_at: OptNull<Date>;
  decided_by: OptNull<string>;
  decided_by_role: OptNull<'manager' | 'support' | 'system'>;
  decision_reason: OptNull<string>;
  escalation_allowed_until: OptNull<Date>;
  operation_key: string;
  version: Opt<number>;
}

export type ComplaintActionKind =
  | 'filed'
  | 'response'
  | 'note'
  | 'pickup_note'
  | 'escalated'
  | 'taken_over'
  | 'customer_escalated'
  | 'upheld'
  | 'rejected'
  | 'pickup_available'
  | 'closed';

export interface ComplaintActionsTable {
  id: Generated<string>;
  retailer_id: string;
  complaint_id: string;
  kind: ComplaintActionKind;
  actor_role: 'customer' | 'manager' | 'support' | 'system';
  actor_user_id: string | null;
  visible_to_customer: boolean;
  message: OptNull<string>;
  created_at: Timestamp;
}

export interface DeletionRequestsTable {
  id: Generated<string>;
  user_id: string;
  reference: string;
  channel: 'app' | 'web';
  status: 'received' | 'withdrawn';
  pending_summary: Json;
  verified_at: Timestamp;
  confirmed_at: Timestamp;
  acknowledged_at: Timestamp;
  withdrawn_at: OptNull<Date>;
  operation_key: string;
}

// 0015_phase06_foundations (owner decision 59; docs/decisions/0022, sections 3.4 and 8)

export interface PlanFeaturesTable {
  plan_id: string;
  feature: string;
  /** Validated by @tornaki/domain planFeaturesFor; an invalid value grants nothing. */
  value: ColumnType<unknown, string, never>;
  created_at: Generated<Date>;
}

export type FlagScopeKindName = 'global' | 'market' | 'plan' | 'retailer';
export type FlagStateName = 'on' | 'off' | 'inherit';

export interface FeatureFlagsTable {
  id: Generated<string>;
  key: string;
  scope_kind: FlagScopeKindName;
  scope_ref: string;
  state: FlagStateName;
  /** bigint: pg returns it as a string. */
  version: ColumnType<string, number | string, number | string>;
  /** Generated from the scope (referential integrity); never written. */
  market_code: ColumnType<string | null, never, never>;
  retailer_id: ColumnType<string | null, never, never>;
  created_at: Timestamp;
  updated_at: Timestamp;
  updated_by: OptNull<string>;
}

export interface FeatureFlagChangesTable {
  id: Generated<string>;
  flag_id: string;
  key: string;
  scope_kind: FlagScopeKindName;
  scope_ref: string;
  previous_state: FlagStateName;
  new_state: FlagStateName;
  previous_version: ColumnType<string, number | string, never>;
  new_version: ColumnType<string, number | string, never>;
  actor_user_id: string;
  reason: string;
  operation_key: string;
  correlation_id: string;
  occurred_at: Timestamp;
}

export interface ShopOpeningHoursTable {
  id: Generated<string>;
  retailer_id: string;
  shop_id: string;
  weekday: number;
  /** time(0): pg returns "HH:MM:SS" ("24:00:00" for an end-of-day close). */
  opens_at: string;
  closes_at: string;
  created_at: Timestamp;
  created_by: string;
}

export interface CustomerMessagingProfilesTable {
  customer_id: string;
  time_zone: OptNull<string>;
  time_zone_source: OptNull<'device' | 'manual' | 'fallback'>;
  time_zone_observed_at: OptNull<Date>;
  language: OptNull<'en' | 'ar'>;
  eligibility_version: ColumnType<string, number | string | undefined, number | string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

// 0017_phase06_consent_devices (owner decision 61; docs/decisions/0022, sections 5 and 7.9)

export type ConsentAction = 'granted' | 'withdrawn';
export type ConsentSurface = 'brand_page' | 'after_enrollment' | 'claim_result' | 'settings';
export type DevicePlatform = 'android' | 'ios';
export type OsPermission = 'granted' | 'denied' | 'unknown' | 'unavailable';
export type TokenState = 'none' | 'active' | 'invalid';
export type DetachReason =
  'sign_out' | 'installation_reassigned' | 'session_replaced' | 'token_moved' | 'device_removed';

export interface ConsentWordingsTable {
  id: string;
  wording_key: 'brand_marketing';
  version: number;
  language: 'en' | 'ar';
  body: string;
  body_sha256: string;
  legal_status: 'synthetic_v0' | 'approved';
  delivery_channels: ColumnType<string[], string[], never>;
  created_at: Generated<Date>;
}

export interface MarketingConsentEventsTable {
  id: Generated<string>;
  customer_id: string;
  retailer_id: string;
  brand_id: string;
  sequence: number;
  action: ConsentAction;
  wording_id: string;
  language: 'en' | 'ar';
  capture_channel: 'app' | 'web';
  surface: ConsentSurface;
  delivery_channels: ColumnType<string[], string[], never>;
  occurred_at: Timestamp;
  operation_key: string;
}

export interface MarketingPreferencesTable {
  customer_id: string;
  retailer_id: string;
  brand_id: string;
  consented: Generated<boolean>;
  consent_event_id: OptNull<string>;
  consented_at: OptNull<Date>;
  brand_muted: Generated<boolean>;
  brand_muted_at: OptNull<Date>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ProgramMutesTable {
  customer_id: string;
  retailer_id: string;
  brand_id: string;
  program_id: string;
  muted: boolean;
  created_at: Timestamp;
  changed_at: Timestamp;
}

export interface DeviceBindingsTable {
  id: Generated<string>;
  customer_id: string;
  installation_id: string;
  session_id: string;
  platform: DevicePlatform;
  /** bigint: pg returns it as a string. */
  registration_seq: ColumnType<string, number | string, number | string>;
  /** Sensitive: never returned, logged or audited. */
  push_token: OptNull<string>;
  push_token_digest: OptNull<string>;
  token_generation: ColumnType<string, number | string, number | string>;
  token_state: TokenState;
  os_permission: OsPermission;
  reported_time_zone: OptNull<string>;
  reported_at: OptNull<Date>;
  reported_language: OptNull<'en' | 'ar'>;
  app_version: string;
  attached_at: Timestamp;
  last_seen_at: Timestamp;
  updated_at: Timestamp;
  detached_at: OptNull<Date>;
  detach_reason: OptNull<DetachReason>;
}

// 0018_phase06_token_ownership (owner decision 62A; docs/decisions/0022, section 26)

/** A push token its binding no longer stores, by digest, and the session that held it. Written by a trigger. */
export interface DeviceTokenHistoryTable {
  token_digest: string;
  session_id: string;
  expires_at: Timestamp;
}

export interface Database {
  consent_wordings: ConsentWordingsTable;
  marketing_consent_events: MarketingConsentEventsTable;
  marketing_preferences: MarketingPreferencesTable;
  program_mutes: ProgramMutesTable;
  device_bindings: DeviceBindingsTable;
  device_token_history: DeviceTokenHistoryTable;
  plan_features: PlanFeaturesTable;
  feature_flags: FeatureFlagsTable;
  feature_flag_changes: FeatureFlagChangesTable;
  shop_opening_hours: ShopOpeningHoursTable;
  customer_messaging_profiles: CustomerMessagingProfilesTable;
  purchase_credits: PurchaseCreditsTable;
  purchase_changes: PurchaseChangesTable;
  purchase_change_lines: PurchaseChangeLinesTable;
  reward_codes: RewardCodesTable;
  reward_collection_attempts: RewardCollectionAttemptsTable;
  reward_collection_qrs: RewardCollectionQrsTable;
  reward_cases: RewardCasesTable;
  reward_complaints: RewardComplaintsTable;
  complaint_actions: ComplaintActionsTable;
  deletion_requests: DeletionRequestsTable;
  service_outages: ServiceOutagesTable;
  offers: OffersTable;
  offer_branch_allocations: OfferBranchAllocationsTable;
  offer_recipients: OfferRecipientsTable;
  sales: SalesTable;
  qr_tokens: QrTokensTable;
  pending_claims: PendingClaimsTable;
  claims: ClaimsTable;
  sale_credits: SaleCreditsTable;
  redemptions: RedemptionsTable;
  receipt_groups: ReceiptGroupsTable;
  receipt_credits: ReceiptCreditsTable;
  outage_claims: OutageClaimsTable;
  outage_evidence: OutageEvidenceTable;
  customer_notices: CustomerNoticesTable;
  customer_notice_counters: CustomerNoticeCountersTable;
  ledger_operations: LedgerOperationsTable;
  contact_email_challenges: ContactEmailChallengesTable;
  programs: ProgramsTable;
  program_shops: ProgramShopsTable;
  program_versions: ProgramVersionsTable;
  ledger_entries: LedgerEntriesTable;
  program_progress: ProgramProgressTable;
  program_rewards: ProgramRewardsTable;
  invoice_line_funding: InvoiceLineFundingTable;
  schema_migrations: SchemaMigrationsTable;
  markets: MarketsTable;
  platform_staff_assignments: PlatformStaffAssignmentsTable;
  verification_cases: VerificationCasesTable;
  review_decisions: ReviewDecisionsTable;
  evidence_objects: EvidenceObjectsTable;
  invitations: InvitationsTable;
  plans: PlansTable;
  payment_methods: PaymentMethodsTable;
  subscriptions: SubscriptionsTable;
  covered_periods: CoveredPeriodsTable;
  subscription_slots: SubscriptionSlotsTable;
  quotes: QuotesTable;
  invoices: InvoicesTable;
  invoice_lines: InvoiceLinesTable;
  account_credits: AccountCreditsTable;
  credit_applications: CreditApplicationsTable;
  payment_attempts: PaymentAttemptsTable;
  payment_lookups: PaymentLookupsTable;
  payment_events: PaymentEventsTable;
  bank_transfers: BankTransfersTable;
  reconciliation_cases: ReconciliationCasesTable;
  refunds: RefundsTable;
  entitlement_compensations: EntitlementCompensationsTable;
  renewal_retries: RenewalRetriesTable;
  renewal_reminders: RenewalRemindersTable;
  accounting_events: AccountingEventsTable;
  retailer_notices: RetailerNoticesTable;
  notification_deliveries: NotificationDeliveriesTable;
  idempotency_records: IdempotencyRecordsTable;
  retailers: RetailersTable;
  brands: BrandsTable;
  shops: ShopsTable;
  jobs: JobsTable;
  outbox: OutboxTable;
  worker_heartbeats: WorkerHeartbeatsTable;
  users: UsersTable;
  linked_identities: LinkedIdentitiesTable;
  verified_phones: VerifiedPhonesTable;
  phone_challenges: PhoneChallengesTable;
  identity_change_proofs: IdentityChangeProofsTable;
  sessions: SessionsTable;
  role_assignments: RoleAssignmentsTable;
  audit_events: AuditEventsTable;
  rate_limit_counters: RateLimitCountersTable;
  retired_refresh_tokens: RetiredRefreshTokensTable;
  mfa_backup_code_redemptions: MfaBackupCodeRedemptionsTable;
}

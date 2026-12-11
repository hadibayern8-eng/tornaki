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

export interface RetailersTable {
  id: string;
  legal_name: string;
  is_synthetic: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface BrandsTable {
  id: string;
  retailer_id: string;
  name: string;
  created_at: Generated<Date>;
}

export interface ShopsTable {
  id: string;
  retailer_id: string;
  brand_id: string;
  name: string;
  time_zone: string;
  created_at: Generated<Date>;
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
  published_at: Date | null;
  attempts: Generated<number>;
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
  purpose: 'sign_in' | 'verify';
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

export interface Database {
  schema_migrations: SchemaMigrationsTable;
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
  sessions: SessionsTable;
  role_assignments: RoleAssignmentsTable;
  audit_events: AuditEventsTable;
  rate_limit_counters: RateLimitCountersTable;
  retired_refresh_tokens: RetiredRefreshTokensTable;
  mfa_backup_code_redemptions: MfaBackupCodeRedemptionsTable;
}

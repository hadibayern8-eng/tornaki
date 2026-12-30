/** Injection tokens. Explicit tokens keep dependency injection independent of type metadata. */
export const API_CONFIG = Symbol('API_CONFIG');
export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');
export const CLOCK = Symbol('CLOCK');
export const IDENTITY_PROVIDER = Symbol('IDENTITY_PROVIDER');
export const SESSION_SERVICE = Symbol('SESSION_SERVICE');
export const IDENTITY_SERVICE = Symbol('IDENTITY_SERVICE');
export const PHONE_SERVICE = Symbol('PHONE_SERVICE');
export const AUTHORIZATION_SERVICE = Symbol('AUTHORIZATION_SERVICE');
export const STAFF_SERVICE = Symbol('STAFF_SERVICE');
export const RATE_LIMITER = Symbol('RATE_LIMITER');
export const MFA_ADAPTER = Symbol('MFA_ADAPTER');
export const RECOVERY_ADAPTER = Symbol('RECOVERY_ADAPTER');
// Phase 02
export const BILLING = Symbol('BILLING');
export const EVIDENCE_STORE = Symbol('EVIDENCE_STORE');
export const MALWARE_SCANNER = Symbol('MALWARE_SCANNER');
export const PLATFORM_AUTHZ = Symbol('PLATFORM_AUTHZ');
export const RETAIL_SERVICE = Symbol('RETAIL_SERVICE');
export const VERIFICATION_SERVICE = Symbol('VERIFICATION_SERVICE');
export const REVIEW_SERVICE = Symbol('REVIEW_SERVICE');
export const INVITATION_SERVICE = Symbol('INVITATION_SERVICE');
export const PLATFORM_STAFF_SERVICE = Symbol('PLATFORM_STAFF_SERVICE');
// Phase 03
export const PROGRAMS_SERVICE = Symbol('PROGRAMS_SERVICE');
export const CASHIER_PROGRAMS_SERVICE = Symbol('CASHIER_PROGRAMS_SERVICE');
export const CONTACT_EMAIL_SERVICE = Symbol('CONTACT_EMAIL_SERVICE');
// Phase 04
export const SALES_SERVICE = Symbol('SALES_SERVICE');
export const SETTLEMENT_SERVICE = Symbol('SETTLEMENT_SERVICE');
export const CLAIMS_SERVICE = Symbol('CLAIMS_SERVICE');
export const OUTAGE_PROOFS = Symbol('OUTAGE_PROOFS');
export const OUTAGE_SERVICE = Symbol('OUTAGE_SERVICE');
export const OUTAGE_REVIEW_SERVICE = Symbol('OUTAGE_REVIEW_SERVICE');
export const SALE_STATUS_LISTENER = Symbol('SALE_STATUS_LISTENER');
export const SALE_STATUS_SERVICE = Symbol('SALE_STATUS_SERVICE');
// Phase 05
export const RETURNS_SERVICE = Symbol('RETURNS_SERVICE');
export const COLLECTION_SERVICE = Symbol('COLLECTION_SERVICE');
export const REWARD_CASES_SERVICE = Symbol('REWARD_CASES_SERVICE');
export const COMPLAINTS_SERVICE = Symbol('COMPLAINTS_SERVICE');
export const WALLET_SERVICE = Symbol('WALLET_SERVICE');
export const DELETION_PROOF_SERVICE = Symbol('DELETION_PROOF_SERVICE');
export const IDENTITY_PROOF_SERVICE = Symbol('IDENTITY_PROOF_SERVICE');
export const DELETION_SERVICE = Symbol('DELETION_SERVICE');
// Phase 06 checkpoint 2
export const FLAGS_SERVICE = Symbol('FLAGS_SERVICE');
export const OPENING_HOURS_SERVICE = Symbol('OPENING_HOURS_SERVICE');
// Phase 06 checkpoint 3
export const PREFERENCES_SERVICE = Symbol('PREFERENCES_SERVICE');
export const DEVICES_SERVICE = Symbol('DEVICES_SERVICE');

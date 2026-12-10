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

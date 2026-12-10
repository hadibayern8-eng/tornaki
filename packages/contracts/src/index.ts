import { z } from 'zod';

/** GET /v1/health/live: the process is up. Never touches the database. */
export const livenessResponse = z.object({
  status: z.literal('ok'),
});
export type LivenessResponse = z.infer<typeof livenessResponse>;

/** GET /v1/health/ready: the process can serve traffic. 200 when ready, 503 otherwise. */
export const readinessResponse = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    database: z.object({
      ok: z.boolean(),
      latencyMs: z.number().nonnegative().optional(),
      error: z.string().optional(),
    }),
    schema: z.object({
      ok: z.boolean(),
      required: z.string(),
      applied: z.string().nullable(),
    }),
  }),
});
export type ReadinessResponse = z.infer<typeof readinessResponse>;

/** GET /v1/session: the authenticated principal. Phase 00 serves only synthetic fake personas. */
export const sessionResponse = z.object({
  subject: z.string(),
  displayName: z.string(),
  authMode: z.enum(['fake']),
});
export type SessionResponse = z.infer<typeof sessionResponse>;

/** Error body shared by every endpoint: a stable machine code plus a readable message. */
export const errorResponse = z.object({
  code: z.string(),
  message: z.string(),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

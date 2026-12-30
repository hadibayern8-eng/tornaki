import { SESSION_POLICY } from '../auth/session.service.js';

/** Whether an authentication is recent enough for a sensitive change. */
export function recentlyAuthenticated(at: Date, now: Date): boolean {
  return now.getTime() - at.getTime() <= SESSION_POLICY.recentAuthMs;
}

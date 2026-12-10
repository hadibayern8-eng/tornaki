import type { z } from 'zod';
import { invalidRequest } from './errors.js';

/** The parts of the Express request and response this API uses. */
export interface HttpRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  body?: unknown;
  principal?: import('./auth/session.service.js').Principal;
}

export interface HttpResponse {
  setHeader(name: string, value: string | string[]): unknown;
  getHeader(name: string): unknown;
}

export function header(request: HttpRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

export function parseCookies(request: HttpRequest): Map<string, string> {
  const cookies = new Map<string, string>();
  const raw = header(request, 'cookie');
  if (!raw) return cookies;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name && !cookies.has(name)) cookies.set(name, value);
  }
  return cookies;
}

/** Append a Set-Cookie header without replacing earlier ones. */
export function appendCookie(response: HttpResponse, cookie: string): void {
  const existing = response.getHeader('set-cookie');
  const list = Array.isArray(existing) ? existing.map(String) : existing ? [String(existing)] : [];
  response.setHeader('set-cookie', [...list, cookie]);
}

/** Validate a request body at the API boundary. Field details are not echoed back. */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const result = schema.safeParse(body ?? {});
  if (!result.success) throw invalidRequest();
  return result.data;
}

/** The client address as seen through the configured number of trusted proxies. */
export function clientIp(request: HttpRequest): string {
  return request.ip ?? 'unknown';
}

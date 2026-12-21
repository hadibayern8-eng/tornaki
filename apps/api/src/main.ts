import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigError } from '@tornaki/platform';
import { AppModule } from './app.module.js';
import { loadApiConfig, type ApiConfig } from './config.js';

type Next = (error?: unknown) => void;
interface RawRequest {
  method: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}
interface RawResponse {
  setHeader(name: string, value: string): void;
  status(code: number): RawResponse;
  json(body: unknown): void;
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const DEFAULT_BODY_LIMIT = 100 * 1024;
const EVIDENCE_UPLOAD = /^\/v1\/retailers\/[0-9a-f-]{36}\/cases\/[0-9a-f-]{36}\/evidence$/;
/** Outage receipt claims carry their proof of purchase (5 MB as base64), as evidence uploads do. */
const OUTAGE_UPLOAD = /^\/v1\/outage-claims$/;

async function bootstrap(): Promise<void> {
  let config: ApiConfig;
  try {
    config = loadApiConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(JSON.stringify({ event: 'api_config_invalid', error: error.message }));
      process.exit(1);
    }
    throw error;
  }

  let app: NestExpressApplication;
  try {
    app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
      logger: ['log', 'warn', 'error'],
      abortOnError: false,
      // Body parsing is configured below; the raw body is kept for webhook signature checks.
      bodyParser: false,
      rawBody: true,
    });
  } catch (error) {
    // A provider that refuses its configuration (for example a fake outside local and test).
    if (error instanceof ConfigError) {
      console.error(JSON.stringify({ event: 'api_config_invalid', error: error.message }));
      process.exit(1);
    }
    throw error;
  }

  app.set('trust proxy', config.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  app.use((request: RawRequest, response: RawResponse, next: Next) => {
    // Nothing the API returns may be stored by a browser or a shared cache.
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    // A request with a body must be JSON. Browsers cannot send JSON cross-origin without a
    // CORS preflight, which closes the form-post route to cross-site request forgery.
    const hasBody =
      request.headers['transfer-encoding'] !== undefined ||
      Number(request.headers['content-length'] ?? 0) > 0;
    const type = String(request.headers['content-type'] ?? '').toLowerCase();
    if (BODY_METHODS.has(request.method) && hasBody && !type.startsWith('application/json')) {
      response.status(415).json({ code: 'unsupported_media_type', message: 'Send application/json' });
      return;
    }
    // Only evidence and outage-proof uploads may be large (5 MB files as base64). Everything else stays small.
    const length = Number(request.headers['content-length'] ?? 0);
    const url = request.url ?? '';
    if (length > DEFAULT_BODY_LIMIT && !EVIDENCE_UPLOAD.test(url) && !OUTAGE_UPLOAD.test(url)) {
      response.status(413).json({ code: 'payload_too_large', message: 'The request body is too large' });
      return;
    }
    next();
  });
  app.useBodyParser('json', { limit: '8mb' });

  if (config.CORS_ORIGINS.length > 0) {
    app.enableCors({
      origin: config.CORS_ORIGINS,
      credentials: true,
      // PUT saves an edited program draft (owner decision 33). Every unsafe method still needs
      // the session, the CSRF token and an allowed Origin (SessionGuard).
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: [
        'content-type',
        'authorization',
        'x-csrf-token',
        'x-tornaki-account',
        'idempotency-key',
      ],
      maxAge: 600,
    });
  }

  app.enableShutdownHooks();
  await app.listen(config.PORT, '0.0.0.0');
  console.log(
    JSON.stringify({
      event: 'api_started',
      port: config.PORT,
      appEnv: config.APP_ENV,
      authMode: config.AUTH_MODE,
      whatsappMode: config.WHATSAPP_MODE,
      mfaMode: config.MFA_MODE,
    }),
  );
}

await bootstrap();

import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigError } from '@tornaki/platform';
import { loadWorkerConfig, type WorkerConfig } from './config.js';
import { WorkerModule } from './worker.module.js';

async function bootstrap(): Promise<void> {
  let config: WorkerConfig;
  try {
    config = loadWorkerConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(JSON.stringify({ event: 'worker_config_invalid', error: error.message }));
      process.exit(1);
    }
    throw error;
  }

  // An application context has no HTTP server: the worker is a separate process from the API.
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(config), {
    logger: ['log', 'warn', 'error'],
  });
  app.enableShutdownHooks();
  console.log(
    JSON.stringify({
      event: 'worker_started',
      workerId: config.WORKER_ID,
      appEnv: config.APP_ENV,
      heartbeatIntervalMs: config.HEARTBEAT_INTERVAL_MS,
      emailMode: config.EMAIL_MODE,
    }),
  );
}

await bootstrap();

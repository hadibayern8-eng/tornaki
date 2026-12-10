import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigError } from '@tornaki/platform';
import { AppModule } from './app.module.js';
import { loadApiConfig, type ApiConfig } from './config.js';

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

  const app = await NestFactory.create(AppModule.forRoot(config), { logger: ['log', 'warn', 'error'] });
  app.enableShutdownHooks();
  await app.listen(config.PORT, '0.0.0.0');
  console.log(
    JSON.stringify({
      event: 'api_started',
      port: config.PORT,
      appEnv: config.APP_ENV,
      authMode: config.AUTH_MODE,
    }),
  );
}

await bootstrap();

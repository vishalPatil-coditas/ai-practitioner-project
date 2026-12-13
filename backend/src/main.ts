import 'reflect-metadata';
import { loadEnvFile } from './config/load-env';
import { ConfigError, loadConfig } from './config/app-config';

async function bootstrap(): Promise<void> {
  loadEnvFile();
  let config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
  // Nest is imported after config validated and TZ applied, so no Date is created in the wrong zone.
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('./app.module');
  const { configureApp } = await import('./common/bootstrap');
  const app = await NestFactory.create(AppModule);
  configureApp(app, config);
  await app.listen(config.port);
}

void bootstrap();

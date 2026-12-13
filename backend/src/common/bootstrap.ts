import { INestApplication, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AppConfig } from '../config/app-config';

/** Shared by main.ts and test apps: /api prefix, URI versioning (v1 default; health is version-neutral), proxy trust, CORS. */
export function configureApp(app: INestApplication, config: Pick<AppConfig, 'http'>): void {
  const express = app as NestExpressApplication;
  express.set('trust proxy', config.http.trustProxy);
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableCors({ origin: config.http.corsOrigins, credentials: true });
  app.enableShutdownHooks();
}

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import { runOrExit, STARTUP_LOG_LEVELS } from '../bootstrap.js';
import { AppConfigService } from '../config/app-config.module.js';
import { applyTrustProxy } from '../http/trust-proxy.js';
import { MetricsServer } from '../observability/metrics.js';
import { setupApiDocs } from '../openapi/openapi.js';

/** HTTP API. Also runs the outbox relay unless OUTBOX_RELAY=off. */
await runOrExit(async () => {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
    bufferLogs: true,
    logger: STARTUP_LOG_LEVELS,
    // monobank signs the raw bytes of its webhooks (PAY-04).
    rawBody: true,
  });
  // From here on every log line goes through pino (JSON in production).
  app.useLogger(app.get(Logger));
  // On SIGTERM the relay stops claiming, finishes in-flight publishes and
  // releases its leases before the database pool is closed.
  app.enableShutdownHooks();
  const config = app.get(AppConfigService);
  applyTrustProxy(app, config.get('TRUST_PROXY', { infer: true }));
  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    setupApiDocs(app);
  }
  await app.listen(config.get('PORT', { infer: true }));
  // Metrics on a port that is not published; /metrics is not on PORT.
  await app
    .get(MetricsServer)
    .listen(config.get('API_METRICS_PORT', { infer: true }));
});

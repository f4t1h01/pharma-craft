import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from './app.module';
import { recordRequest } from './health/telemetry';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '8mb' });
  // Photos for /api/recognize. nginx caps every other route well below this.
  app.useBodyParser('raw', { limit: '15mb', type: ['image/*', 'application/octet-stream'] });
  app.use(recordRequest);
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host) throw new Error('Unexpected origin');
      } catch {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            message: 'Use the same origin for the app and API.',
          }),
        );
        return;
      }
    }
    next();
  });
  const staticDir = process.env.WEB_DIST || resolve(__dirname, '../../../dist');
  if (existsSync(staticDir)) app.useStaticAssets(staticDir);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.API_PORT || 3000), process.env.API_HOST || '127.0.0.1');
}
bootstrap().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

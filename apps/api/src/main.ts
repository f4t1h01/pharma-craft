import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  app.enableCors({ origin: config.get<string>('CORS_ORIGIN', 'http://localhost:5173') });
  app.setGlobalPrefix('api');

  const port = config.get<number>('API_PORT', 3000);
  await app.listen(port);
  console.log(`api listening on http://localhost:${port}/api`);
}

bootstrap();

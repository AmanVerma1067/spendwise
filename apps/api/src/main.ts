import { readdirSync } from 'node:fs';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { initializePilotDatabase } from './database/pilot';
import type { NextFunction, Request, Response } from 'express';
import {
  apiPort,
  trustedProxies,
  validateProductionConfig,
} from './common/config/production-config.guard';
import { HttpExceptionEnvelopeFilter } from './common/filters/http-exception.filter';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';

async function bootstrap(): Promise<void> {
  validateProductionConfig();
  const port = apiPort();
  const proxies = trustedProxies();
  const pilot = process.env.SPENDWISE_PILOT === 'true';
  if (pilot) await initializePilotDatabase();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.disable('x-powered-by');
  if (proxies.length) app.set('trust proxy', proxies);
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Align HTTP JSON body size with CsvImportRequestSchema (2 MB CSV payload + JSON envelope overhead).
  app.useBodyParser('json', { limit: '3mb' });

  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  if (pilot) {
    // Next exports both login.html and a login/ directory containing navigation data.
    const pages = new Set(readdirSync('public').filter((file) => file.endsWith('.html')));
    app.use((request: Request, response: Response, next: NextFunction) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') return next();
      if (request.path === '/health') {
        response.json({
          status: 'ok',
          service: 'spendwise-web',
          version: '0.1.0',
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const page = request.path.slice(1).replace(/\/$/, '') + '.html';
      if (pages.has(page)) request.url = '/' + page;
      next();
    });
    app.useStaticAssets('public', { redirect: false });
  } else {
    const corsOrigins = process.env.CORS_ORIGINS?.split(',').map((origin) => origin.trim()) ?? [
      'http://localhost:3000',
    ];
    app.enableCors({ origin: corsOrigins, credentials: true });
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new HttpExceptionEnvelopeFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());

  if (process.env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('SpendWise API')
      .setDescription('Multi-user personal finance ledger, 3-Bucket strategy, and MDM API')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(port, '0.0.0.0');
}

void bootstrap();

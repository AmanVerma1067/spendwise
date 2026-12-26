import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { validateProductionConfig } from './common/config/production-config.guard';
import { HttpExceptionEnvelopeFilter } from './common/filters/http-exception.filter';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';

async function bootstrap(): Promise<void> {
  validateProductionConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Align HTTP JSON body size with CsvImportRequestSchema (2 MB CSV payload + JSON envelope overhead).
  app.useBodyParser('json', { limit: '3mb' });

  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  const corsOrigins = process.env.CORS_ORIGINS?.split(',').map((origin) => origin.trim()) ?? [
    'http://localhost:3000',
  ];
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new HttpExceptionEnvelopeFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SpendWise API')
    .setDescription('Multi-user personal finance ledger, 3-Bucket strategy, and MDM API')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.APP_PORT ?? 4000);
  await app.listen(port);
}

void bootstrap();

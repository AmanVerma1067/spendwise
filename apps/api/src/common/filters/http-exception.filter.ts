import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { ApiErrorDetail, ApiErrorResponse } from '@spendwise/shared';
import { Response } from 'express';
import { RequestWithId } from '../middleware/request-id.middleware';
import { mapPgErrorToHttp } from '../utils/pg-error.util';

@Catch()
export class HttpExceptionEnvelopeFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithId>();

    const pgMapped = exception instanceof HttpException ? null : mapPgErrorToHttp(exception);
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : (pgMapped?.status ?? HttpStatus.INTERNAL_SERVER_ERROR);

    let code = pgMapped?.code ?? 'INTERNAL_SERVER_ERROR';
    let message = pgMapped?.message ?? 'An unexpected error occurred';
    let batchId: string | undefined;
    let details: ApiErrorDetail[] | undefined;

    if (exception instanceof HttpException) {
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        message = payload;
        code = HttpStatus[status] ?? 'HTTP_ERROR';
      } else if (typeof payload === 'object' && payload !== null) {
        const record = payload as Record<string, unknown>;
        if (status === 409 && typeof record.batchId === 'string') batchId = record.batchId;
        code =
          typeof record['error'] === 'string'
            ? record['error'].toUpperCase().replace(/\s+/g, '_')
            : (HttpStatus[status] ?? 'HTTP_ERROR');

        if (Array.isArray(record['message'])) {
          message = 'Validation failed';
          details = record['message'].map((issue) => ({ issue: String(issue) }));
        } else if (typeof record['message'] === 'string') {
          message = record['message'];
        }
      }
    }

    const body: ApiErrorResponse = {
      error: {
        code,
        message,
        ...(batchId ? { batchId } : {}),
        ...(details ? { details } : {}),
      },
      meta: {
        requestId: request.requestId ?? 'unknown',
        timestamp: new Date().toISOString(),
        path: request.url,
      },
    };

    response.status(status).json(body);
  }
}

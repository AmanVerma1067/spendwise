import { NextResponse } from 'next/server';
import type { HealthCheckStatus } from '@spendwise/shared';

export async function GET(): Promise<NextResponse<HealthCheckStatus>> {
  return NextResponse.json({
    status: 'ok',
    service: 'spendwise-web',
    version: '0.1.0',
    timestamp: new Date().toISOString(),
  });
}

import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Queue } from 'bullmq';

@Injectable()
export class StatementQueue {
  private queue?: Queue;
  private readonly key = process.env.INGESTION_JOB_SECRET;
  private sign(userId: string, id: string, expiry: string) {
    if (!this.key || this.key.length < 32)
      throw new UnauthorizedException('Statement queue disabled');
    return createHmac('sha256', this.key).update([userId, id, expiry].join('|')).digest('hex');
  }
  verify(userId: string, id: string, expiry: string, signature: string) {
    if (
      !/^\d{13}$/.test(expiry) ||
      Number(expiry) < Date.now() ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(this.sign(userId, id, expiry)), Buffer.from(signature))
    )
      throw new UnauthorizedException();
  }
  async enqueue(userId: string, id: string) {
    if (!this.key) return false;
    const expiry = String(Date.now() + 15 * 60 * 1000);
    const signature = this.sign(userId, id, expiry);
    this.queue ??= new Queue('statement-ingestion', {
      connection: {
        url: process.env.REDIS_URL ?? 'redis://localhost:6379',
        maxRetriesPerRequest: 1,
      },
    });
    try {
      await this.queue.add(
        'parse',
        { userId, id, expiry, signature },
        {
          jobId: id,
          attempts: 4,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
      return true;
    } catch {
      return false;
    } // An idempotent synchronous parse also covers lost enqueue replies.
  }
  async onModuleDestroy() {
    await this.queue?.close();
  }
}

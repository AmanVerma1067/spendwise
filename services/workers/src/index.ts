import { Queue } from 'bullmq';
import IORedis from 'ioredis';

export const QUEUE_NAMES = {
  STATEMENT_INGESTION: 'statement-ingestion',
  RECURRING_TRANSACTIONS: 'recurring-transactions',
  MDM_ENRICHMENT: 'mdm-enrichment',
  DOCUMENT_OCR: 'document-ocr',
} as const;

async function bootstrapWorkers(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
  });

  const queues = Object.values(QUEUE_NAMES).map(
    (queueName) => new Queue(queueName, { connection }),
  );

  console.log(
    `[spendwise-workers] Registered queues: ${Object.values(QUEUE_NAMES).join(', ')}`,
  );

  const shutdown = async (): Promise<void> => {
    await Promise.all(queues.map((queue) => queue.close()));
    await connection.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

if (require.main === module) {
  void bootstrapWorkers();
}

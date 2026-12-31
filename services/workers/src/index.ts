import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';

export const QUEUE_NAMES = {
  STATEMENT_INGESTION: 'statement-ingestion',
  RECURRING_TRANSACTIONS: 'recurring-transactions',
  MDM_ENRICHMENT: 'mdm-enrichment',
  DOCUMENT_OCR: 'document-ocr',
} as const;

export async function processStatement(data: {
  userId: string;
  id: string;
  expiry: string;
  signature: string;
}) {
  const base = process.env.INGESTION_API_URL ?? 'http://localhost:4000/api/v1';
  const result = await fetch(
    base + '/ingestion/jobs/' + encodeURIComponent(data.userId) + '/' + encodeURIComponent(data.id),
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'x-job-expiry': data.expiry, 'x-job-signature': data.signature },
    },
  );
  if (!result.ok) throw new Error('Statement parser returned ' + result.status);
}

async function bootstrapWorkers(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
  });

  const worker = new Worker(QUEUE_NAMES.STATEMENT_INGESTION, (job) => processStatement(job.data), {
    connection,
  });
  worker.on('failed', (job) =>
    console.warn('Statement parsing failed', job?.id, job?.attemptsMade),
  );
  worker.on('error', () => console.error('Statement worker connection error'));
  const queues = Object.values(QUEUE_NAMES).map(
    (queueName) => new Queue(queueName, { connection }),
  );

  console.log(`[spendwise-workers] Registered queues: ${Object.values(QUEUE_NAMES).join(', ')}`);

  const shutdown = async (): Promise<void> => {
    await worker.close();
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

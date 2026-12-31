import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('assistant cites a real API fallback and requires explicit confirmation for drafts', async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.AI_E2E !== 'isolated',
    'Requires disposable local API, web and offline FastAPI',
  );
  const api = process.env.MDM_TEST_API!;
  const ai = process.env.AI_TEST_URL!;
  for (const url of [baseURL!, api, ai])
    expect(['127.0.0.1', 'localhost']).toContain(new URL(url).hostname);
  const registered = await request.post(api + '/auth/register', {
    data: {
      email: randomUUID() + '@example.test',
      displayName: 'Synthetic assistant',
      password: 'Test9' + randomUUID(),
    },
  });
  expect(registered.ok()).toBeTruthy();
  const session = (await registered.json()).data;
  const headers = { Authorization: 'Bearer ' + session.tokens.accessToken };
  async function create(path: string, data: object) {
    const r = await request.post(api + path, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data,
    });
    expect(r.ok()).toBeTruthy();
    return (await r.json()).data;
  }
  const account = await create('/accounts', {
    name: 'Test cash',
    accountType: 'BANK_CHECKING',
    wallTag: 'INCOME_BILLS',
    openingBalance: '5000.00',
  });
  const expense = await create('/transactions', {
    accountId: account.id,
    amount: '340.00',
    transactionType: 'EXPENSE',
    occurredAt: new Date().toISOString(),
    merchantRaw: 'Coffee',
  });
  await page.addInitScript(
    (s) => localStorage.setItem('spendwise_session_v1', JSON.stringify(s)),
    session,
  );
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(api + '/transactions') && ['PATCH', 'POST'].includes(r.method()))
      writes.push(r.method());
  });
  await page.goto('/');
  const click = async (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).click();
  await click(/Ask SpendWise/);
  const dialog = page.getByRole('dialog');
  const fits = async () =>
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBeTruthy();
  await click('Get answer');
  await expect(dialog).toContainText('INR 340.00');
  await expect(dialog).toContainText('/api/v1/analytics/monthly-summary');
  await dialog.getByRole('checkbox').first().check();
  const id = randomUUID();
  await page.route(api + '/documents', (r) =>
    r.fulfill({
      json: { data: [{ id, originalFilename: 'demo.pdf', mimeType: 'application/pdf' }] },
    }),
  );
  await page.route(ai + '/rag/index-document', (r) =>
    r.fulfill({ json: { chunks: 1, documentId: id } }),
  );
  await click('Browse vault PDFs');
  await click('Index synthetic PDF');
  await expect(dialog).toContainText('PDF indexed');
  await page.route(ai + '/chat', (r) =>
    r.fulfill({
      json: {
        answer: 'Policy terms',
        period: 'Current',
        source: 'Document 1',
        degraded: false,
        citations: [{ documentId: id, chunkIndex: 0, excerpt: 'Policy coverage' }],
      },
    }),
  );
  await page.getByLabel('Search indexed PDFs').check();
  await click('Get answer');
  await dialog.locator('summary').click();
  await expect(dialog).toContainText(id);
  await fits();
  await click('Trends');
  await page.route(ai + '/analytics/anomalies', (r) =>
    r.fulfill({
      json: [{ category: 'Transit', month: '2026-11', spent: '250.00', currency: 'INR' }],
    }),
  );
  await click('Check spending');
  await expect(dialog).toContainText('Transit · INR 250.00');
  await fits();
  await click('Categories');
  await page.route(ai + '/categorize/suggest', (r) =>
    r.fulfill({
      json: [
        {
          transactionId: expense.id,
          proposedCategory: 'Dining & Coffee',
          description: 'Coffee',
          confidence: 0.9,
          reason: 'Coffee',
        },
      ],
    }),
  );
  await click('Suggest categories');
  await click('Decline');
  await click('Scan');
  await page.route(ai + '/ocr/extract-draft', (r) =>
    r.fulfill({
      json: {
        kind: 'receipt',
        amount: '340.00',
        date: '2026-11-02',
        description: 'Test',
        confidence: 0.95,
        warnings: ['Review amount'],
      },
    }),
  );
  await page.getByLabel('Synthetic file').setInputFiles({
    name: 'synthetic.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('fixture'),
  });
  await click('Extract draft');
  await click('Decline');
  expect(writes).toEqual([]);
  await click('Extract draft');
  await page.getByLabel('Amount', { exact: true }).fill('100.00');
  await dialog.getByRole('combobox', { name: 'Account' }).selectOption({ index: 1 });
  await fits();
  await click('Confirm transaction');
  await expect(dialog).toContainText('Confirmed and saved.');
  await click('Categories');
  await click('Suggest categories');
  await dialog.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Transit' });
  await fits();
  await click('Confirm category');
  await expect(dialog).toContainText('Confirmed and saved.');
  expect(writes).toEqual(['POST', 'PATCH']);
  const transactions = (await (await request.get(api + '/transactions', { headers })).json()).data
    .items;
  expect(transactions).toHaveLength(2);
  expect(transactions.some((t: { amount: string }) => t.amount === '100.00')).toBeTruthy();
  expect(transactions.find((t: { id: string }) => t.id === expense.id).categoryId).toBeTruthy();
});

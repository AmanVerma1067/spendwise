import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';

// Opt in only on a disposable local stack. Do not run against a shared backend.
test('sample statement requires explicit review and settles the card once', async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.STATEMENT_E2E !== 'isolated',
    'Requires an isolated stack and a private test bucket',
  );
  const api = process.env.STATEMENT_TEST_API!;
  for (const url of [api, baseURL!])
    expect(['127.0.0.1', 'localhost']).toContain(new URL(url).hostname);
  const registration = await request.post(api + '/auth/register', {
    data: {
      email: randomUUID() + '@example.test',
      displayName: 'Synthetic import',
      password: 'Fixture9' + randomUUID(),
    },
  });
  expect(registration.ok()).toBeTruthy();
  const session = (await registration.json()).data;
  const headers = { Authorization: 'Bearer ' + session.tokens.accessToken };
  async function create(
    name: string,
    accountType: string,
    wallTag: string,
    openingBalance: string,
  ) {
    const response = await request.post(api + '/accounts', {
      headers,
      data: {
        name,
        accountType,
        wallTag,
        openingBalance,
        currency: 'INR',
        creditLimit: accountType.startsWith('CREDIT') ? '10000.00' : undefined,
      },
    });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).data.id as string;
  }
  const checking = await create('Checking', 'BANK_CHECKING', 'INCOME_BILLS', '17450.00');
  const savings = await create('Savings', 'BANK_SAVINGS', 'EMERGENCY_SHIELD', '0.00');
  const card = await create('Card', 'CREDIT_CARD_UNSECURED', 'CREDIT_LIABILITY', '-8450.00');
  await page.addInitScript(
    (value) => localStorage.setItem('spendwise_session_v1', JSON.stringify(value)),
    session,
  );
  await page.goto('/transactions');
  await page.getByLabel('Statement account').selectOption(checking);
  await page
    .getByLabel('Statement file')
    .setInputFiles(resolve(process.cwd(), '../../data/samples/sample_bank_statement.csv'));
  const response = page.waitForResponse(
    (r) => r.url() === api + '/ingestion/batches' && r.request().method() === 'POST',
  );
  await page.getByText('Upload & stage', { exact: true }).click();
  const result = await response;
  expect(result.status()).toBe(201);
  const batch = (await result.json()).data;
  if (process.env.STATEMENT_REQUIRE_QUEUE === '1') expect(batch.status).toBe('RAW_UPLOADED');
  if (batch.status === 'RAW_UPLOADED') {
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(api + '/ingestion/batches/' + batch.id + '/reconcile', { headers })
            ).json()
          ).data.batch.status,
      )
      .toBe('PARTIAL_WITH_QUARANTINE');
  }
  await expect(page.getByText('Row 8 · INVALID_DATE')).toBeVisible();
  await page.getByLabel('txn date', { exact: false }).fill('2026-11-13');
  await page.getByText('Fix & Stage').click();
  await expect(page.getByText('Row 8 · INVALID_AMOUNT')).toBeVisible();
  await page.getByLabel('Reason for dismissal').fill('Synthetic malformed row');
  await page.getByText('Dismiss row 8').click();
  await expect(page.getByText('Review posting totals')).toBeDisabled();
  for (const [i, type] of [
    'INCOME',
    'EXPENSE',
    'TRANSFER',
    'EXPENSE',
    'CREDIT_CARD_PAYMENT',
    'EXPENSE',
  ].entries()) {
    const select = page.getByLabel('Review row ' + (i + 2));
    await expect(select).toHaveValue('');
    await select.selectOption(type);
  }
  await page.getByLabel('Other account for row 4').selectOption(savings);
  await page.getByLabel('Other account for row 6').selectOption(card);
  await page.getByText('Review posting totals').click();
  await expect(page.getByText('INR 37869.50', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByText('Confirm statement import').click();
  await expect(page.getByText(/Posted 6 new movements/)).toBeVisible();
  await page.getByText('Upload & stage', { exact: true }).click();
  await expect(page.getByText(/This file was already uploaded/)).toBeVisible();
  const data = (await (await request.get(api + '/accounts', { headers })).json()).data;
  expect(
    Object.fromEntries(
      data.map((a: { name: string; currentBalance: string }) => [a.name, a.currentBalance]),
    ),
  ).toEqual({ Checking: '55319.50', Savings: '15000.00', Card: '0.00' });
});

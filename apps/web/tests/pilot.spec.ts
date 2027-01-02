import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('pilot requires an invitation and serves the ledger without external services', async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(process.env.PILOT_E2E !== 'isolated', 'Requires the disposable pilot container');
  expect(new URL(baseURL!).hostname).toBe('127.0.0.1');
  const invite = process.env.REGISTRATION_INVITE;
  if (!invite) throw new Error('A disposable invitation code is required');
  const email = randomUUID() + '@example.test';
  const password = 'Fixture9' + randomUUID();
  const registration = await request.post('/api/v1/auth/register', {
    data: { displayName: 'Pilot', email, password },
  });
  expect(registration.status()).toBe(403);
  for (const path of ['/api/v1/documents', '/api/v1/ingestion/batches', '/api/docs']) {
    expect((await request.get(path)).status()).toBe(404);
  }

  const externalRequests: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).origin !== baseURL) externalRequests.push(new URL(req.url()).origin);
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Create account' }).click();
  await page.getByLabel('Display name').fill('Pilot');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Invitation code').fill('invalid');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('A valid invitation code is required')).toBeVisible();
  await page.getByLabel('Invitation code').fill(invite);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Daily Safe-to-Spend', { exact: true })).toBeVisible();
  await expect(page.getByText('Ask SpendWise', { exact: true })).toHaveCount(0);

  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Add Account' }).click();
  await page.getByPlaceholder('e.g. Salary Checking, Secured Card').fill('Pilot Checking');
  await page.getByRole('button', { name: 'Save Account' }).click();
  await expect(page.getByText('Pilot Checking', { exact: true })).toBeVisible();
  await page.goto('/planning');
  await expect(page.getByText('Credit & EMIs', { exact: true })).toBeVisible();
  await expect(page.getByText('Document Vault')).toHaveCount(0);
  await page.goto('/transactions');
  await expect(page.getByText('Import a statement')).toHaveCount(0);
  await page.evaluate(() => localStorage.clear());
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Daily Safe-to-Spend', { exact: true })).toBeVisible();
  expect(externalRequests).toEqual([]);
});

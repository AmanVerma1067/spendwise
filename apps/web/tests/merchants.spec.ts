import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
test('confirm two descriptors, review a suggestion and merge without losing history', async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(process.env.MDM_E2E !== 'isolated', 'Disposable local stack required');
  const api = process.env.MDM_TEST_API!;
  for (const url of [api, baseURL!])
    expect(['127.0.0.1', 'localhost']).toContain(new URL(url).hostname);
  const registration = await request.post(api + '/auth/register', {
    data: {
      email: randomUUID() + '@example.test',
      displayName: 'Synthetic merchant',
      password: 'Fixture9' + randomUUID(),
    },
  });
  expect(registration.ok()).toBeTruthy();
  const session = (await registration.json()).data;
  await page.addInitScript(
    (value) => localStorage.setItem('spendwise_session_v1', JSON.stringify(value)),
    session,
  );
  await page.goto('/transactions');
  await page.getByRole('link', { name: /Manage merchants/ }).click();
  async function add(raw: string) {
    await page.getByLabel('Statement description').fill(raw);
    await page.getByRole('button', { name: 'Find or propose' }).click();
    await expect(page.getByRole('article').getByText(raw, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Confirm alias' }).click();
    await expect(page.getByText('Alias confirmed.')).toBeVisible();
  }
  await add('UPI/DR/41029384/BLUE TOKAI COFFEE');
  await add('POS BLUE TOKAI BLR 8821');
  await add('Bean Roasters');
  await page.getByRole('button', { name: 'Directory' }).click();
  await page.locator('summary').filter({ hasText: 'blue tokai coffee' }).click();
  await page
    .locator('details[open]')
    .getByLabel('Default expense category')
    .selectOption({ label: 'Dining & Coffee' });
  await page.getByRole('button', { name: 'Save merchant' }).click();
  await expect(page.getByText('Merchant saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Merge', exact: true }).click();
  await page.getByRole('combobox', { name: 'Source' }).selectOption({ index: 1 });
  await page.getByRole('combobox', { name: 'Target' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Preview merge' }).click();
  await expect(page.getByText(/Result ·/)).toContainText('Dining & Coffee');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Confirm merge' }).click();
  await expect(page.getByText('Merchants merged.')).toBeVisible();
  await expect(page.locator('summary').filter({ hasText: 'MERGE' })).toHaveCount(1);
  await page.reload();
  await expect(page.getByText(/1 merchant.*3 aliases/)).toBeVisible();
});

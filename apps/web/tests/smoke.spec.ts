import { expect, test } from '@playwright/test';

test.describe('SpendWise Phase 1 Smoke', () => {
  test('renders overview, auth pages, and /health without console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    const healthRes = await page.request.get('/health');
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as { status: string; service: string };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.service).toBe('spendwise-web');

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.goto('/login');
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();

    await page.goto('/register');
    await expect(page.getByLabel('Display name')).toBeVisible();
    await expect(page.getByLabel('Default currency')).toBeVisible();

    expect(errors).toEqual([]);
  });
});

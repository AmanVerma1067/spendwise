'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  type AuthSessionResponse,
  type CurrencyCode,
  RegisterSchema,
  REGISTRATION_INVITE_HEADER,
  SUPPORTED_CURRENCY_CODES,
} from '@spendwise/shared';
import { ApiClientError, apiFetch, isPilot, setStoredSession } from '@/lib/api-client';

export default function RegisterPage(): React.ReactElement {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>('INR');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);

    const parsed = RegisterSchema.safeParse({
      displayName,
      email,
      password,
      defaultCurrency,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the form fields');
      return;
    }

    setSubmitting(true);
    try {
      const session = await apiFetch<AuthSessionResponse>('/auth/register', {
        method: 'POST',
        auth: false,
        headers: isPilot ? { [REGISTRATION_INVITE_HEADER]: invite.trim() } : undefined,
        body: JSON.stringify(parsed.data),
      });
      setStoredSession(session);
      router.push('/');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to reach server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-4 md:py-10">
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6 shadow-sm">
        <h1 className="text-xl font-bold tracking-tight">Create your SpendWise account</h1>
        <p className="mt-1.5 text-sm text-[var(--text-muted)]">
          Your accounts, currency, and strategy baseline are private to your profile.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
          <div>
            <label htmlFor="register-name" className="block text-sm font-medium mb-1.5">
              Display name
            </label>
            <input
              id="register-name"
              name="displayName"
              type="text"
              autoComplete="name"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex"
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label htmlFor="register-email" className="block text-sm font-medium mb-1.5">
              Email
            </label>
            <input
              id="register-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label htmlFor="register-password" className="block text-sm font-medium mb-1.5">
              Password
            </label>
            <input
              id="register-password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters with a number"
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label htmlFor="register-currency" className="block text-sm font-medium mb-1.5">
              Default currency
            </label>
            <select
              id="register-currency"
              name="defaultCurrency"
              value={defaultCurrency}
              onChange={(e) => setDefaultCurrency(e.target.value as CurrencyCode)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {SUPPORTED_CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          {isPilot && (
            <div>
              <label htmlFor="register-invite" className="block text-sm font-medium mb-1.5">
                Invitation code
              </label>
              <input
                id="register-invite"
                type="password"
                autoComplete="off"
                required
                value={invite}
                onChange={(event) => setInvite(event.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[var(--surface-border)] bg-transparent px-3.5 py-2.5 text-sm"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm px-4 py-2.5 transition-colors cursor-pointer"
          >
            {submitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-[var(--text-muted)]">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-teal-700 dark:text-teal-400">
            Sign in
          </Link>
        </p>
      </section>
    </div>
  );
}

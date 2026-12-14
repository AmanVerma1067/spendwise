'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  Landmark,
  LayoutDashboard,
  Layers,
  LogIn,
  LogOut,
  Plus,
  Settings,
  Wallet,
  X,
} from 'lucide-react';
import { TransactionType, type UserProfileDto } from '@spendwise/shared';
import { apiFetch, getStoredSession, getStoredUser, setStoredSession } from '@/lib/api-client';

const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/accounts', label: 'Accounts', icon: Wallet },
  { href: '/transactions', label: 'Ledger', icon: ArrowLeftRight },
  { href: '/buckets', label: 'Buckets', icon: Layers },
  { href: '/planning', label: 'Plan', icon: Landmark },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

const MOBILE_NAV_ITEMS = NAV_ITEMS.filter((item) => item.href !== '/settings');

export function AppShell({ children }: { children: React.ReactNode }): React.ReactElement {
  const pathname = usePathname();
  const router = useRouter();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [user, setUser] = useState<UserProfileDto | null>(null);

  useEffect(() => {
    const sync = (): void => setUser(getStoredUser());
    sync();
    window.addEventListener('spendwise-auth-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('spendwise-auth-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  async function handleLogout(): Promise<void> {
    const session = getStoredSession();
    try {
      if (session?.tokens.accessToken) {
        await apiFetch('/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: session.tokens.refreshToken }),
        });
      }
    } catch {
      // Clear local session regardless of network errors
    } finally {
      setStoredSession(null);
      router.push('/login');
    }
  }

  return (
    <div className="min-h-dvh flex flex-col md:flex-row">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary sidebar navigation"
        className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-6"
      >
        <div className="flex items-center gap-2.5 px-2 mb-8">
          <div className="h-9 w-9 rounded-xl bg-teal-700 text-white flex items-center justify-center font-bold">
            S
          </div>
          <div>
            <p className="font-semibold tracking-tight leading-none">SpendWise</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">Personal Finance OS</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-teal-700/10 text-teal-700 dark:text-teal-400'
                    : 'text-[var(--text-muted)] hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setQuickAddOpen(true)}
          className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-3 text-sm font-semibold transition-colors cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Quick Add</span>
        </button>

        <div className="mt-4 border-t border-[var(--surface-border)] pt-4">
          {user ? (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{user.displayName}</p>
                <p className="truncate text-xs text-[var(--text-muted)]">{user.email}</p>
              </div>
              <button
                type="button"
                aria-label="Sign out"
                onClick={() => void handleLogout()}
                className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-[var(--text-muted)] hover:bg-slate-100 dark:hover:bg-slate-800/60"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 md:pl-64 flex flex-col">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-20 flex md:hidden items-center justify-between border-b border-[var(--surface-border)] bg-[var(--surface-card)]/90 backdrop-blur px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-teal-700 text-white flex items-center justify-center text-sm font-bold">
              S
            </div>
            <span className="font-semibold tracking-tight">SpendWise</span>
          </div>
          {user ? (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--surface-border)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] cursor-pointer"
            >
              <span>{user.displayName}</span>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : (
            <Link
              href="/login"
              className="rounded-full bg-teal-700/10 px-2.5 py-1 text-xs font-medium text-teal-700 dark:text-teal-400"
            >
              Sign in
            </Link>
          )}
        </header>

        <main className="flex-1 px-4 py-5 md:px-8 md:py-8 pb-28 md:pb-10 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Quick-Add Floating Action Button */}
      <button
        type="button"
        aria-label="Quick add transaction"
        onClick={() => setQuickAddOpen(true)}
        className="md:hidden fixed right-4 bottom-20 z-30 h-14 w-14 rounded-full bg-teal-700 hover:bg-teal-800 text-white shadow-lg flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
      >
        <Plus className="h-6 w-6" aria-hidden="true" />
      </button>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-20 border-t border-[var(--surface-border)] bg-[var(--surface-card)]/95 backdrop-blur pb-safe"
      >
        <ul className="grid grid-cols-5">
          {MOBILE_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <li key={href}>
                <Link
                  href={href}
                  className={`flex flex-col items-center justify-center py-2.5 text-[11px] font-medium ${
                    active
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Icon className="h-5 w-5 mb-1" aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Quick-Add Sheet Placeholder (Phase 1 wires to POST /api/v1/transactions) */}
      {quickAddOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-add-title"
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50 p-0 md:p-4"
        >
          <div className="w-full md:max-w-md rounded-t-2xl md:rounded-2xl bg-[var(--surface-card)] border border-[var(--surface-border)] p-5 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 id="quick-add-title" className="text-base font-semibold">
                Quick-Add Entry (Preview)
              </h2>
              <button
                type="button"
                aria-label="Close quick add dialog"
                onClick={() => setQuickAddOpen(false)}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-[var(--text-muted)] mb-4">
              Phase 1 connects this 2-tap drawer directly to the deterministic ledger API.
              Supported entry types enforce strict transfer and credit-card settlement rules:
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                TransactionType.EXPENSE,
                TransactionType.INCOME,
                TransactionType.TRANSFER,
                TransactionType.CREDIT_CARD_PAYMENT,
              ].map((txType) => (
                <div
                  key={txType}
                  className="rounded-xl border border-[var(--surface-border)] px-3 py-2.5 font-mono"
                >
                  {txType}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

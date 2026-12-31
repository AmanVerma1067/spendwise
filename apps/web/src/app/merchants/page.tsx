'use client';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Store, ArrowRight, Search } from 'lucide-react';
import type {
  CategoryDto,
  MerchantDirectory,
  MerchantAliasDto,
  MerchantDto,
  MergePreviewDto,
} from '@spendwise/shared';
import { apiFetch, getStoredUser } from '@/lib/api-client';

const base = '/mdm/merchants';
const card =
  'rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4 space-y-3 min-w-0';
const field =
  'min-h-11 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 w-full min-w-0';
const primary =
  'rounded-xl min-h-11 bg-teal-700 px-4 text-white font-semibold cursor-pointer disabled:opacity-50';
const muted = 'text-[var(--text-muted)] text-sm';
type Action = (path: string, body: object, message: string) => void;
function MerchantOptions({ list }: { list: MerchantDto[] }) {
  return list.map((m) => (
    <option key={m.id} value={m.id}>
      {m.name} · {m.id.slice(0, 6)}
    </option>
  ));
}

function AliasReview({
  alias,
  list,
  save,
}: {
  alias: MerchantAliasDto;
  list: MerchantDto[];
  save: Action;
}) {
  const [choice, setChoice] = useState(alias.merchantId ?? alias.candidates[0]?.id ?? 'new');
  const [name, setName] = useState(alias.normalized.slice(0, 160));
  return (
    <article className={card}>
      <p className="font-semibold">{alias.raw}</p>
      <p className={muted}>
        {alias.normalized} · {alias.status.replaceAll('_', ' ').toLowerCase()}
      </p>
      {alias.candidates.map((c) => (
        <button
          key={c.id}
          onClick={() => setChoice(c.id)}
          className="flex w-full justify-between gap-3 text-left py-2 text-[var(--accent)]"
        >
          <span>{c.name}</span>
          <span>{c.score.toFixed(3)}</span>
        </button>
      ))}
      <label className="block">
        Assign to
        <select className={field} value={choice} onChange={(e) => setChoice(e.target.value)}>
          <MerchantOptions list={list} />
          <option value="new">Create a separate merchant</option>
        </select>
      </label>
      {choice === 'new' && (
        <input
          aria-label="New merchant name"
          maxLength={160}
          className={field}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      )}
      <button
        className={primary}
        disabled={choice === 'new' && !name.trim()}
        onClick={() =>
          save(
            '/aliases/' + alias.id,
            choice === 'new' ? { newName: name } : { merchantId: choice },
            'Alias confirmed.',
          )
        }
      >
        {alias.merchantId && choice !== alias.merchantId ? 'Reassign alias' : 'Confirm alias'}
      </button>
    </article>
  );
}

function Editor({
  item,
  categories,
  save,
}: {
  item: MerchantDto;
  categories: CategoryDto[];
  save: Action;
}) {
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState(item.defaultCategoryId ?? '');
  return (
    <div className="space-y-2">
      <label className="block">
        Display name
        <input
          value={name}
          maxLength={160}
          onChange={(e) => setName(e.target.value)}
          className={field}
        />
      </label>
      <label className="block">
        Default expense category
        <select value={category} onChange={(e) => setCategory(e.target.value)} className={field}>
          <option value="">No default</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <button
        className={primary}
        disabled={!name.trim()}
        onClick={() =>
          save('/' + item.id, { name, defaultCategoryId: category || null }, 'Merchant saved.')
        }
      >
        Save merchant
      </button>
    </div>
  );
}

export default function MerchantsPage() {
  const [directory, setDirectory] = useState<MerchantDirectory>();
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [section, setSection] = useState('Review');
  const [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false),
    [signedOut, setSignedOut] = useState(false);
  const [sourceId, source] = useState(''),
    [targetId, target] = useState(''),
    [overrideName, override] = useState('');
  const [plan, setPlan] = useState<MergePreviewDto>();
  const [query, search] = useState('');
  const [descriptor, setDescriptor] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (!getStoredUser()) {
        setSignedOut(true);
        return;
      }
      const [data, cats] = await Promise.all([
        apiFetch<MerchantDirectory>(base, { signal: controller.signal }),
        apiFetch<CategoryDto[]>('/categories', { signal: controller.signal }),
      ]);
      if (!controller.signal.aborted) {
        setDirectory(data);
        setCategories(cats.filter((c) => c.kind === 'EXPENSE'));
      }
    }
    void load().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, []);
  const list = directory?.merchants ?? [];
  const aliases = directory?.aliases ?? [];
  const grouped = new Map<string, MerchantAliasDto[]>();
  for (const alias of aliases) {
    if (!alias.merchantId) continue;
    const group = grouped.get(alias.merchantId) ?? [];
    group.push(alias);
    grouped.set(alias.merchantId, group);
  }
  const pending = aliases.filter((a) => a.status === 'NEEDS_REVIEW');
  const label = (id: string | null) => list.find((m) => m.id === id)?.name ?? id?.slice(0, 8);
  const category = (id: string | null) => categories.find((c) => c.id === id)?.name ?? 'No default';
  const merge = { sourceId, targetId, overrideName: overrideName.trim() || undefined };
  async function action(path: string, body: object, notice: string) {
    setBusy(true);
    setError('');
    setMessage('');
    setPlan(undefined);
    try {
      if (path === '/merge/preview') {
        setPlan(
          await apiFetch<MergePreviewDto>(base + path, {
            method: 'POST',
            body: JSON.stringify(body),
          }),
        );
        return;
      }
      const result = await apiFetch<{ indexed?: number }>(base + path, {
        method: ['/resolve', '/scan', '/merge'].includes(path) ? 'POST' : 'PATCH',
        body: JSON.stringify(body),
      });
      setDirectory(await apiFetch<MerchantDirectory>(base));
      setMessage(path === '/scan' ? result.indexed + ' expenses indexed.' : notice);
      if (path === '/merge') {
        source('');
        target('');
        override('');
        setSection('History');
      }
      if (path === '/resolve') {
        setDescriptor('');
        setSection('Review');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save changes');
    } finally {
      setBusy(false);
    }
  }
  if (signedOut) return <Link href="/login">Sign in to manage merchants</Link>;
  return (
    <div className="space-y-5 text-sm min-w-0 [overflow-wrap:anywhere]">
      <Link className="font-semibold text-[var(--accent)]" href="/transactions">
        ← Ledger
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Merchants</h1>
          <p className={muted}>
            {list.length} {list.length === 1 ? 'merchant' : 'merchants'} · {aliases.length}{' '}
            {aliases.length === 1 ? 'alias' : 'aliases'} · {pending.length} awaiting review
          </p>
        </div>
        <button
          className={primary}
          disabled={busy || !directory}
          onClick={() => void action('/scan', {}, '')}
        >
          Scan past expenses
        </button>
      </div>
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
      <p role="status">{busy ? 'Working…' : message}</p>
      {directory && (
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div className="grid grid-cols-4 rounded-xl bg-[var(--surface-card)] border border-[var(--surface-border)] p-1 text-xs sm:text-sm">
            {['Review', 'Directory', 'Merge', 'History'].map((tab) => (
              <button
                key={tab}
                aria-pressed={section === tab}
                onClick={() => {
                  setSection(tab);
                  setPlan(undefined);
                  setMessage('');
                  setError('');
                }}
                className={
                  'min-h-11 rounded-lg font-medium cursor-pointer ' +
                  (tab === section ? 'bg-teal-700 text-white' : '')
                }
              >
                {tab}
              </button>
            ))}
          </div>
          {section === 'Review' && (
            <>
              <div className={card}>
                <h2 className="font-semibold">Add a statement description</h2>
                <div className="flex flex-wrap gap-2">
                  <input
                    className={field + ' flex-1 basis-48'}
                    aria-label="Statement description"
                    maxLength={2048}
                    placeholder="Paste a merchant description"
                    value={descriptor}
                    onChange={(e) => setDescriptor(e.target.value)}
                  />
                  <button
                    className={primary}
                    disabled={!descriptor.trim()}
                    onClick={() =>
                      void action(
                        '/resolve',
                        { descriptor },
                        'Description checked. See Directory for existing matches.',
                      )
                    }
                  >
                    Find or propose
                  </button>
                </div>
                <p className={muted}>Saves a merchant alias for review. No payment is created.</p>
              </div>
              {!pending.length && (
                <p className={card}>
                  All caught up. Scan older expenses or add a description above.
                </p>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                {pending.map((a) => (
                  <AliasReview key={a.id} alias={a} list={list} save={action} />
                ))}
              </div>
            </>
          )}
          {section === 'Directory' && (
            <>
              <label className="flex items-center gap-2">
                <Search size={18} />
                <input
                  type="search"
                  value={query}
                  aria-label="Search merchants"
                  placeholder="Search names and aliases"
                  className={field}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <p className={muted}>
                Default categories apply to future confirmed matches. Existing purchases keep their
                original categories.
              </p>
              {list
                .filter((m) =>
                  [m.name, ...(grouped.get(m.id) ?? []).map((a) => a.raw)].some((s) =>
                    s.toLowerCase().includes(query.toLowerCase()),
                  ),
                )
                .map((m) => {
                  const rows = grouped.get(m.id) ?? [];
                  return (
                    <details key={m.id} className={card}>
                      <summary className="cursor-pointer">
                        <Store size={16} className="inline mr-2" />
                        <strong>{m.name}</strong> · {rows.length} aliases
                        <span className={'block mt-1 ' + muted}>
                          {m.trustRank ? 'Confirmed' : 'Proposed'} · {category(m.defaultCategoryId)}
                        </span>
                      </summary>
                      <Editor
                        key={m.name + m.defaultCategoryId}
                        item={m}
                        categories={categories}
                        save={action}
                      />
                      {rows.map((a) => (
                        <AliasReview key={a.id} alias={a} list={list} save={action} />
                      ))}
                    </details>
                  );
                })}
              {!list.length && <p>No merchants yet. Start with Review.</p>}
            </>
          )}
          {section === 'Merge' && (
            <div className={card}>
              <h2 className="font-semibold">Combine two merchant records</h2>
              <p className={muted}>
                The target keeps its ID. The higher-trust name wins and the target breaks ties.
                Purchases and balances stay intact.
              </p>
              <label className="block">
                Source
                <select
                  className={field}
                  value={sourceId}
                  onChange={(e) => {
                    source(e.target.value);
                    setPlan(undefined);
                    if (e.target.value === targetId) target('');
                  }}
                >
                  <option value="">Choose source</option>
                  <MerchantOptions list={list} />
                </select>
              </label>
              <label className="block">
                Target
                <select
                  className={field}
                  value={targetId}
                  onChange={(e) => {
                    target(e.target.value);
                    setPlan(undefined);
                  }}
                >
                  <option value="">Choose target</option>
                  <MerchantOptions list={list.filter((m) => m.id !== sourceId)} />
                </select>
              </label>
              <label className="block">
                Override name (optional)
                <input
                  className={field}
                  maxLength={160}
                  value={overrideName}
                  onChange={(e) => {
                    override(e.target.value);
                    setPlan(undefined);
                  }}
                />
              </label>
              {!plan ? (
                <button
                  className={primary}
                  disabled={!sourceId || !targetId}
                  onClick={() => void action('/merge/preview', merge, '')}
                >
                  Preview merge
                </button>
              ) : (
                <div className="space-y-3">
                  <p>
                    {plan.source.name} <ArrowRight className="inline" size={16} />{' '}
                    {plan.target.name}
                  </p>
                  <p>
                    Result · <strong>{plan.name}</strong> · {category(plan.defaultCategoryId)}
                  </p>
                  <p>
                    {plan.aliases} aliases · {plan.transactions} transactions · {plan.stagedRows}{' '}
                    staged rows
                  </p>
                  <p className={muted}>{plan.rule}. This merge cannot be undone from the app.</p>
                  <button
                    className={primary}
                    onClick={() =>
                      void action(
                        '/merge',
                        { ...merge, previewDigest: plan.previewDigest },
                        'Merchants merged.',
                      )
                    }
                  >
                    Confirm merge
                  </button>
                </div>
              )}
            </div>
          )}
          {section === 'History' && (
            <>
              {!directory.history.length && <p>No changes recorded yet.</p>}
              {directory.history.map((h) => (
                <details className={card} key={h.id}>
                  <summary className="cursor-pointer">
                    <strong>{h.action}</strong> · {label(h.targetId)}
                    <span className={'block ' + muted}>
                      {new Date(h.createdAt).toLocaleString()} · {h.rule}
                    </span>
                  </summary>
                  <pre className="whitespace-pre-wrap break-all text-xs">
                    {JSON.stringify(h.before, null, 2)}
                  </pre>
                </details>
              ))}
            </>
          )}
        </fieldset>
      )}
    </div>
  );
}

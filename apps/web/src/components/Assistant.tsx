'use client';

import { useState, useRef, useEffect } from 'react';
import {
  type AccountDto,
  type CategoryDto,
  type DocumentDto,
  AnomaliesSchema,
  ChatSchema,
  ExtractionSchema,
  SuggestionsSchema,
  CreateTransactionSchema,
  TransactionType,
} from '@spendwise/shared';
import { apiFetch, getStoredSession, getStoredUser } from '@/lib/api-client';
import { MessageCircle, X } from 'lucide-react';

const base = (process.env.NEXT_PUBLIC_AI_URL ?? 'http://localhost:8000').replace(/\/$/, '');
const field =
  'w-full min-w-0 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-3 text-base';
const primary = 'rounded-xl bg-teal-700 px-4 py-3 font-semibold text-white disabled:opacity-50';
const card =
  'space-y-3 rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4';
const tabs = ['Ask', 'Trends', 'Categories', 'Scan'] as const;

async function assistant(path: string, input: object) {
  const token = getStoredSession()?.tokens.accessToken;
  if (!token) throw new Error('Sign in again.');
  const options =
    input instanceof FormData
      ? { body: input, headers: new Headers() }
      : {
          body: JSON.stringify(input),
          headers: new Headers({ 'Content-Type': 'application/json' }),
        };
  options.headers.set('Authorization', 'Bearer ' + token);
  const response = await fetch(base + path, { method: 'POST', redirect: 'error', ...options });
  if (!response.ok)
    throw new Error(
      response.status === 401
        ? 'Session expired. Refresh the dashboard.'
        : ((await response.json()).detail ?? 'Assistant unavailable.'),
    );
  return response.json();
}

export function Assistant() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="flex w-full items-center justify-between gap-2 rounded-2xl border border-teal-600 p-4 font-semibold"
        onClick={() => setOpen(true)}
      >
        <span className="flex gap-2">
          <MessageCircle size={21} />
          Ask SpendWise
        </span>
        <span className="text-xs font-normal">Read-only assistant</span>
      </button>
      {open && <Drawer dismiss={() => setOpen(false)} />}
    </>
  );
}

function Drawer({ dismiss }: { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [owner] = useState(() => getStoredUser()?.id);
  const [tab, setTab] = useState<(typeof tabs)[number]>('Ask');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [question, setQuestion] = useState('How much did I spend this month?');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [answer, setAnswer] = useState<ReturnType<typeof ChatSchema.parse>>();
  const [flags, setFlags] = useState<ReturnType<typeof AnomaliesSchema.parse>>();
  const [docs, setDocs] = useState<DocumentDto[]>();
  const [search, setSearch] = useState(false);
  const [drafts, setDrafts] = useState<ReturnType<typeof SuggestionsSchema.parse>>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [draft, setDraft] = useState<ReturnType<typeof ExtractionSchema.parse>>();
  const [key, setKey] = useState('');
  const [file, setFile] = useState<File>();
  const [synthetic, setSynthetic] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    const check = () => {
      if (getStoredUser()?.id !== owner) dialog.current?.close();
    };
    window.addEventListener('storage', check);
    window.addEventListener('spendwise-auth-changed', check);
    return () => {
      window.removeEventListener('storage', check);
      window.removeEventListener('spendwise-auth-changed', check);
    };
  }, [owner]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      if (!owner || getStoredUser()?.id !== owner)
        throw new Error('Session changed. Reopen the assistant.');
      await task();
    } catch (e) {
      setNotice(
        e instanceof Error && e.name !== 'ZodError'
          ? e.message
          : 'Unexpected response. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  function changed() {
    setNotice('Confirmed and saved.');
    window.dispatchEvent(new Event('spendwise-ledger-changed'));
  }
  return (
    <dialog
      ref={dialog}
      onClose={dismiss}
      aria-label="SpendWise assistant"
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-lg overflow-y-auto bg-[var(--surface-bg)] text-sm text-[var(--text-primary)] backdrop:bg-slate-950/50"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between bg-[var(--surface-card)] px-4 py-2">
        <strong className="text-lg">SpendWise assistant</strong>
        <button
          onClick={() => dialog.current?.close()}
          aria-label="Close assistant"
          className="p-3"
        >
          <X size={20} />
        </button>
      </header>
      <fieldset disabled={busy} className="min-w-0 space-y-4 p-4 pb-12 [overflow-wrap:anywhere]">
        <nav className="flex flex-wrap justify-between rounded-xl bg-[var(--surface-card)]">
          {tabs.map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              onClick={() => {
                setTab(t);
                setNotice('');
              }}
              className="rounded-xl px-2.5 py-3 font-medium aria-pressed:bg-teal-700 aria-pressed:text-white"
            >
              {t}
            </button>
          ))}
        </nav>
        <p className="text-[var(--text-muted)]">
          Financial figures come from your ledger. Only confirmation saves a draft.
        </p>
        {(tab === 'Ask' || tab === 'Trends') && (
          <label className="block">
            Reporting month
            <input
              type="month"
              className={field}
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                setAnswer(undefined);
                setFlags(undefined);
              }}
            />
          </label>
        )}
        {tab !== 'Trends' && (
          <label className="flex items-start gap-2">
            <input
              className="mt-1 size-4 shrink-0"
              type="checkbox"
              checked={synthetic}
              onChange={(e) => {
                setSynthetic(e.target.checked);
                setSearch(false);
              }}
            />
            I’m using synthetic data only for model features.
          </label>
        )}
        {tab === 'Ask' && (
          <>
            <form
              className={card}
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  setAnswer(undefined);
                  setAnswer(
                    ChatSchema.parse(
                      await assistant('/chat', { question, month, documents: search, synthetic }),
                    ),
                  );
                });
              }}
            >
              <label>
                Question
                <textarea
                  className={field}
                  maxLength={800}
                  required
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={search}
                  disabled={!synthetic}
                  onChange={(e) => setSearch(e.target.checked)}
                />
                Search indexed PDFs
              </label>
              <button className={primary}>Get answer</button>
            </form>
            {answer && (
              <article className={card}>
                <strong className="text-lg">{answer.answer}</strong>
                <p>
                  {answer.period} · {answer.source}
                </p>
                {answer.degraded && <p>Model unavailable or off. Showing API data.</p>}
                {answer.citations.map((c, i) => (
                  <details key={i}>
                    <summary>
                      Document {i + 1} · chunk {c.chunkIndex + 1}
                    </summary>
                    <p>{c.documentId}</p>
                    <blockquote>{c.excerpt}</blockquote>
                  </details>
                ))}
              </article>
            )}
            <button
              className="py-3 underline"
              onClick={() =>
                void run(async () => {
                  const pdfs = (await apiFetch<DocumentDto[]>('/documents')).filter(
                    (d) => d.mimeType === 'application/pdf',
                  );
                  setDocs(pdfs);
                  if (!pdfs.length) setNotice('No PDFs in your vault.');
                })
              }
            >
              Browse vault PDFs
            </button>
            {docs?.map((doc) => (
              <div key={doc.id} className={card}>
                <p>{doc.originalFilename}</p>
                <button
                  disabled={!synthetic}
                  className={primary}
                  onClick={() =>
                    void run(async () => {
                      await assistant('/rag/index-document', { documentId: doc.id, synthetic });
                      setNotice('PDF indexed. Select Search indexed PDFs to use it.');
                    })
                  }
                >
                  Index synthetic PDF
                </button>
              </div>
            ))}
          </>
        )}
        {tab === 'Trends' && (
          <>
            <p>Compare category spending with the previous six months.</p>
            <button
              className={primary}
              onClick={() =>
                void run(async () => {
                  setFlags(undefined);
                  setFlags(
                    AnomaliesSchema.parse(await assistant('/analytics/anomalies', { month })),
                  );
                })
              }
            >
              Check spending
            </button>
            {flags?.length === 0 && <p>No unusual spending detected.</p>}
            {flags?.map((f, i) => (
              <article key={i} className={card}>
                <strong>
                  {f.category} · {f.currency} {f.spent}
                </strong>
                <p>{f.month} · Above the six-month range and at least 25% above the median.</p>
              </article>
            ))}
          </>
        )}
        {tab === 'Categories' && (
          <>
            <p>Review uncategorized expenses without a local merchant match.</p>
            <button
              disabled={!synthetic}
              className={primary}
              onClick={() =>
                void run(async () => {
                  const cats = await apiFetch<CategoryDto[]>('/categories');
                  setCategories(cats.filter((c) => c.kind === 'EXPENSE'));
                  const items = SuggestionsSchema.parse(
                    await assistant('/categorize/suggest', { synthetic }),
                  );
                  setDrafts(items);
                  if (!items.length) setNotice('No eligible expenses.');
                })
              }
            >
              Suggest categories
            </button>
            {drafts.map((d) => {
              const remove = () =>
                setDrafts((current) => current.filter((i) => i.transactionId !== d.transactionId));
              return (
                <form
                  className={card}
                  key={d.transactionId}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const categoryId = new FormData(e.currentTarget).get('category');
                    void run(async () => {
                      await apiFetch('/transactions/' + d.transactionId + '/category', {
                        method: 'PATCH',
                        body: JSON.stringify({ categoryId, confirm: true }),
                      });
                      remove();
                      changed();
                    });
                  }}
                >
                  <strong>{d.description}</strong>
                  <p>
                    {d.proposedCategory} · {Math.round(d.confidence * 100)}% confidence
                  </p>
                  <p>{d.reason}</p>
                  <label>
                    Category
                    <select
                      name="category"
                      required
                      className={field}
                      defaultValue={categories.find((c) => c.name === d.proposedCategory)?.id ?? ''}
                    >
                      <option value="">Choose category</option>
                      {categories.map((c) => (
                        <option value={c.id} key={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className={primary}>Confirm category</button>
                  <button type="button" className="p-3" onClick={remove}>
                    Decline
                  </button>
                </form>
              );
            })}
          </>
        )}
        {tab === 'Scan' && (
          <>
            <p>
              Synthetic receipt or payslip · PDF, PNG or JPEG up to 5 MiB. Use an ISO date and a
              labelled total or net pay.
            </p>
            <input
              aria-label="Synthetic file"
              type="file"
              className={field}
              accept="application/pdf,image/png,image/jpeg"
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                setDraft(undefined);
              }}
            />
            <button
              disabled={!file || !synthetic || !!draft}
              className={primary}
              onClick={() =>
                void run(async () => {
                  if (!file || file.size > 5242880) throw new Error('Select a file up to 5 MiB.');
                  const body = new FormData();
                  body.set('file', file);
                  body.set('synthetic', 'true');
                  setAccounts(
                    (await apiFetch<AccountDto[]>('/accounts')).filter((a) => !a.isArchived),
                  );
                  setDraft(ExtractionSchema.parse(await assistant('/ocr/extract-draft', body)));
                  setKey(crypto.randomUUID());
                })
              }
            >
              Extract draft
            </button>
            {draft && (
              <form
                className={card}
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = new FormData(e.currentTarget);
                  void run(async () => {
                    const account = accounts.find((a) => a.id === fields.get('account'));
                    if (!account) throw new Error('Select an account.');
                    const description = String(fields.get('description'));
                    const entry = CreateTransactionSchema.parse({
                      accountId: account.id,
                      transactionType: fields.get('kind'),
                      amount: fields.get('amount'),
                      currency: account.currency,
                      occurredAt: fields.get('date') + 'T00:00:00.000Z',
                      notes: description,
                    });
                    await apiFetch('/transactions', {
                      method: 'POST',
                      idempotencyKey: key,
                      body: JSON.stringify(entry),
                    });
                    setDraft(undefined);
                    changed();
                  });
                }}
              >
                <strong>
                  {draft.kind} · {Math.round(draft.confidence * 100)}% confidence
                </strong>
                <p>{draft.warnings.join(' ')}</p>
                <label>
                  Entry type
                  <select
                    className={field}
                    name="kind"
                    defaultValue={
                      draft.kind === 'receipt' ? TransactionType.EXPENSE : TransactionType.INCOME
                    }
                  >
                    <option value="EXPENSE">Expense</option>
                    <option value="INCOME">Income</option>
                  </select>
                </label>
                <label>
                  Description
                  <input
                    className={field}
                    name="description"
                    required
                    maxLength={160}
                    defaultValue={draft.description}
                  />
                </label>
                <label>
                  Amount
                  <input
                    className={field}
                    name="amount"
                    inputMode="decimal"
                    required
                    defaultValue={draft.amount}
                  />
                </label>
                <label>
                  Date
                  <input
                    className={field}
                    name="date"
                    type="date"
                    required
                    defaultValue={draft.date}
                  />
                </label>
                <label>
                  Account
                  <select name="account" required className={field}>
                    <option value="">Choose account</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {a.currency}
                      </option>
                    ))}
                  </select>
                </label>
                <button className={primary}>Confirm transaction</button>
                <button type="button" className="p-3" onClick={() => setDraft(undefined)}>
                  Decline
                </button>
              </form>
            )}
          </>
        )}
        <p role="status">{busy ? 'Working…' : notice}</p>
      </fieldset>
    </dialog>
  );
}

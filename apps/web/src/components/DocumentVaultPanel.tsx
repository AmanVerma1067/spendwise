'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  DocumentCategory,
  type DocumentDto,
  type PresignedDownloadResponseDto,
  type PresignedUploadResponseDto,
} from '@spendwise/shared';
import { ApiClientError, apiFetch } from '@/lib/api-client';

export function DocumentVaultPanel(): React.ReactElement {
  const [docs, setDocs] = useState<DocumentDto[]>([]);
  const [category, setCategory] = useState<DocumentCategory>(DocumentCategory.PAYSLIP);
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    try {
      setDocs(await apiFetch<DocumentDto[]>('/documents'));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load documents');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleUpload(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!file) return;
    setError(null);
    setStatus(null);
    setUploading(true);
    try {
      const presigned = await apiFetch<PresignedUploadResponseDto>('/documents/presigned-upload', {
        method: 'POST',
        body: JSON.stringify({
          category,
          filename: file.name,
          mimeType: file.type || 'application/pdf',
          sizeBytes: Math.max(1, file.size),
        }),
      });

      const putRes = await fetch(presigned.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });

      if (!putRes.ok) {
        throw new Error(`Storage upload failed (${putRes.status})`);
      }

      setStatus(`Uploaded ${file.name} securely.`);
      setFile(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleOpen(docId: string): Promise<void> {
    try {
      const res = await apiFetch<PresignedDownloadResponseDto>(
        `/documents/${docId}/presigned-download`,
      );
      window.open(res.downloadUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to generate download link');
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-4">
      <div>
        <h2 className="text-base font-semibold">Private Document Vault</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Files live in private S3/MinIO/R2 storage and open only via 5-minute presigned URLs.
        </p>
      </div>

      {error && <p className="text-xs text-rose-600">{error}</p>}
      {status && <p className="text-xs text-teal-700 dark:text-teal-400">{status}</p>}

      <form onSubmit={handleUpload} className="grid gap-3 sm:grid-cols-3">
        <select
          aria-label="Document category"
          value={category}
          onChange={(e) => setCategory(e.target.value as DocumentCategory)}
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
        >
          {Object.values(DocumentCategory).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <input
          type="file"
          required
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] px-3 py-2 text-xs"
        />

        <button
          type="submit"
          disabled={uploading || !file}
          className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
        >
          {uploading ? 'Uploading...' : 'Upload to Vault'}
        </button>
      </form>

      {docs.length > 0 && (
        <ul className="divide-y divide-[var(--surface-border)] text-sm">
          {docs.map((d) => (
            <li key={d.id} className="py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="font-medium">{d.originalFilename}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {d.category} · {(d.sizeBytes / 1024).toFixed(1)} KB
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleOpen(d.id)}
                className="rounded-lg border border-[var(--surface-border)] px-3 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Open (5m link)
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

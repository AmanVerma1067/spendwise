# Security & Privacy Architecture

SpendWise handles sensitive personal financial records across multiple users. Security and privacy controls are mandatory from Phase 1.

---

## 1. Authentication & Session Management

- **Password Hashing:** Current implementation uses salted Node `crypto.scrypt` (`64`-byte derived key, 16-byte random salt, constant-time `timingSafeEqual` verification) in `apps/api/src/modules/auth/crypto.util.ts`. Migration to versioned `Argon2id` (preserving legacy `scrypt` verification with login-time upgrade) is tracked as a follow-up item before public launch.
- **Token Architecture:**
  - Short-lived **Access JWT** (`15m`, signed with `JWT_SECRET`, passed via `Authorization: Bearer <token>` or secure HttpOnly cookie).
  - Rotating **Refresh Token** (`7d`, signed with distinct `JWT_REFRESH_SECRET`, stored hashed in PostgreSQL `refresh_sessions` table so sessions can be revoked per device).
- **Rate limiting:** Each API process allows 20 requests per IP and route per minute on `/api/v1/auth/login`, `/register` and `/refresh`. The in-memory limit resets on restart. Per-account and cross-replica limits remain open.
- **Proxy trust:** Express uses the connecting address by default. Set `TRUST_PROXY_IPS` to comma-separated, verified proxy IPs only when the ingress controls forwarded headers. Verify the client address at the actual host before rollout.
- **Production HTTP:** Require exact HTTPS CORS origins and an HTTPS storage origin. Disable Swagger and the Express identification header. Send `no-store`, `nosniff`, `DENY` and `no-referrer` response policies.

---

## 2. Multi-User Authorization & Ownership Isolation

- **Strict Tenant Isolation:** Every domain table (`accounts`, `transactions`, `categories`, `strategy_profiles`, `buckets`, `insurance_policies`, `documents`, `ingestion_batches`, `merchant_aliases`) carries a non-null `user_id` foreign key.
- **Mandatory Ownership Guard:** All repository/Drizzle queries MUST include `eq(table.userId, currentUser.id)` in their `WHERE` clause. Accessing another user's resource UUID returns `404 Not Found` (preventing ID enumeration) or `403 Forbidden`.
- **Cross-Account Validation:** For `TRANSFER` and `CREDIT_CARD_PAYMENT`, the backend verifies that **both** `accountId` and `counterpartyAccountId` belong to the authenticated `user_id` inside the same database transaction.

---

## 3. Private Document Vault & Storage Security

- **Private Bucket Policy:** MinIO (local) and Cloudflare R2 / Supabase Storage / S3 (production) buckets are configured with `anonymous set none` / Block Public Access enabled.
- **Presigned URLs Only:** Clients never receive permanent bucket URLs. Uploads and downloads use short-lived (`<= 5 minutes`) presigned URLs issued by `apps/api` only after verifying `document.user_id === currentUser.id`.
- **Object Key Isolation:** Storage keys are prefixed strictly by tenant and UUID:
  `users/<user_id>/documents/<document_id>/<sanitized_filename>`
- **Encryption:** TLS in transit (Vercel/Koyeb/Render/Cloudflare managed HTTPS) and server-side encryption at rest.

---

## 4. Data Hygiene, Logging & Secrets

- **No Sensitive Data in Logs:** Structured JSON logger redacts `Authorization`, `Cookie`, `password`, `passwordHash`, `refreshToken`, and raw financial CSV contents.
- **No Secrets in Git:** `.env*` (except `.env.example`), `*.pem`, `*.key`, and `data/raw/*` are strictly gitignored.
- **Upload Validation:** CSV/Excel and document uploads enforce strict MIME-type sniffing, file-size limits, and formula-injection sanitization on CSV exports (`=`, `+`, `-`, `@` prefix escaping).

---

## 5. AI Guardrails (Phase 3)

- **User-Scoped RAG:** `pgvector` similarity queries MUST filter `WHERE user_id = $1` before vector ranking (`<=>`) so one user's vaulted payslips or policies can never surface in another user's context.
- **No Autonomous Writes:** AI suggestions (categories, merchant merges, OCR-extracted transactions) are stored/returned as unconfirmed drafts until the user clicks Confirm in the UI.
- **Prompt Injection Defense:** Document text retrieved for RAG is wrapped as untrusted data blocks; AI tool invocations only expose read-only summary endpoints scoped to the authenticated user's JWT.
- **Free-Tier PII Masking:** Because Google AI Studio's free tier may use submitted prompts and files to improve Google products, `services/ai` MUST mask account numbers, PAN, Aadhaar, and full personal names before sending statement descriptors, document chunks, or receipt text to Gemini APIs.

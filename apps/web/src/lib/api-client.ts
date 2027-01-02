import type {
  ApiErrorResponse,
  ApiResponse,
  AuthSessionResponse,
  UserProfileDto,
} from '@spendwise/shared';

export const isPilot = process.env.NEXT_PUBLIC_PILOT === 'true';
const API_BASE_URL = isPilot
  ? '/api/v1'
  : (process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? 'http://localhost:4000/api/v1');

const STORAGE_KEY = 'spendwise_session_v1';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly batchId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export function getStoredSession(): AuthSessionResponse | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as AuthSessionResponse;
  } catch {
    return null;
  }
}

export function setStoredSession(session: AuthSessionResponse | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (!session) {
    window.localStorage.removeItem(STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  window.dispatchEvent(new Event('spendwise-auth-changed'));
}

export function getStoredUser(): UserProfileDto | null {
  return getStoredSession()?.user ?? null;
}

let refreshInFlight: Promise<AuthSessionResponse | null> | null = null;

async function refreshSession(): Promise<AuthSessionResponse | null> {
  const current = getStoredSession();
  if (!current?.tokens.refreshToken) {
    return null;
  }
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.tokens.refreshToken }),
      });
      if (!res.ok) {
        setStoredSession(null);
        return null;
      }
      const envelope = (await res.json()) as ApiResponse<AuthSessionResponse>;
      setStoredSession(envelope.data);
      return envelope.data;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { auth?: boolean; idempotencyKey?: string } = {},
): Promise<T> {
  const { auth = true, idempotencyKey, headers, ...init } = options;
  const session = auth ? getStoredSession() : null;

  const buildHeaders = (accessToken?: string): Headers => {
    const merged = new Headers(headers);
    if (!merged.has('Content-Type') && init.body) {
      merged.set('Content-Type', 'application/json');
    }
    if (accessToken) {
      merged.set('Authorization', `Bearer ${accessToken}`);
    }
    if (idempotencyKey) {
      merged.set('Idempotency-Key', idempotencyKey);
    }
    return merged;
  };

  let response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: buildHeaders(session?.tokens.accessToken),
  });

  if (response.status === 401 && auth && session?.tokens.refreshToken) {
    const renewed = await refreshSession();
    if (renewed) {
      response = await fetch(`${API_BASE_URL}${path}`, {
        ...init,
        headers: buildHeaders(renewed.tokens.accessToken),
      });
    }
  }

  if (!response.ok) {
    let code = 'HTTP_ERROR';
    let batchId: string | undefined;
    let message = `Request failed with status ${response.status}`;
    try {
      const errBody = (await response.json()) as ApiErrorResponse;
      if (errBody.error) {
        code = errBody.error.code;
        batchId = errBody.error.batchId;
        message =
          errBody.error.details && errBody.error.details.length > 0
            ? errBody.error.details.map((d) => d.issue).join('; ')
            : errBody.error.message;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiClientError(response.status, code, message, batchId);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const envelope = (await response.json()) as ApiResponse<T>;
  return envelope.data;
}

export interface ApiMeta {
  requestId: string;
  timestamp: string;
}

export interface ApiResponse<T> {
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorDetail {
  field?: string;
  issue: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  meta: ApiMeta & {
    path: string;
  };
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface HealthCheckStatus {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  timestamp: string;
  checks?: Record<string, 'ok' | 'error' | 'skipped'>;
}

export interface UserProfileDto {
  id: string;
  email: string;
  displayName: string;
  defaultCurrency: string;
  createdAt: string;
}

export interface AuthTokensDto {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

export interface AuthSessionResponse {
  user: UserProfileDto;
  tokens: AuthTokensDto;
}

export interface AccountDto {
  id: string;
  userId: string;
  name: string;
  institutionName: string | null;
  accountType: string;
  wallTag: string;
  bucketType: string | null;
  currency: string;
  currentBalance: string;
  creditLimit: string | null;
  collateralFdAccountId: string | null;
  nomineeAdded: boolean;
  nomineeUpdatedAt: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccountSummaryDto {
  currency: string;
  liquidCash: string;
  emergencyShieldCash: string;
  lockedCollateral: string;
  investedTotal: string;
  creditLiability: string;
  netWorth: string;
  activeAccountCount: number;
  missingNomineeCount: number;
}

export interface CategoryDto {
  id: string;
  userId: string;
  name: string;
  kind: string;
  isEssential: boolean;
  monthlyBudgetLimit: string | null;
  icon: string | null;
  createdAt: string;
}

export interface TransactionDto {
  id: string;
  userId: string;
  accountId: string;
  counterpartyAccountId: string | null;
  categoryId: string | null;
  transactionType: string;
  amount: string;
  currency: string;
  occurredAt: string;
  merchantRaw: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CategorySpendDto {
  categoryId: string | null;
  categoryName: string;
  isEssential: boolean;
  spent: string;
  monthlyBudgetLimit: string | null;
  utilizationPct: number | null;
}

export interface MonthlySummaryDto {
  month: string;
  currency: string;
  totalIncome: string;
  totalExpense: string;
  netSavings: string;
  savingsRatePct: number;
  categories: CategorySpendDto[];
}

export interface SafeToSpendDto {
  currency: string;
  asOfDate: string;
  remainingDaysInMonth: number;
  liquidCheckingBalance: string;
  emergencyShieldBalance: string;
  creditLiability: string;
  dailySafeToSpend: string;
}

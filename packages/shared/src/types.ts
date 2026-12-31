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
    batchId?: string;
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
  merchantReviewStatus?: string | null;
  merchantId?: string | null;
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

export interface AutoSweepConfig {
  minThreshold: string | null;
  warning: string | null;
}

export interface LifestyleInflationAlertDto {
  triggered: boolean;
  latestMonthlyIncome: string;
  trailingAvgIncome: string;
  increasePct: number;
  message: string | null;
}

export interface BucketDto {
  id: string;
  userId: string;
  bucketType: string;
  name: string;
  targetAmount: string;
  targetDate: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface BucketProgressDto {
  bucket1Target: string;
  bucket1Current: string;
  bucket1CoveragePct: number;
  bucket1Status: 'BUILDING' | 'FULL';
  redirectSurplusTriggered: boolean;
  recommendedAction: string;
  autoSweep: AutoSweepConfig;
  bucket2Total: string;
  bucket3Total: string;
  buckets: BucketDto[];
}

export interface ValuationGaugeDto {
  currentPe: number | null;
  lowBand: number | null;
  highBand: number | null;
  signal: 'UNCONFIGURED' | 'UNDERVALUED_LUMPSUM' | 'FAIR_STP' | 'EXPENSIVE_CAUTIOUS_STP';
}

export interface StrategyOverviewDto {
  profileConfigured: boolean;
  lifeStageMode: string;
  currency: string;
  monthlySurvivalBaseline: string;
  emergencyTargetMonths: number;
  emiCeilingPct: number;
  creditUtilizationAlertPct: number;
  bucketProgress: BucketProgressDto;
  lifestyleInflationAlert: LifestyleInflationAlertDto;
  valuationGauge: ValuationGaugeDto;
}

export interface SipProjectionDto {
  totalInvested: string;
  projectedValue: string;
  estimatedGain: string;
  ruleOf72Years: number;
}

export interface XirrResponseDto {
  annualizedReturnPct: number;
}

export interface CreditCardHealthDto {
  accountId: string;
  name: string;
  accountType: string;
  currency: string;
  currentLiability: string;
  creditLimit: string | null;
  utilizationPct: number | null;
  utilizationAlert: boolean;
  minimumDueWarning: string | null;
}

export interface CreditHealthDto {
  currency: string;
  utilizationThresholdPct: number;
  emiCeilingPct: number;
  monthlyGuaranteedIncome: string;
  monthlyEmiTotal: string;
  emiRatioPct: number;
  emiCeilingAlert: boolean;
  cards: CreditCardHealthDto[];
}

export interface RecurringRuleDto {
  id: string;
  userId: string;
  accountId: string;
  counterpartyAccountId: string | null;
  categoryId: string | null;
  title: string;
  transactionType: string;
  amount: string;
  currency: string;
  cadence: string;
  nextDueAt: string;
  isEmi: boolean;
  isActive: boolean;
  lastRunAt: string | null;
}

export interface UpcomingObligationsDto {
  currency: string;
  totalUpcomingAmount: string;
  items: RecurringRuleDto[];
}

export interface SalaryRecordDto {
  id: string;
  userId: string;
  payMonth: string;
  grossPay: string;
  basicPay: string;
  allowances: string;
  epfEmployee: string;
  epfEmployer: string;
  professionalTax: string;
  tdsDeducted: string;
  conditionalBonus: string;
  netCredited: string;
  guaranteedMonthlyTakeHome: string;
  createdAt: string;
}

export interface IndiaTaxEstimateResponseDto {
  taxYear: string;
  isEstimate: true;
  disclaimer: string;
  grossAnnualIncome: string;
  newRegimeTax: string;
  oldRegimeTax: string;
  recommendedRegime: 'NEW' | 'OLD';
  estimatedSavings: string;
}

export interface TaxChecklistDto {
  taxYear: string;
  preferredRegime: string;
  form16Verified: boolean;
  form26asReconciled: boolean;
  aisVerified: boolean;
}

export interface InsurancePolicyDto {
  id: string;
  userId: string;
  policyType: string;
  insurerName: string;
  sumInsured: string;
  annualPremium: string;
  roomRentCap: string | null;
  copayPct: number | null;
  waitingPeriodMonths: number | null;
  renewalDate: string | null;
  nomineeAdded: boolean;
}

export interface EpfAccountDto {
  userId: string;
  uanNumberMasked: string | null;
  currentBalance: string;
  transferReminderNote: string;
  nomineeAdded: boolean;
}

export interface HygieneOverviewDto {
  nomineeMissingCount: number;
  nomineeItems: Array<{ id: string; label: string; kind: string; nomineeAdded: boolean }>;
  epf: EpfAccountDto | null;
  policies: InsurancePolicyDto[];
}

export interface DocumentDto {
  id: string;
  userId: string;
  category: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  s3Key: string;
  createdAt: string;
}

export interface PresignedUploadResponseDto {
  document: DocumentDto;
  uploadUrl: string;
  expiresInSeconds: number;
}

export interface PresignedDownloadResponseDto {
  document: DocumentDto;
  downloadUrl: string;
  expiresInSeconds: number;
}

export interface CsvImportPreviewRowDto {
  rowNumber: number;
  occurredAt: string;
  description: string;
  referenceNo: string;
  transactionType: string;
  direction?: 'DEBIT' | 'CREDIT';
  amount: string;
  currency: string;
  externalRefHash: string;
  isDuplicate: boolean;
  needsReview?: boolean;
  suggestedMatchTransactionIds?: string[];
}

export interface CsvImportRejectedRowDto {
  rowNumber: number;
  rawRow: string;
  errorCode: string;
  errorMessage: string;
}

export interface CsvImportPreviewDto {
  accountId: string;
  previewDigest?: string;
  totalRows: number;
  validRows: CsvImportPreviewRowDto[];
  rejectedRows: CsvImportRejectedRowDto[];
  duplicateCount: number;
}

export interface CsvImportCommitResultDto {
  importedCount: number;
  skippedDuplicateCount: number;
  rejectedCount: number;
}

import { BadRequestException } from '@nestjs/common';
import { AccountType, AccountWallTag } from '@spendwise/shared';

export interface AccountPolicyShape {
  accountType: string;
  wallTag: string;
  collateralFdAccountId?: string | null;
}

export function isCreditCardAccount(acc: AccountPolicyShape): boolean {
  return (
    acc.accountType === AccountType.CREDIT_CARD_UNSECURED ||
    acc.accountType === AccountType.CREDIT_CARD_FD_BACKED ||
    acc.wallTag === AccountWallTag.CREDIT_LIABILITY
  );
}

export function isLockedCollateralAccount(acc: AccountPolicyShape): boolean {
  return (
    acc.accountType === AccountType.COLLATERAL_FD ||
    acc.wallTag === AccountWallTag.COLLATERAL_LOCKED
  );
}

export function isLockedEpfAccount(acc: AccountPolicyShape): boolean {
  return acc.accountType === AccountType.RETIREMENT_EPF;
}

export function isLiquidEmergencyAccount(acc: AccountPolicyShape): boolean {
  return (
    !isCreditCardAccount(acc) &&
    !isLockedCollateralAccount(acc) &&
    !isLockedEpfAccount(acc) &&
    acc.wallTag === AccountWallTag.EMERGENCY_SHIELD
  );
}

export function isLiquidCheckingAccount(acc: AccountPolicyShape): boolean {
  return (
    !isCreditCardAccount(acc) &&
    !isLockedCollateralAccount(acc) &&
    !isLockedEpfAccount(acc) &&
    acc.wallTag === AccountWallTag.INCOME_BILLS
  );
}

export function isInvestmentAccount(acc: AccountPolicyShape): boolean {
  return (
    !isCreditCardAccount(acc) &&
    !isLockedCollateralAccount(acc) &&
    acc.wallTag === AccountWallTag.INVESTMENTS
  );
}

/**
 * Signed balance convention for credit cards:
 * - Negative balance (-1500.00) represents debt / liability (1500.00).
 * - Positive balance (+100.00) from overpayment/refund represents credit surplus (asset), NOT debt.
 */
export function splitCreditCardBalance(balMinor: bigint): {
  liabilityMinor: bigint;
  surplusMinor: bigint;
} {
  if (balMinor < 0n) {
    return { liabilityMinor: -balMinor, surplusMinor: 0n };
  }
  return { liabilityMinor: 0n, surplusMinor: balMinor };
}

/**
 * Enforces one consistent account-type <-> wall-tag policy across create and update.
 */
export function assertValidAccountClassification(
  acc: AccountPolicyShape,
  options?: { requireCollateralForSecuredCard?: boolean },
): void {
  const isCardType =
    acc.accountType === AccountType.CREDIT_CARD_UNSECURED ||
    acc.accountType === AccountType.CREDIT_CARD_FD_BACKED;

  if (isCardType && acc.wallTag !== AccountWallTag.CREDIT_LIABILITY) {
    throw new BadRequestException(
      `Account type ${acc.accountType} must use wallTag CREDIT_LIABILITY`,
    );
  }
  if (!isCardType && acc.wallTag === AccountWallTag.CREDIT_LIABILITY) {
    throw new BadRequestException(
      `Only credit card account types may use wallTag CREDIT_LIABILITY`,
    );
  }

  if (
    acc.accountType === AccountType.COLLATERAL_FD &&
    acc.wallTag !== AccountWallTag.COLLATERAL_LOCKED
  ) {
    throw new BadRequestException(
      'COLLATERAL_FD accounts must use wallTag COLLATERAL_LOCKED and cannot be treated as liquid cash',
    );
  }

  if (
    acc.accountType === AccountType.RETIREMENT_EPF &&
    acc.wallTag !== AccountWallTag.INVESTMENTS
  ) {
    throw new BadRequestException(
      'RETIREMENT_EPF accounts must use wallTag INVESTMENTS and cannot be counted as liquid emergency cash',
    );
  }

  if (
    options?.requireCollateralForSecuredCard &&
    acc.accountType === AccountType.CREDIT_CARD_FD_BACKED &&
    !acc.collateralFdAccountId
  ) {
    throw new BadRequestException(
      'CREDIT_CARD_FD_BACKED accounts must link a valid collateralFdAccountId',
    );
  }
}

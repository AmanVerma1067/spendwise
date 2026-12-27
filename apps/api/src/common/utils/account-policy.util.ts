import { BadRequestException } from '@nestjs/common';
import { AccountType, AccountWallTag } from '@spendwise/shared';

export interface AccountPolicyShape {
  id?: string;
  accountType: string;
  wallTag: string;
  collateralFdAccountId?: string | null;
}

export function collectPledgedFdIds(
  items: ReadonlyArray<{
    accountType: string;
    collateralFdAccountId?: string | null;
    isArchived?: boolean;
  }>,
): Set<string> {
  const pledged = new Set<string>();
  for (const acc of items) {
    if (acc.isArchived) continue;
    if (acc.accountType === AccountType.CREDIT_CARD_FD_BACKED && acc.collateralFdAccountId) {
      pledged.add(acc.collateralFdAccountId.trim().toLowerCase());
    }
  }
  return pledged;
}

export function isCreditCardAccount(acc: AccountPolicyShape): boolean {
  return (
    acc.accountType === AccountType.CREDIT_CARD_UNSECURED ||
    acc.accountType === AccountType.CREDIT_CARD_FD_BACKED ||
    acc.wallTag === AccountWallTag.CREDIT_LIABILITY
  );
}

export function isLockedCollateralAccount(
  acc: AccountPolicyShape,
  pledgedFdIds?: ReadonlySet<string>,
): boolean {
  if (
    acc.accountType === AccountType.COLLATERAL_FD ||
    acc.wallTag === AccountWallTag.COLLATERAL_LOCKED
  ) {
    return true;
  }
  if (acc.id && pledgedFdIds?.has(acc.id.trim().toLowerCase())) {
    return true;
  }
  return false;
}

export function isLockedEpfAccount(acc: AccountPolicyShape): boolean {
  return acc.accountType === AccountType.RETIREMENT_EPF;
}

export function isLiquidEmergencyAccount(
  acc: AccountPolicyShape,
  pledgedFdIds?: ReadonlySet<string>,
): boolean {
  return (
    !isCreditCardAccount(acc) &&
    !isLockedCollateralAccount(acc, pledgedFdIds) &&
    !isLockedEpfAccount(acc) &&
    acc.wallTag === AccountWallTag.EMERGENCY_SHIELD
  );
}

export function isLiquidCheckingAccount(
  acc: AccountPolicyShape,
  pledgedFdIds?: ReadonlySet<string>,
): boolean {
  return (
    !isCreditCardAccount(acc) &&
    !isLockedCollateralAccount(acc, pledgedFdIds) &&
    !isLockedEpfAccount(acc) &&
    acc.wallTag === AccountWallTag.INCOME_BILLS
  );
}

export function isInvestmentAccount(
  acc: AccountPolicyShape,
  pledgedFdIds?: ReadonlySet<string>,
): boolean {
  return (
    !isCreditCardAccount(acc) &&
    !isLockedCollateralAccount(acc, pledgedFdIds) &&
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
 * Enforces one consistent account-type <-> wall-tag <-> collateral policy across create and update.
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
      'Only credit card account types may use wallTag CREDIT_LIABILITY',
    );
  }

  if (acc.collateralFdAccountId && acc.accountType !== AccountType.CREDIT_CARD_FD_BACKED) {
    throw new BadRequestException(
      'collateralFdAccountId may only be set on CREDIT_CARD_FD_BACKED accounts',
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

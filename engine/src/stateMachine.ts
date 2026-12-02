import { ChaincodeError, type OrgMSP, type RemittanceRecord, type RemittanceState } from './types.js';

export type ContractAction =
  | 'CreateRemittance'
  | 'SubmitComplianceAttestation'
  | 'ValidateBeneficiary'
  | 'LockFXRate'
  | 'MarkFundsInTransit'
  | 'SettleRemittance'
  | 'CreditBeneficiary'
  | 'RejectRemittance'
  | 'RaiseDispute'
  | 'RefundRemittance';

export const ALLOWED_TRANSITIONS: Record<RemittanceState, RemittanceState[]> = {
  INITIATED: ['COMPLIANCE_CLEARED', 'REJECTED'],
  COMPLIANCE_CLEARED: ['BENEFICIARY_VALIDATED', 'REJECTED'],
  BENEFICIARY_VALIDATED: ['FX_LOCKED', 'REJECTED'],
  FX_LOCKED: ['FUNDS_IN_TRANSIT', 'REJECTED'],
  FUNDS_IN_TRANSIT: ['SETTLED', 'REFUNDED'],
  SETTLED: ['CREDITED', 'REFUNDED'],
  CREDITED: [],
  REJECTED: ['REFUNDED'],
  REFUNDED: [],
};

export const ACTION_ALLOWED_ORGS: Record<ContractAction, OrgMSP[]> = {
  CreateRemittance: ['SenderBankMSP'],
  SubmitComplianceAttestation: ['SenderBankMSP'],
  ValidateBeneficiary: ['IndiaBankMSP'],
  LockFXRate: ['FxProviderMSP'],
  MarkFundsInTransit: ['SenderBankMSP'],
  SettleRemittance: ['IndiaBankMSP'],
  CreditBeneficiary: ['IndiaBankMSP'],
  RejectRemittance: ['SenderBankMSP', 'IndiaBankMSP'],
  RaiseDispute: ['SenderBankMSP', 'IndiaBankMSP'],
  RefundRemittance: ['SenderBankMSP'],
};

/**
 * Deterministic integer calculation for cross-border remittance payout.
 * All monetary amounts are minor units (1 AED = 100 fils, 1 INR = 100 paise).
 * fxRateScaled is integer INR per AED * 10000 (e.g., 228500 = 22.8500 INR/AED).
 */
export function computePayoutPaise(
  amountFils: number,
  feeFils: number,
  fxRateScaled: number,
): { netAedFils: number; payoutPaise: number } {
  if (!Number.isInteger(amountFils) || amountFils <= 0) {
    throw new ChaincodeError('ERR_INVALID_AMOUNT', 'amountFils must be a positive integer');
  }
  if (!Number.isInteger(feeFils) || feeFils < 0 || feeFils >= amountFils) {
    throw new ChaincodeError(
      'ERR_INVALID_AMOUNT',
      'feeFils must be a non-negative integer strictly less than amountFils',
    );
  }
  if (!Number.isInteger(fxRateScaled) || fxRateScaled <= 0) {
    throw new ChaincodeError('ERR_INVALID_AMOUNT', 'fxRateScaled must be a positive integer');
  }

  const netAedFils = amountFils - feeFils;
  const payoutPaise = Math.floor((netAedFils * fxRateScaled) / 10000);
  if (payoutPaise <= 0) {
    throw new ChaincodeError('ERR_INVALID_AMOUNT', 'Computed payoutPaise must be positive');
  }
  return { netAedFils, payoutPaise };
}

export function assertAuthorizedOrg(action: ContractAction, callerOrg: OrgMSP): void {
  const allowed = ACTION_ALLOWED_ORGS[action];
  if (!allowed.includes(callerOrg)) {
    throw new ChaincodeError(
      'ERR_WRONG_ORG',
      `Org ${callerOrg} is not authorized to perform ${action}; expected one of [${allowed.join(', ')}]`,
      { action, callerOrg, expectedOrgs: allowed },
    );
  }
}

export function assertValidTransition(
  record: RemittanceRecord,
  targetState: RemittanceState,
  action: ContractAction,
  nowMs: number,
): void {
  if (record.state === 'CREDITED' && (targetState === 'CREDITED' || targetState === 'REFUNDED')) {
    throw new ChaincodeError(
      'ERR_ALREADY_CREDITED',
      `Remittance ${record.remittanceId} is already CREDITED; ${action} is forbidden`,
      { remittanceId: record.remittanceId, currentState: record.state, targetState },
    );
  }

  // Specific typed errors when attempting to jump ahead in the pipeline
  if (action === 'SettleRemittance' || action === 'CreditBeneficiary') {
    if (record.state === 'INITIATED' || !record.compliancePassportId) {
      throw new ChaincodeError(
        'ERR_COMPLIANCE_MISSING',
        `Cannot execute ${action}: compliance attestation is missing (current state: ${record.state})`,
        { remittanceId: record.remittanceId, currentState: record.state },
      );
    }
    if (record.state === 'COMPLIANCE_CLEARED' || !record.beneficiaryValidationRef) {
      throw new ChaincodeError(
        'ERR_BENEFICIARY_NOT_VALIDATED',
        `Cannot execute ${action}: beneficiary has not been validated (current state: ${record.state})`,
        { remittanceId: record.remittanceId, currentState: record.state },
      );
    }
    if (record.state === 'BENEFICIARY_VALIDATED' || !record.fxQuoteId || !record.fxLockExpiresAt) {
      throw new ChaincodeError(
        'ERR_FX_LOCK_MISSING',
        `Cannot execute ${action}: FX rate lock is missing (current state: ${record.state})`,
        { remittanceId: record.remittanceId, currentState: record.state },
      );
    }
  }

  if (action === 'LockFXRate') {
    if (record.state === 'INITIATED') {
      throw new ChaincodeError(
        'ERR_COMPLIANCE_MISSING',
        'Cannot lock FX before compliance clearance',
        { remittanceId: record.remittanceId, currentState: record.state },
      );
    }
    if (record.state === 'COMPLIANCE_CLEARED') {
      throw new ChaincodeError(
        'ERR_BENEFICIARY_NOT_VALIDATED',
        'Cannot lock FX before beneficiary validation',
        { remittanceId: record.remittanceId, currentState: record.state },
      );
    }
  }

  if (action === 'MarkFundsInTransit' && record.state === 'BENEFICIARY_VALIDATED') {
    throw new ChaincodeError(
      'ERR_FX_LOCK_MISSING',
      'Cannot mark funds in transit without an FX lock',
      { remittanceId: record.remittanceId, currentState: record.state },
    );
  }

  const allowedTargets = ALLOWED_TRANSITIONS[record.state];
  if (!allowedTargets.includes(targetState)) {
    throw new ChaincodeError(
      'ERR_INVALID_TRANSITION',
      `Transition ${record.state} -> ${targetState} via ${action} is not allowed`,
      { remittanceId: record.remittanceId, currentState: record.state, targetState },
    );
  }

  // Enforce FX lock validity on MarkFundsInTransit and SettleRemittance
  if (action === 'MarkFundsInTransit' || action === 'SettleRemittance') {
    if (!record.fxLockExpiresAt || nowMs > record.fxLockExpiresAt) {
      throw new ChaincodeError(
        'ERR_FX_LOCK_EXPIRED',
        `FX rate lock expired at ${record.fxLockExpiresAt} (current ledger time ${nowMs})`,
        {
          remittanceId: record.remittanceId,
          fxLockExpiresAt: record.fxLockExpiresAt,
          nowMs,
        },
      );
    }
  }

  // Refund from SETTLED is only allowed when disputed
  if (action === 'RefundRemittance' && record.state === 'SETTLED' && !record.disputed) {
    throw new ChaincodeError(
      'ERR_INVALID_TRANSITION',
      'Cannot refund a SETTLED remittance unless a dispute has been raised first',
      { remittanceId: record.remittanceId, currentState: record.state },
    );
  }
}

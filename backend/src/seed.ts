import {
  sha256Hex,
  type BeneficiaryPrivatePayload,
  type SenderPrivatePayload,
} from '@remitbridge/engine';
import type { ComplianceAdapter, FxAdapter, NpciAdapter } from './adapters/externalAdapters.js';
import type { LedgerAdapter } from './adapters/ledgerAdapter.js';

export interface DemoProfile {
  id: string;
  label: string;
  senderSubjectHash: string;
  beneficiaryHash: string;
  senderPrivate: SenderPrivatePayload;
  beneficiaryPrivate: BeneficiaryPrivatePayload;
}

export const DEMO_PROFILES: DemoProfile[] = [
  {
    id: 'tariq-ananya',
    label: 'Tariq Al Mansoor -> Ananya Sharma (Repeat Sender)',
    senderSubjectHash: sha256Hex('subject:emirates-id:784-1990-4829104-1'),
    beneficiaryHash: sha256Hex('beneficiary:hdfc:50100234891234'),
    senderPrivate: {
      senderName: 'Tariq Al Mansoor',
      emiratesId: '784-1990-4829104-1',
      senderAccountNo: 'AE070331234567890123456',
      kycDocRef: 'KYC-DXB-2026-9914',
      amlScore: 14,
      sourceOfFunds: 'SALARY_TECH_CORP',
    },
    beneficiaryPrivate: {
      beneficiaryName: 'Ananya Sharma',
      accountNumber: '50100234891234',
      ifscCode: 'HDFC0001234',
      upiId: 'ananya.sharma@okhdfcbank',
      bankName: 'HDFC Bank Mumbai',
    },
  },
  {
    id: 'fatima-rohan',
    label: 'Fatima Al Zahra -> Rohan Kulkarni (New Sender)',
    senderSubjectHash: sha256Hex('subject:emirates-id:784-1993-7712045-2'),
    beneficiaryHash: sha256Hex('beneficiary:icici:004101554812'),
    senderPrivate: {
      senderName: 'Fatima Al Zahra',
      emiratesId: '784-1993-7712045-2',
      senderAccountNo: 'AE190240001234567890111',
      kycDocRef: 'KYC-AUH-2026-4410',
      amlScore: 18,
      sourceOfFunds: 'FAMILY_SUPPORT',
    },
    beneficiaryPrivate: {
      beneficiaryName: 'Rohan Kulkarni',
      accountNumber: '004101554812',
      ifscCode: 'ICIC0000041',
      upiId: 'rohan.k@okicici',
      bankName: 'ICICI Bank Pune',
    },
  },
  {
    id: 'frozen-beneficiary',
    label: 'Omar Khalid -> Frozen Account (Fail & Refund Profile)',
    senderSubjectHash: sha256Hex('subject:emirates-id:784-1988-3319022-9'),
    beneficiaryHash: sha256Hex('beneficiary:axis:99990000120000'),
    senderPrivate: {
      senderName: 'Omar Khalid',
      emiratesId: '784-1988-3319022-9',
      senderAccountNo: 'AE550350009911223344556',
      kycDocRef: 'KYC-SHJ-2026-1029',
      amlScore: 22,
      sourceOfFunds: 'BUSINESS_DIVIDEND',
    },
    beneficiaryPrivate: {
      beneficiaryName: 'Vikram Nair',
      accountNumber: '99990000120000',
      ifscCode: 'UTIB0000812',
      upiId: 'vikram.frozen@okaxis',
      bankName: 'Axis Bank Kochi',
    },
  },
];

export async function seedDemoLedger(
  ledger: LedgerAdapter,
  fx: FxAdapter,
  npci: NpciAdapter,
  compliance: ComplianceAdapter,
): Promise<{ seededRemittances: string[] }> {
  await ledger.reset();

  const p1 = DEMO_PROFILES[0];
  const now1 = ledger.now();
  const quote1 = fx.quote(250000, now1, 300); // AED 2,500.00

  // 1. Complete 7-step CREDITED remittance for Tariq -> Ananya, issuing PP-TARIQ-001
  await ledger.createRemittance(
    'SenderBankMSP',
    {
      remittanceId: 'REM-SEED-1001',
      senderSubjectHash: p1.senderSubjectHash,
      beneficiaryHash: p1.beneficiaryHash,
      amountFils: quote1.amountFils,
      feeFils: quote1.feeBreakdown.totalFeeFils,
      fxRateScaled: quote1.fxRateScaled,
    },
    {
      senderPrivate: p1.senderPrivate,
      beneficiaryPrivate: p1.beneficiaryPrivate,
    },
  );

  const comp1 = compliance.screenAndSign(
    p1.senderSubjectHash,
    p1.senderPrivate,
    ledger.getOrgPrivateKey('SenderBankMSP'),
    ledger.now(),
    { passportId: 'PP-TARIQ-001', ttlMs: 24 * 60 * 60 * 1000 },
  );
  await ledger.submitComplianceAttestation('SenderBankMSP', {
    remittanceId: 'REM-SEED-1001',
    passport: comp1.passport,
  });

  const val1 = npci.validateBeneficiary(p1.beneficiaryPrivate, ledger.now());
  await ledger.validateBeneficiary('IndiaBankMSP', {
    remittanceId: 'REM-SEED-1001',
    validationRef: val1.validationRef,
    valid: true,
  });

  await ledger.lockFXRate('FxProviderMSP', {
    remittanceId: 'REM-SEED-1001',
    fxQuoteId: quote1.quoteId,
    fxRateScaled: quote1.fxRateScaled,
    feeFils: quote1.feeBreakdown.totalFeeFils,
    fxLockExpiresAt: ledger.now() + 300_000,
  });

  await ledger.markFundsInTransit('SenderBankMSP', {
    remittanceId: 'REM-SEED-1001',
    transitRef: 'NOSTRO-DXB-1001',
  });

  const payout1 = npci.confirmCredit('REM-SEED-1001', ledger.now());
  await ledger.settleRemittance('IndiaBankMSP', {
    remittanceId: 'REM-SEED-1001',
    settlementRef: payout1.settlementRef,
  });

  await ledger.creditBeneficiary('IndiaBankMSP', {
    remittanceId: 'REM-SEED-1001',
    creditRef: payout1.creditRef,
  });

  // 2. Seed an in-progress INITIATED remittance (Fatima -> Rohan) for immediate inspection / illegal settlement demo
  const p2 = DEMO_PROFILES[1];
  const quote2 = fx.quote(120000, ledger.now(), 300); // AED 1,200.00
  await ledger.createRemittance(
    'SenderBankMSP',
    {
      remittanceId: 'REM-SEED-1002',
      senderSubjectHash: p2.senderSubjectHash,
      beneficiaryHash: p2.beneficiaryHash,
      amountFils: quote2.amountFils,
      feeFils: quote2.feeBreakdown.totalFeeFils,
      fxRateScaled: quote2.fxRateScaled,
    },
    {
      senderPrivate: p2.senderPrivate,
      beneficiaryPrivate: p2.beneficiaryPrivate,
    },
  );

  return { seededRemittances: ['REM-SEED-1001', 'REM-SEED-1002'] };
}

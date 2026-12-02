import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ChaincodeError,
  DrunixSimulatedEngine,
  computePayoutPaise,
  sha256Hex,
  signPassport,
  type CompliancePassport,
  type OrgMSP,
  type RemittanceState,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const vectorsPath = resolve(__dirname, '../../shared/test-vectors.json');
const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8')) as {
  mathVectors: Array<{
    name: string;
    amountFils: number;
    feeFils: number;
    fxRateScaled: number;
    expectedNetFils: number;
    expectedPayoutPaise: number;
  }>;
  validHappyPath: Array<{ action: string; org: OrgMSP; expectedState: RemittanceState }>;
  negativeCases: Array<{
    name: string;
    startState: RemittanceState | 'NONE';
    action: string;
    org: OrgMSP;
    expiredFx?: boolean;
    expiredPassport?: boolean;
    tamperedSignature?: boolean;
    expectedError: string;
  }>;
};

function makeSignedPassport(
  engine: DrunixSimulatedEngine,
  opts?: {
    passportId?: string;
    senderSubjectHash?: string;
    expiresOffsetMs?: number;
    result?: 'PASS' | 'FAIL';
    tamperSig?: boolean;
  },
): Omit<CompliancePassport, 'reuseCount'> {
  const now = engine.now();
  const base: Omit<CompliancePassport, 'signature' | 'reuseCount'> = {
    passportId: opts?.passportId ?? 'PP-TEST-001',
    senderSubjectHash: opts?.senderSubjectHash ?? sha256Hex('sender:test-1'),
    issuerOrg: 'SenderBankMSP',
    result: opts?.result ?? 'PASS',
    riskTier: 'LOW',
    issuedAt: now - 10_000,
    expiresAt: now + (opts?.expiresOffsetMs ?? 86_400_000),
    payloadHash: sha256Hex('kyc-dossier-hash'),
  };
  let sig = signPassport(base, engine.getOrgPrivateKey('SenderBankMSP'));
  if (opts?.tamperSig) {
    const buf = Buffer.from(sig, 'base64');
    buf[0] ^= 0xff;
    sig = buf.toString('base64');
  }
  return { ...base, signature: sig };
}

function advanceToState(
  engine: DrunixSimulatedEngine,
  remittanceId: string,
  targetState: RemittanceState,
  opts?: { expiredFx?: boolean },
): void {
  const senderSubjectHash = sha256Hex('sender:test-1');
  const beneficiaryHash = sha256Hex('ben:test-1');

  engine.createRemittance(
    'SenderBankMSP',
    {
      remittanceId,
      senderSubjectHash,
      beneficiaryHash,
      amountFils: 100000,
      feeFils: 1500,
      fxRateScaled: 228500,
    },
    {
      senderPrivate: {
        senderName: 'Tariq Al Mansoor',
        emiratesId: '784-1990-1234567-1',
        senderAccountNo: 'AE070331234567890123456',
        kycDocRef: 'KYC-UAE-8812',
        amlScore: 12,
        sourceOfFunds: 'SALARY',
      },
      beneficiaryPrivate: {
        beneficiaryName: 'Ananya Sharma',
        accountNumber: '50100234891234',
        ifscCode: 'HDFC0001234',
        upiId: 'ananya.sharma@okhdfcbank',
        bankName: 'HDFC Bank Mumbai',
      },
    },
  );
  if (targetState === 'INITIATED') return;

  engine.submitComplianceAttestation('SenderBankMSP', {
    remittanceId,
    passport: makeSignedPassport(engine, {
      passportId: `PP-${remittanceId}`,
      senderSubjectHash,
    }),
  });
  if (targetState === 'COMPLIANCE_CLEARED') return;

  engine.validateBeneficiary('IndiaBankMSP', {
    remittanceId,
    validationRef: `NPCI-VAL-${remittanceId}`,
  });
  if (targetState === 'BENEFICIARY_VALIDATED') return;

  engine.lockFXRate('FxProviderMSP', {
    remittanceId,
    fxQuoteId: `FXQ-${remittanceId}`,
    fxRateScaled: 228500,
    feeFils: 1500,
    fxLockExpiresAt: engine.now() + 60_000,
  });
  if (targetState === 'FX_LOCKED') {
    if (opts?.expiredFx) {
      engine.advanceClockMs(120_000);
    }
    return;
  }

  engine.markFundsInTransit('SenderBankMSP', {
    remittanceId,
    transitRef: `NOSTRO-${remittanceId}`,
  });
  if (targetState === 'FUNDS_IN_TRANSIT') {
    if (opts?.expiredFx) {
      engine.advanceClockMs(120_000);
    }
    return;
  }

  engine.settleRemittance('IndiaBankMSP', {
    remittanceId,
    settlementRef: `SETTLE-${remittanceId}`,
  });
  if (targetState === 'SETTLED') return;

  engine.creditBeneficiary('IndiaBankMSP', {
    remittanceId,
    creditRef: `IMPS-${remittanceId}`,
  });
}

function executeAction(
  engine: DrunixSimulatedEngine,
  remittanceId: string,
  action: string,
  org: OrgMSP,
  opts?: { expiredPassport?: boolean; tamperedSignature?: boolean },
) {
  const senderSubjectHash = sha256Hex('sender:test-1');
  switch (action) {
    case 'CreateRemittance':
      return engine.createRemittance(org, {
        remittanceId,
        senderSubjectHash,
        beneficiaryHash: sha256Hex('ben:test-1'),
        amountFils: 100000,
        feeFils: 1500,
        fxRateScaled: 228500,
        privateDataHash: sha256Hex('priv'),
      });
    case 'SubmitComplianceAttestation':
      return engine.submitComplianceAttestation(org, {
        remittanceId,
        passport: makeSignedPassport(engine, {
          passportId: `PP-ACT-${remittanceId}`,
          senderSubjectHash,
          expiresOffsetMs: opts?.expiredPassport ? -60_000 : 86_400_000,
          tamperSig: opts?.tamperedSignature,
        }),
      });
    case 'ValidateBeneficiary':
      return engine.validateBeneficiary(org, {
        remittanceId,
        validationRef: 'NPCI-VAL-1',
      });
    case 'LockFXRate':
      return engine.lockFXRate(org, {
        remittanceId,
        fxQuoteId: 'FXQ-1',
        fxRateScaled: 228500,
        feeFils: 1500,
        fxLockExpiresAt: engine.now() + 60_000,
      });
    case 'MarkFundsInTransit':
      return engine.markFundsInTransit(org, {
        remittanceId,
        transitRef: 'NOSTRO-1',
      });
    case 'SettleRemittance':
      return engine.settleRemittance(org, {
        remittanceId,
        settlementRef: 'SETTLE-1',
      });
    case 'CreditBeneficiary':
      return engine.creditBeneficiary(org, {
        remittanceId,
        creditRef: 'IMPS-1',
      });
    case 'RefundRemittance':
      return engine.refundRemittance(org, {
        remittanceId,
        refundRef: 'REFUND-1',
      });
    default:
      throw new Error(`Unknown action ${action}`);
  }
}

describe('RemitBridge Engine & Shared Vectors', () => {
  it('computes deterministic integer INR payout across all shared math vectors', () => {
    for (const v of vectors.mathVectors) {
      const res = computePayoutPaise(v.amountFils, v.feeFils, v.fxRateScaled);
      expect(res.netAedFils, v.name).toBe(v.expectedNetFils);
      expect(res.payoutPaise, v.name).toBe(v.expectedPayoutPaise);
    }
  });

  it('executes the full happy path state machine in exact order', () => {
    const engine = new DrunixSimulatedEngine();
    const remittanceId = 'REM-HAPPY-001';

    for (const step of vectors.validHappyPath) {
      const res = executeAction(engine, remittanceId, step.action, step.org);
      expect(res.result.state).toBe(step.expectedState);
    }

    const finalRec = engine.queryRemittance(remittanceId);
    expect(finalRec.state).toBe('CREDITED');
    expect(finalRec.history).toHaveLength(7);
    expect(engine.verifyChainIntegrity().valid).toBe(true);
    expect(engine.scanPublicLedgerForPII().clean).toBe(true);
  });

  it.each(vectors.negativeCases)(
    'rejects negative vector: $name ($expectedError)',
    (tc) => {
      const engine = new DrunixSimulatedEngine();
      const remittanceId = `REM-NEG-${tc.name}`;

      if (tc.startState !== 'NONE') {
        advanceToState(engine, remittanceId, tc.startState, { expiredFx: tc.expiredFx });
      }

      try {
        executeAction(engine, remittanceId, tc.action, tc.org, {
          expiredPassport: tc.expiredPassport,
          tamperedSignature: tc.tamperedSignature,
        });
        expect.unreachable(`Expected ${tc.expectedError} to be thrown`);
      } catch (err) {
        expect(err).toBeInstanceOf(ChaincodeError);
        expect((err as ChaincodeError).code).toBe(tc.expectedError);
      }
    },
  );

  it('reuses a valid compliance passport on a second transfer and skips re-screening', () => {
    const engine = new DrunixSimulatedEngine();
    const senderSubjectHash = sha256Hex('sender:repeat-customer');

    // Transfer 1 with fresh signed passport
    engine.createRemittance('SenderBankMSP', {
      remittanceId: 'REM-P1',
      senderSubjectHash,
      beneficiaryHash: sha256Hex('ben:1'),
      amountFils: 100000,
      feeFils: 1500,
      fxRateScaled: 228500,
      privateDataHash: sha256Hex('p1'),
    });
    const passport = makeSignedPassport(engine, {
      passportId: 'PP-REUSE-001',
      senderSubjectHash,
    });
    const first = engine.submitComplianceAttestation('SenderBankMSP', {
      remittanceId: 'REM-P1',
      passport,
    });
    expect(first.result.complianceMode).toBe('FRESH_ATTESTATION');
    expect(first.result.checksSaved).toBe(0);

    // Transfer 2 reuses PP-REUSE-001 without full payload or re-screening
    engine.createRemittance('SenderBankMSP', {
      remittanceId: 'REM-P2',
      senderSubjectHash,
      beneficiaryHash: sha256Hex('ben:2'),
      amountFils: 50000,
      feeFils: 1000,
      fxRateScaled: 228500,
      privateDataHash: sha256Hex('p2'),
    });
    const second = engine.submitComplianceAttestation('SenderBankMSP', {
      remittanceId: 'REM-P2',
      reusePassportId: 'PP-REUSE-001',
    });
    expect(second.result.state).toBe('COMPLIANCE_CLEARED');
    expect(second.result.complianceMode).toBe('PASSPORT_REUSED');
    expect(second.result.checksSaved).toBe(4);
    expect(second.result.secondsSaved).toBe(14);
    expect(engine.getPassport('PP-REUSE-001')?.reuseCount).toBe(1);

    // Now advance clock past expiry -> reuse must fail with ERR_PASSPORT_EXPIRED
    engine.advanceClockMs(90_000_000);
    engine.createRemittance('SenderBankMSP', {
      remittanceId: 'REM-P3',
      senderSubjectHash,
      beneficiaryHash: sha256Hex('ben:3'),
      amountFils: 50000,
      feeFils: 1000,
      fxRateScaled: 228500,
      privateDataHash: sha256Hex('p3'),
    });
    expect(() =>
      engine.submitComplianceAttestation('SenderBankMSP', {
        remittanceId: 'REM-P3',
        reusePassportId: 'PP-REUSE-001',
      }),
    ).toThrow(/ERR_PASSPORT_EXPIRED/);
  });

  it('enforces scoped Private Data Collections and proves zero PII on public ledger', () => {
    const engine = new DrunixSimulatedEngine();
    advanceToState(engine, 'REM-PRIV-001', 'CREDITED');

    const senderView = engine.getPrivateDataForOrg('REM-PRIV-001', 'SenderBankMSP');
    const indiaView = engine.getPrivateDataForOrg('REM-PRIV-001', 'IndiaBankMSP');
    const fxView = engine.getPrivateDataForOrg('REM-PRIV-001', 'FxProviderMSP');
    const regView = engine.getPrivateDataForOrg('REM-PRIV-001', 'RegulatorObserverMSP');

    expect(senderView.visibleCollections.map((c) => c.collection)).toEqual([
      'SenderBankPrivateCollection',
      'CorridorPrivateCollection',
    ]);
    expect(indiaView.visibleCollections.map((c) => c.collection)).toEqual([
      'IndiaBankPrivateCollection',
      'CorridorPrivateCollection',
    ]);
    expect(fxView.visibleCollections).toHaveLength(0);
    expect(fxView.redactedCollections).toHaveLength(3);
    expect(regView.visibleCollections).toHaveLength(0);

    const piiScan = engine.scanPublicLedgerForPII();
    expect(piiScan.clean).toBe(true);
    expect(piiScan.findings).toHaveLength(0);
  });

  it('supports fail/dispute -> refund and detects block tampering', () => {
    const engine = new DrunixSimulatedEngine();
    advanceToState(engine, 'REM-DISPUTE-001', 'SETTLED');

    // Cannot refund SETTLED without dispute
    expect(() =>
      engine.refundRemittance('SenderBankMSP', {
        remittanceId: 'REM-DISPUTE-001',
        refundRef: 'REF-NOPE',
      }),
    ).toThrow(/ERR_INVALID_TRANSITION/);

    // Raise dispute then refund
    engine.raiseDispute('IndiaBankMSP', {
      remittanceId: 'REM-DISPUTE-001',
      reason: 'Beneficiary bank rail timeout',
    });
    const refunded = engine.refundRemittance('SenderBankMSP', {
      remittanceId: 'REM-DISPUTE-001',
      refundRef: 'REF-OK-001',
    });
    expect(refunded.result.state).toBe('REFUNDED');

    expect(engine.verifyChainIntegrity().valid).toBe(true);
    engine.tamperBlockForDemo(2);
    const report = engine.verifyChainIntegrity();
    expect(report.valid).toBe(false);
    expect(report.brokenAtBlock).toBe(2);
    expect(engine.restoreTamperedBlocksForDemo()).toBe(1);
    expect(engine.verifyChainIntegrity().valid).toBe(true);
  });
});

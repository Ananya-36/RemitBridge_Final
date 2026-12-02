import {
  ChaincodeError,
  canonicalJson,
  computePayoutPaise,
  sha256Hex,
  signPassport,
  type BeneficiaryPrivatePayload,
  type CompliancePassport,
  type ComplianceResult,
  type RiskTier,
  type SenderPrivatePayload,
} from '@remitbridge/engine';

export interface FxQuote {
  simulated: true;
  adapter: 'FxAdapter';
  quoteId: string;
  corridor: 'AED_INR';
  amountFils: number;
  feeBreakdown: {
    corridorRailFeeFils: number;
    fxSpreadFeeFils: number;
    totalFeeFils: number;
  };
  netAedFils: number;
  fxRateScaled: number;
  fxRateDisplay: string;
  payoutPaise: number;
  issuedAt: number;
  expiresAt: number;
  ttlSeconds: number;
}

/**
 * FxAdapter [SIMULATED]
 * Generates AED -> INR quotes using deterministic integer minor-unit arithmetic.
 */
export class FxAdapter {
  private quotes = new Map<string, FxQuote>();

  public quote(amountFils: number, nowMs: number, ttlSeconds = 900): FxQuote {
    const corridorRailFeeFils = 500; // 5.00 AED flat rail fee
    const fxSpreadFeeFils = Math.max(200, Math.floor((amountFils * 35) / 10000)); // 0.35% spread
    const totalFeeFils = Math.min(amountFils - 100, corridorRailFeeFils + fxSpreadFeeFils);
    const fxRateScaled = 228500; // 22.8500 INR per AED

    const { netAedFils, payoutPaise } = computePayoutPaise(
      amountFils,
      totalFeeFils,
      fxRateScaled,
    );

    const quoteId = `FXQ-${sha256Hex(`${amountFils}:${nowMs}:${Math.random()}`).slice(0, 8).toUpperCase()}`;
    const quote: FxQuote = {
      simulated: true,
      adapter: 'FxAdapter',
      quoteId,
      corridor: 'AED_INR',
      amountFils,
      feeBreakdown: {
        corridorRailFeeFils,
        fxSpreadFeeFils,
        totalFeeFils,
      },
      netAedFils,
      fxRateScaled,
      fxRateDisplay: (fxRateScaled / 10000).toFixed(4),
      payoutPaise,
      issuedAt: nowMs,
      expiresAt: nowMs + ttlSeconds * 1000,
      ttlSeconds,
    };
    this.quotes.set(quoteId, quote);
    return structuredClone(quote);
  }

  public getQuote(quoteId: string, nowMs: number, expectedAmountFils?: number): FxQuote {
    const quote = this.quotes.get(quoteId);
    if (!quote) throw new ChaincodeError('ERR_FX_QUOTE_MISMATCH', 'FX quote was not issued by this provider.');
    if (quote.expiresAt <= nowMs) throw new ChaincodeError('ERR_FX_QUOTE_EXPIRED', 'FX quote has expired; request a new quote.');
    if (expectedAmountFils !== undefined && quote.amountFils !== expectedAmountFils) {
      throw new ChaincodeError('ERR_FX_QUOTE_MISMATCH', 'FX quote amount does not match the transfer.');
    }
    return structuredClone(quote);
  }
}

export interface NpciValidationResult {
  simulated: true;
  adapter: 'NpciAdapter';
  valid: boolean;
  validationRef: string;
  rail: 'UPI_CROSS_BORDER' | 'IMPS';
  rejectionReason?: string;
}

export interface NpciPayoutResult {
  simulated: true;
  adapter: 'NpciAdapter';
  creditRef: string;
  settlementRef: string;
  rail: 'UPI_CROSS_BORDER' | 'IMPS';
}

/**
 * NpciAdapter [SIMULATED]
 * Mimics NPCI International / BharatPay beneficiary lookup and domestic UPI/IMPS payout confirmation.
 */
export class NpciAdapter {
  public validateBeneficiary(
    beneficiary: BeneficiaryPrivatePayload,
    nowMs: number,
    forceFail = false,
  ): NpciValidationResult {
    const isFrozen =
      forceFail ||
      beneficiary.upiId?.toLowerCase().includes('frozen') ||
      beneficiary.upiId?.toLowerCase().includes('fail') ||
      beneficiary.accountNumber.endsWith('0000');

    const validationRef = `NPCI-VAL-${sha256Hex(`${beneficiary.accountNumber}:${nowMs}`).slice(0, 8).toUpperCase()}`;
    if (isFrozen) {
      return {
        simulated: true,
        adapter: 'NpciAdapter',
        valid: false,
        validationRef,
        rail: 'UPI_CROSS_BORDER',
        rejectionReason: 'NPCI PSP reported beneficiary account frozen / VPA inactive (ERR_BEN_FROZEN)',
      };
    }

    return {
      simulated: true,
      adapter: 'NpciAdapter',
      valid: true,
      validationRef,
      rail: beneficiary.upiId ? 'UPI_CROSS_BORDER' : 'IMPS',
    };
  }

  public confirmCredit(remittanceId: string, nowMs: number): NpciPayoutResult {
    const suffix = sha256Hex(`${remittanceId}:${nowMs}`).slice(0, 8).toUpperCase();
    return {
      simulated: true,
      adapter: 'NpciAdapter',
      settlementRef: `NPCI-STL-${suffix}`,
      creditRef: `IMPS-${suffix}`,
      rail: 'IMPS',
    };
  }
}

export interface ComplianceScreeningOutput {
  simulated: true;
  adapter: 'ComplianceAdapter';
  passport: Omit<CompliancePassport, 'reuseCount'>;
  checksPerformed: string[];
  elapsedMs: number;
}

/**
 * ComplianceAdapter [SIMULATED]
 * Simulates UAE bank KYC/AML/Sanctions screening and signs a non-PII Ed25519 Compliance Passport.
 */
export class ComplianceAdapter {
  public screenAndSign(
    senderSubjectHash: string,
    senderPrivate: SenderPrivatePayload,
    senderBankPrivateKeyBase64: string,
    nowMs: number,
    options?: {
      passportId?: string;
      ttlMs?: number;
      forceFail?: boolean;
    },
  ): ComplianceScreeningOutput {
    const result: ComplianceResult =
      options?.forceFail || senderPrivate.amlScore >= 80 ? 'FAIL' : 'PASS';
    const riskTier: RiskTier =
      senderPrivate.amlScore >= 70 ? 'HIGH' : senderPrivate.amlScore >= 35 ? 'MEDIUM' : 'LOW';

    const payloadHash = sha256Hex(canonicalJson(senderPrivate));
    const passportId =
      options?.passportId ??
      `PP-${senderSubjectHash.slice(0, 6).toUpperCase()}-${sha256Hex(`${nowMs}`).slice(0, 4).toUpperCase()}`;

    const unsigned: Omit<CompliancePassport, 'signature' | 'reuseCount'> = {
      passportId,
      senderSubjectHash,
      issuerOrg: 'SenderBankMSP',
      result,
      riskTier,
      issuedAt: nowMs,
      expiresAt: nowMs + (options?.ttlMs ?? 24 * 60 * 60 * 1000),
      payloadHash,
    };

    const signature = signPassport(unsigned, senderBankPrivateKeyBase64);
    return {
      simulated: true,
      adapter: 'ComplianceAdapter',
      passport: { ...unsigned, signature },
      checksPerformed: [
        'UAE_CBUAE_SANCTIONS_LIST',
        'PEP_ADVERSE_MEDIA',
        'EMIRATES_ID_KYC_VERIFY',
        'SOURCE_OF_FUNDS_VELOCITY',
      ],
      elapsedMs: 14200,
    };
  }
}

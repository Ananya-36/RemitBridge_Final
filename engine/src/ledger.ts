import {
  canonicalJson,
  createDefaultOrgIdentities,
  sha256Hex,
  verifyPassportSignature,
} from './crypto.js';
import {
  assertAuthorizedOrg,
  assertValidTransition,
  computePayoutPaise,
  type ContractAction,
} from './stateMachine.js';
import {
  ChaincodeError,
  type BeneficiaryPrivatePayload,
  type CompliancePassport,
  type IntegrityReport,
  type InvokeResult,
  type LedgerBlock,
  type LedgerEvent,
  type OrgIdentity,
  type OrgMSP,
  type PiiScanFinding,
  type PiiScanResult,
  type PrivateCollectionName,
  type PrivateDataEntry,
  type RemittanceRecord,
  type RemittanceState,
  type SenderPrivatePayload,
} from './types.js';

export interface CreateRemittanceInput {
  remittanceId: string;
  senderSubjectHash: string;
  beneficiaryHash: string;
  amountFils: number;
  feeFils: number;
  fxRateScaled: number;
  privateDataHash?: string;
  offeredFxQuoteId?: string;
  offeredFxQuoteExpiresAt?: number;
}

export interface CreateRemittanceTransient {
  senderPrivate?: SenderPrivatePayload;
  beneficiaryPrivate?: BeneficiaryPrivatePayload;
}

export interface SubmitComplianceInput {
  remittanceId: string;
  passport?: Omit<CompliancePassport, 'reuseCount'>;
  reusePassportId?: string;
}

export interface ValidateBeneficiaryInput {
  remittanceId: string;
  validationRef: string;
  valid?: boolean;
  rejectionReason?: string;
}

export interface LockFXRateInput {
  remittanceId: string;
  fxQuoteId: string;
  fxRateScaled: number;
  feeFils: number;
  fxLockExpiresAt: number;
}

export interface TransitInput {
  remittanceId: string;
  transitRef: string;
}

export interface SettleInput {
  remittanceId: string;
  settlementRef: string;
}

export interface CreditInput {
  remittanceId: string;
  creditRef: string;
}

export interface RejectInput {
  remittanceId: string;
  reason: string;
}

export interface DisputeInput {
  remittanceId: string;
  reason: string;
}

export interface RefundInput {
  remittanceId: string;
  refundRef: string;
}

export interface LedgerSnapshot {
  remittances: RemittanceRecord[];
  passports: CompliancePassport[];
  blocks: LedgerBlock[];
  privateData: PrivateDataEntry[];
  clockOffsetMs: number;
}

const COLLECTION_AUTH: Record<PrivateCollectionName, OrgMSP[]> = {
  SenderBankPrivateCollection: ['SenderBankMSP'],
  IndiaBankPrivateCollection: ['IndiaBankMSP'],
  CorridorPrivateCollection: ['SenderBankMSP', 'IndiaBankMSP'],
};

const SENSITIVE_FIELD_NAMES = [
  'senderName',
  'beneficiaryName',
  'emiratesId',
  'senderAccountNo',
  'accountNumber',
  'ifscCode',
  'upiId',
  'kycDocRef',
  'passportNo',
  'phone',
  'email',
];

export class DrunixSimulatedEngine {
  private remittances = new Map<string, RemittanceRecord>();
  private passports = new Map<string, CompliancePassport>();
  private subjectLatestPassport = new Map<string, string>();
  private privateStore = new Map<string, PrivateDataEntry>();
  private blocks: LedgerBlock[] = [];
  private demoTamperBackups = new Map<number, LedgerBlock>();
  private orgIdentities: Record<OrgMSP, OrgIdentity>;
  private clockOffsetMs = 0;
  private txCounter = 0;
  private baseTimeMs: number;
  private eventListeners = new Set<(event: LedgerEvent) => void>();

  constructor(baseTimeMs?: number) {
    this.orgIdentities = createDefaultOrgIdentities();
    this.baseTimeMs = baseTimeMs ?? Date.now();
    this.initGenesisBlock();
  }

  private initGenesisBlock(): void {
    const timestamp = this.baseTimeMs;
    const stateHash = this.computeWorldStateHash();
    const previousHash = '0'.repeat(64);
    const txId = 'tx-genesis-0000';
    const blockBody = {
      blockNumber: 0,
      timestamp,
      txId,
      callerOrg: 'RegulatorObserverMSP' as OrgMSP,
      method: 'Genesis',
      previousHash,
      stateHash,
      events: [] as LedgerEvent[],
    };
    this.blocks = [
      {
        ...blockBody,
        blockHash: sha256Hex(canonicalJson(blockBody)),
      },
    ];
  }

  public now(): number {
    if (this.baseTimeMs !== undefined && this.clockOffsetMs !== 0) {
      return Date.now() + this.clockOffsetMs;
    }
    return Date.now() + this.clockOffsetMs;
  }

  public getClockOffsetMs(): number {
    return this.clockOffsetMs;
  }

  public advanceClockMs(deltaMs: number): number {
    this.clockOffsetMs += deltaMs;
    return this.now();
  }

  public setClockOffsetMs(offsetMs: number): void {
    this.clockOffsetMs = offsetMs;
  }

  public onEvent(listener: (event: LedgerEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public getOrgIdentities(includePrivate = false): Record<OrgMSP, OrgIdentity> {
    const out = {} as Record<OrgMSP, OrgIdentity>;
    for (const key of Object.keys(this.orgIdentities) as OrgMSP[]) {
      const id = this.orgIdentities[key];
      out[key] = includePrivate
        ? { ...id }
        : {
            mspId: id.mspId,
            displayName: id.displayName,
            role: id.role,
            publicKeyBase64: id.publicKeyBase64,
          };
    }
    return out;
  }

  public getOrgPrivateKey(org: OrgMSP): string {
    const key = this.orgIdentities[org]?.privateKeyBase64;
    if (!key) {
      throw new ChaincodeError('ERR_WRONG_ORG', `No private key registered for ${org}`);
    }
    return key;
  }

  private nextTxId(): string {
    this.txCounter += 1;
    const seq = String(this.txCounter).padStart(4, '0');
    const suffix = sha256Hex(`${this.baseTimeMs}:${this.txCounter}`).slice(0, 12);
    return `tx-${seq}-${suffix}`;
  }

  private computeWorldStateHash(): string {
    const sortedRemittances = Array.from(this.remittances.values()).sort((a, b) =>
      a.remittanceId.localeCompare(b.remittanceId),
    );
    const sortedPassports = Array.from(this.passports.values()).sort((a, b) =>
      a.passportId.localeCompare(b.passportId),
    );
    return sha256Hex(canonicalJson({ remittances: sortedRemittances, passports: sortedPassports }));
  }

  private commitBlock(
    callerOrg: OrgMSP,
    method: string,
    remittanceId: string | undefined,
    txId: string,
    timestamp: number,
    events: LedgerEvent[],
  ): LedgerBlock {
    const prev = this.blocks[this.blocks.length - 1];
    const blockNumber = prev.blockNumber + 1;
    const previousHash = prev.blockHash;
    const stateHash = this.computeWorldStateHash();
    const blockBody = {
      blockNumber,
      timestamp,
      txId,
      callerOrg,
      method,
      remittanceId,
      previousHash,
      stateHash,
      events,
    };
    const block: LedgerBlock = {
      ...blockBody,
      blockHash: sha256Hex(canonicalJson(blockBody)),
    };
    this.blocks.push(block);
    for (const evt of events) {
      for (const listener of this.eventListeners) {
        listener(evt);
      }
    }
    return block;
  }

  private makeEvent(
    eventName: string,
    remittanceId: string,
    actorOrg: OrgMSP,
    txId: string,
    blockNumber: number,
    timestamp: number,
    payload: Record<string, unknown>,
  ): LedgerEvent {
    return {
      eventId: `evt-${blockNumber}-${sha256Hex(`${txId}:${eventName}`).slice(0, 8)}`,
      eventName,
      remittanceId,
      actorOrg,
      txId,
      blockNumber,
      timestamp,
      payload,
    };
  }

  private putPrivateEntry(
    collection: PrivateCollectionName,
    remittanceId: string,
    storedAt: number,
    payload: Record<string, unknown>,
  ): string {
    const dataHash = sha256Hex(canonicalJson(payload));
    const key = `${collection}:${remittanceId}`;
    this.privateStore.set(key, {
      collection,
      remittanceId,
      dataHash,
      storedAt,
      authorizedOrgs: [...COLLECTION_AUTH[collection]],
      payload: structuredClone(payload),
    });
    return dataHash;
  }

  private requireRemittance(remittanceId: string): RemittanceRecord {
    const rec = this.remittances.get(remittanceId);
    if (!rec) {
      throw new ChaincodeError('ERR_NOT_FOUND', `Remittance ${remittanceId} does not exist`);
    }
    return rec;
  }

  private recordTransition(
    rec: RemittanceRecord,
    action: ContractAction,
    toState: RemittanceState,
    actorOrg: OrgMSP,
    txId: string,
    blockNumber: number,
    timestamp: number,
    note?: string,
  ): void {
    const fromState = rec.state;
    rec.state = toState;
    rec.updatedAt = timestamp;
    rec.history.push({
      step: rec.history.length + 1,
      action,
      fromState,
      toState,
      actorOrg,
      txId,
      blockNumber,
      timestamp,
      note,
    });
  }

  // ==================== WRITE CONTRACT METHODS ====================

  public createRemittance(
    callerOrg: OrgMSP,
    input: CreateRemittanceInput,
    transient?: CreateRemittanceTransient,
  ): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('CreateRemittance', callerOrg);
    if (!input.remittanceId?.trim() || !input.senderSubjectHash?.trim() || !input.beneficiaryHash?.trim()) {
      throw new ChaincodeError(
        'ERR_INVALID_INPUT',
        'remittanceId, senderSubjectHash, and beneficiaryHash are required',
      );
    }
    if (this.remittances.has(input.remittanceId)) {
      throw new ChaincodeError('ERR_ALREADY_EXISTS', `Remittance ${input.remittanceId} already exists`);
    }

    const { netAedFils, payoutPaise } = computePayoutPaise(
      input.amountFils,
      input.feeFils,
      input.fxRateScaled,
    );

    const timestamp = this.now();
    let privateDataHash = input.privateDataHash ?? '';

    if (transient?.senderPrivate || transient?.beneficiaryPrivate) {
      const hashes: string[] = [];
      if (transient.senderPrivate) {
        hashes.push(
          this.putPrivateEntry(
            'SenderBankPrivateCollection',
            input.remittanceId,
            timestamp,
            transient.senderPrivate as unknown as Record<string, unknown>,
          ),
        );
      }
      if (transient.beneficiaryPrivate) {
        hashes.push(
          this.putPrivateEntry(
            'IndiaBankPrivateCollection',
            input.remittanceId,
            timestamp,
            transient.beneficiaryPrivate as unknown as Record<string, unknown>,
          ),
        );
      }
      const corridorHash = this.putPrivateEntry(
        'CorridorPrivateCollection',
        input.remittanceId,
        timestamp,
        {
          remittanceId: input.remittanceId,
          senderSubjectHash: input.senderSubjectHash,
          beneficiaryHash: input.beneficiaryHash,
          senderRecordHash: hashes[0] ?? null,
          beneficiaryRecordHash: hashes[1] ?? null,
        },
      );
      privateDataHash = sha256Hex(hashes.join(':') + ':' + corridorHash);
    } else if (!privateDataHash) {
      throw new ChaincodeError(
        'ERR_PRIVATE_DATA_MISSING',
        'Transient private data or precomputed privateDataHash is required',
      );
    }

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;

    const record: RemittanceRecord = {
      remittanceId: input.remittanceId,
      corridor: 'AED_INR',
      senderOrg: 'SenderBankMSP',
      beneficiaryOrg: 'IndiaBankMSP',
      senderSubjectHash: input.senderSubjectHash,
      beneficiaryHash: input.beneficiaryHash,
      privateDataHash,
      amountFils: input.amountFils,
      feeFils: input.feeFils,
      netAedFils,
      fxRateScaled: input.fxRateScaled,
      payoutPaise,
      offeredFxQuoteId: input.offeredFxQuoteId,
      offeredFxQuoteExpiresAt: input.offeredFxQuoteExpiresAt,
      state: 'INITIATED',
      checksSaved: 0,
      secondsSaved: 0,
      disputed: false,
      createdAt: timestamp,
      updatedAt: timestamp,
      history: [
        {
          step: 1,
          action: 'CreateRemittance',
          fromState: 'NONE',
          toState: 'INITIATED',
          actorOrg: callerOrg,
          txId,
          blockNumber,
          timestamp,
          note: 'Remittance initiated; PII stored strictly in scoped Private Data Collections',
        },
      ],
    };

    this.remittances.set(record.remittanceId, record);

    const events = [
      this.makeEvent('RemittanceInitiated', record.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        amountFils: record.amountFils,
        payoutPaise: record.payoutPaise,
        privateDataHash: record.privateDataHash,
      }),
    ];

    const block = this.commitBlock(callerOrg, 'CreateRemittance', record.remittanceId, txId, timestamp, events);
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(record),
    };
  }

  public submitComplianceAttestation(
    callerOrg: OrgMSP,
    input: SubmitComplianceInput,
  ): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('SubmitComplianceAttestation', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    let passportToUse: CompliancePassport;
    let mode: 'FRESH_ATTESTATION' | 'PASSPORT_REUSED';

    if (input.reusePassportId) {
      const existing = this.passports.get(input.reusePassportId);
      if (!existing) {
        throw new ChaincodeError(
          'ERR_PASSPORT_NOT_FOUND',
          `Compliance passport ${input.reusePassportId} not found`,
        );
      }
      passportToUse = existing;
      mode = 'PASSPORT_REUSED';
    } else if (input.passport) {
      passportToUse = { ...input.passport, reuseCount: 0 };
      mode = 'FRESH_ATTESTATION';
    } else {
      // Auto-resolve latest passport for sender if caller requested reuse implicitly
      const latestId = this.subjectLatestPassport.get(rec.senderSubjectHash);
      if (!latestId) {
        throw new ChaincodeError(
          'ERR_PASSPORT_NOT_FOUND',
          `No compliance passport provided or cached for sender ${rec.senderSubjectHash}`,
        );
      }
      const existing = this.passports.get(latestId);
      if (!existing) {
        throw new ChaincodeError('ERR_PASSPORT_NOT_FOUND', `Passport ${latestId} not found`);
      }
      passportToUse = existing;
      mode = 'PASSPORT_REUSED';
    }

    if (passportToUse.senderSubjectHash !== rec.senderSubjectHash) {
      throw new ChaincodeError(
        'ERR_PASSPORT_SUBJECT_MISMATCH',
        'Compliance passport senderSubjectHash does not match remittance sender',
      );
    }

    if (passportToUse.issuerOrg !== 'SenderBankMSP') {
      throw new ChaincodeError(
        'ERR_PASSPORT_ISSUER_UNAUTHORIZED',
        'Only Sender Bank may issue a Compliance Passport for this corridor.',
      );
    }

    const issuerIdentity = this.orgIdentities[passportToUse.issuerOrg];
    if (!issuerIdentity || !verifyPassportSignature(passportToUse, issuerIdentity.publicKeyBase64)) {
      throw new ChaincodeError(
        'ERR_PASSPORT_INVALID_SIG',
        `Ed25519 signature verification failed for passport ${passportToUse.passportId}`,
      );
    }

    if (passportToUse.expiresAt <= timestamp) {
      throw new ChaincodeError(
        'ERR_PASSPORT_EXPIRED',
        `Compliance passport ${passportToUse.passportId} expired at ${passportToUse.expiresAt}`,
        { passportId: passportToUse.passportId, expiresAt: passportToUse.expiresAt, nowMs: timestamp },
      );
    }

    const targetState: RemittanceState =
      passportToUse.result === 'PASS' ? 'COMPLIANCE_CLEARED' : 'REJECTED';

    assertValidTransition(rec, targetState, 'SubmitComplianceAttestation', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;

    if (mode === 'PASSPORT_REUSED') {
      passportToUse.reuseCount += 1;
      this.passports.set(passportToUse.passportId, passportToUse);
      rec.checksSaved = 4;
      rec.secondsSaved = 14;
    } else {
      this.passports.set(passportToUse.passportId, passportToUse);
      if (passportToUse.result === 'PASS') {
        this.subjectLatestPassport.set(rec.senderSubjectHash, passportToUse.passportId);
      }
      rec.checksSaved = 0;
      rec.secondsSaved = 0;
    }

    rec.compliancePassportId = passportToUse.passportId;
    rec.complianceMode = mode;
    rec.riskTier = passportToUse.riskTier;
    if (targetState === 'REJECTED') {
      rec.rejectionReason = 'AML/KYC screening returned FAIL';
    }

    const note =
      targetState === 'REJECTED'
        ? 'Compliance attestation failed; remittance moved to REJECTED'
        : mode === 'PASSPORT_REUSED'
          ? `Reused valid Compliance Passport ${passportToUse.passportId} (4 checks & 14s saved)`
          : `Fresh Compliance Passport ${passportToUse.passportId} verified via Ed25519`;

    this.recordTransition(
      rec,
      'SubmitComplianceAttestation',
      targetState,
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      note,
    );

    const events = [
      this.makeEvent(
        targetState === 'COMPLIANCE_CLEARED' ? 'ComplianceCleared' : 'ComplianceRejected',
        rec.remittanceId,
        callerOrg,
        txId,
        blockNumber,
        timestamp,
        {
          passportId: passportToUse.passportId,
          mode,
          riskTier: passportToUse.riskTier,
          checksSaved: rec.checksSaved,
          secondsSaved: rec.secondsSaved,
        },
      ),
    ];

    const block = this.commitBlock(
      callerOrg,
      'SubmitComplianceAttestation',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );

    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public validateBeneficiary(
    callerOrg: OrgMSP,
    input: ValidateBeneficiaryInput,
  ): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('ValidateBeneficiary', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();
    const isValid = input.valid !== false;
    const targetState: RemittanceState = isValid ? 'BENEFICIARY_VALIDATED' : 'REJECTED';

    assertValidTransition(rec, targetState, 'ValidateBeneficiary', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;

    if (isValid) {
      rec.beneficiaryValidationRef = input.validationRef;
    } else {
      rec.rejectionReason = input.rejectionReason ?? 'Beneficiary account validation failed at NPCI PSP';
    }

    this.recordTransition(
      rec,
      'ValidateBeneficiary',
      targetState,
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      isValid
        ? `Beneficiary verified (${input.validationRef})`
        : `Beneficiary rejected: ${rec.rejectionReason}`,
    );

    const events = [
      this.makeEvent(
        isValid ? 'BeneficiaryValidated' : 'BeneficiaryRejected',
        rec.remittanceId,
        callerOrg,
        txId,
        blockNumber,
        timestamp,
        {
          validationRef: input.validationRef,
          valid: isValid,
          rejectionReason: rec.rejectionReason ?? null,
        },
      ),
    ];

    const block = this.commitBlock(
      callerOrg,
      'ValidateBeneficiary',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public lockFXRate(callerOrg: OrgMSP, input: LockFXRateInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('LockFXRate', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    assertValidTransition(rec, 'FX_LOCKED', 'LockFXRate', timestamp);

    if (!input.fxQuoteId?.trim()) {
      throw new ChaincodeError('ERR_INVALID_INPUT', 'fxQuoteId is required');
    }
    if (input.fxLockExpiresAt <= timestamp) {
      throw new ChaincodeError(
        'ERR_FX_LOCK_EXPIRED',
        'Cannot lock an FX quote whose expiry is already in the past',
      );
    }
    if (rec.offeredFxQuoteId) {
      if (rec.offeredFxQuoteExpiresAt === undefined || rec.offeredFxQuoteExpiresAt <= timestamp) {
        throw new ChaincodeError('ERR_FX_QUOTE_EXPIRED', 'The customer-accepted FX quote has expired. The customer must review and accept a new quote.');
      }
      if (input.fxQuoteId !== rec.offeredFxQuoteId || input.fxRateScaled !== rec.fxRateScaled || input.feeFils !== rec.feeFils || input.fxLockExpiresAt !== rec.offeredFxQuoteExpiresAt) {
        throw new ChaincodeError('ERR_FX_QUOTE_MISMATCH', 'FX lock must use the exact rate, fees, quote ID, and expiry accepted by the customer.');
      }
    }

    const { netAedFils, payoutPaise } = computePayoutPaise(
      rec.amountFils,
      input.feeFils,
      input.fxRateScaled,
    );

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;

    rec.fxQuoteId = input.fxQuoteId;
    rec.feeFils = input.feeFils;
    rec.netAedFils = netAedFils;
    rec.fxRateScaled = input.fxRateScaled;
    rec.payoutPaise = payoutPaise;
    rec.fxLockExpiresAt = input.fxLockExpiresAt;

    this.recordTransition(
      rec,
      'LockFXRate',
      'FX_LOCKED',
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      `FX locked (${input.fxQuoteId}) at ${(input.fxRateScaled / 10000).toFixed(4)} INR/AED`,
    );

    const events = [
      this.makeEvent('FXRateLocked', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        fxQuoteId: rec.fxQuoteId,
        fxRateScaled: rec.fxRateScaled,
        payoutPaise: rec.payoutPaise,
        fxLockExpiresAt: rec.fxLockExpiresAt,
      }),
    ];

    const block = this.commitBlock(callerOrg, 'LockFXRate', rec.remittanceId, txId, timestamp, events);
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public markFundsInTransit(callerOrg: OrgMSP, input: TransitInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('MarkFundsInTransit', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    assertValidTransition(rec, 'FUNDS_IN_TRANSIT', 'MarkFundsInTransit', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;
    rec.transitRef = input.transitRef;

    this.recordTransition(
      rec,
      'MarkFundsInTransit',
      'FUNDS_IN_TRANSIT',
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      `Nostro cover dispatched (${input.transitRef})`,
    );

    const events = [
      this.makeEvent('FundsInTransit', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        transitRef: input.transitRef,
      }),
    ];

    const block = this.commitBlock(
      callerOrg,
      'MarkFundsInTransit',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public settleRemittance(callerOrg: OrgMSP, input: SettleInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('SettleRemittance', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    assertValidTransition(rec, 'SETTLED', 'SettleRemittance', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;
    rec.settlementRef = input.settlementRef;

    this.recordTransition(
      rec,
      'SettleRemittance',
      'SETTLED',
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      `Corridor settlement finalized (${input.settlementRef})`,
    );

    const events = [
      this.makeEvent('RemittanceSettled', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        settlementRef: input.settlementRef,
        payoutPaise: rec.payoutPaise,
      }),
    ];

    const block = this.commitBlock(
      callerOrg,
      'SettleRemittance',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public creditBeneficiary(callerOrg: OrgMSP, input: CreditInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('CreditBeneficiary', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    assertValidTransition(rec, 'CREDITED', 'CreditBeneficiary', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;
    rec.creditRef = input.creditRef;
    rec.creditedAt = timestamp;

    this.recordTransition(
      rec,
      'CreditBeneficiary',
      'CREDITED',
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      `Beneficiary account credited via domestic rail (${input.creditRef})`,
    );

    const events = [
      this.makeEvent('BeneficiaryCredited', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        creditRef: input.creditRef,
        payoutPaise: rec.payoutPaise,
      }),
    ];

    const block = this.commitBlock(
      callerOrg,
      'CreditBeneficiary',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public rejectRemittance(callerOrg: OrgMSP, input: RejectInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('RejectRemittance', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    assertValidTransition(rec, 'REJECTED', 'RejectRemittance', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;
    rec.rejectionReason = input.reason;

    this.recordTransition(
      rec,
      'RejectRemittance',
      'REJECTED',
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      `Rejected: ${input.reason}`,
    );

    const events = [
      this.makeEvent('RemittanceRejected', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        reason: input.reason,
      }),
    ];

    const block = this.commitBlock(
      callerOrg,
      'RejectRemittance',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public raiseDispute(callerOrg: OrgMSP, input: DisputeInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('RaiseDispute', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    if (rec.state !== 'FUNDS_IN_TRANSIT' && rec.state !== 'SETTLED' && rec.state !== 'REJECTED') {
      throw new ChaincodeError(
        'ERR_INVALID_TRANSITION',
        `Disputes can only be raised in FUNDS_IN_TRANSIT, SETTLED, or REJECTED (current: ${rec.state})`,
      );
    }

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;
    rec.disputed = true;
    rec.disputeReason = input.reason;
    rec.disputeRaisedBy = callerOrg;
    rec.updatedAt = timestamp;
    rec.history.push({
      step: rec.history.length + 1,
      action: 'RaiseDispute',
      fromState: rec.state,
      toState: rec.state,
      actorOrg: callerOrg,
      txId,
      blockNumber,
      timestamp,
      note: `Dispute opened: ${input.reason}`,
    });

    const events = [
      this.makeEvent('DisputeRaised', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        reason: input.reason,
        raisedBy: callerOrg,
      }),
    ];

    const block = this.commitBlock(callerOrg, 'RaiseDispute', rec.remittanceId, txId, timestamp, events);
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  public refundRemittance(callerOrg: OrgMSP, input: RefundInput): InvokeResult<RemittanceRecord> {
    assertAuthorizedOrg('RefundRemittance', callerOrg);
    const rec = this.requireRemittance(input.remittanceId);
    const timestamp = this.now();

    assertValidTransition(rec, 'REFUNDED', 'RefundRemittance', timestamp);

    const txId = this.nextTxId();
    const blockNumber = this.blocks.length;
    rec.refundRef = input.refundRef;

    this.recordTransition(
      rec,
      'RefundRemittance',
      'REFUNDED',
      callerOrg,
      txId,
      blockNumber,
      timestamp,
      `Funds refunded to sender (${input.refundRef})`,
    );

    const events = [
      this.makeEvent('RemittanceRefunded', rec.remittanceId, callerOrg, txId, blockNumber, timestamp, {
        refundRef: input.refundRef,
        amountFils: rec.amountFils,
      }),
    ];

    const block = this.commitBlock(
      callerOrg,
      'RefundRemittance',
      rec.remittanceId,
      txId,
      timestamp,
      events,
    );
    return {
      txId,
      blockNumber: block.blockNumber,
      blockHash: block.blockHash,
      timestamp,
      events,
      result: structuredClone(rec),
    };
  }

  // ==================== READ / QUERY METHODS ====================

  public queryRemittance(remittanceId: string): RemittanceRecord {
    return structuredClone(this.requireRemittance(remittanceId));
  }

  public getRemittanceHistory(remittanceId: string) {
    return structuredClone(this.requireRemittance(remittanceId).history);
  }

  public listRemittances(): RemittanceRecord[] {
    return Array.from(this.remittances.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => structuredClone(r));
  }

  public getPassport(passportId: string): CompliancePassport | undefined {
    const p = this.passports.get(passportId);
    return p ? structuredClone(p) : undefined;
  }

  public getLatestPassportForSubject(senderSubjectHash: string): CompliancePassport | undefined {
    const id = this.subjectLatestPassport.get(senderSubjectHash);
    if (!id) return undefined;
    return this.getPassport(id);
  }

  public listPassports(): CompliancePassport[] {
    return Array.from(this.passports.values()).map((p) => structuredClone(p));
  }

  public getBlocks(): LedgerBlock[] {
    return structuredClone(this.blocks);
  }

  public getAllEvents(): LedgerEvent[] {
    return this.blocks.flatMap((b) => structuredClone(b.events));
  }

  public getPrivateDataForOrg(remittanceId: string, viewerOrg: OrgMSP): {
    viewerOrg: OrgMSP;
    visibleCollections: PrivateDataEntry[];
    redactedCollections: Array<{ collection: PrivateCollectionName; reason: string; dataHash?: string }>;
  } {
    const visibleCollections: PrivateDataEntry[] = [];
    const redactedCollections: Array<{
      collection: PrivateCollectionName;
      reason: string;
      dataHash?: string;
    }> = [];

    for (const collection of Object.keys(COLLECTION_AUTH) as PrivateCollectionName[]) {
      const entry = this.privateStore.get(`${collection}:${remittanceId}`);
      if (!entry) continue;
      if (entry.authorizedOrgs.includes(viewerOrg)) {
        visibleCollections.push(structuredClone(entry));
      } else {
        redactedCollections.push({
          collection,
          reason: `${viewerOrg} is not an authorized member of ${collection} (KeyDB transient store ACL)`,
          dataHash: entry.dataHash,
        });
      }
    }

    return { viewerOrg, visibleCollections, redactedCollections };
  }

  public verifyChainIntegrity(): IntegrityReport {
    if (this.blocks.length === 0) {
      return {
        valid: false,
        checkedBlocks: 0,
        brokenAtBlock: 0,
        reason: 'Missing genesis block',
        latestBlockHash: '',
      };
    }

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (i === 0 && b.previousHash !== '0'.repeat(64)) {
        return {
          valid: false,
          checkedBlocks: i + 1,
          brokenAtBlock: 0,
          reason: 'Genesis block previousHash invalid',
          latestBlockHash: this.blocks[this.blocks.length - 1].blockHash,
        };
      }
      if (i > 0 && b.previousHash !== this.blocks[i - 1].blockHash) {
        return {
          valid: false,
          checkedBlocks: i + 1,
          brokenAtBlock: i,
          reason: `Block #${i} previousHash mismatch (expected ${this.blocks[i - 1].blockHash.slice(0, 12)}..., found ${b.previousHash.slice(0, 12)}...)`,
          latestBlockHash: this.blocks[this.blocks.length - 1].blockHash,
        };
      }
      const recomputed = sha256Hex(
        canonicalJson({
          blockNumber: b.blockNumber,
          timestamp: b.timestamp,
          txId: b.txId,
          callerOrg: b.callerOrg,
          method: b.method,
          remittanceId: b.remittanceId,
          previousHash: b.previousHash,
          stateHash: b.stateHash,
          events: b.events,
        }),
      );
      if (recomputed !== b.blockHash) {
        return {
          valid: false,
          checkedBlocks: i + 1,
          brokenAtBlock: i,
          reason: `Block #${i} content hash tampered (computed ${recomputed.slice(0, 12)}... != stored ${b.blockHash.slice(0, 12)}...)`,
          latestBlockHash: this.blocks[this.blocks.length - 1].blockHash,
        };
      }
    }

    return {
      valid: true,
      checkedBlocks: this.blocks.length,
      latestBlockHash: this.blocks[this.blocks.length - 1].blockHash,
    };
  }

  public scanPublicLedgerForPII(): PiiScanResult {
    const findings: PiiScanFinding[] = [];
    const emiratesIdRegex = /\b784-\d{4}-\d{7}-\d\b/;
    const upiRegex = /[a-zA-Z0-9._-]+@(okaxis|okicici|okhdfcbank|ybl|paytm|upi)\b/i;
    const ifscRegex = /\b[A-Z]{4}0[A-Z0-9]{6}\b/;
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

    // Collect actual PII values from org-scoped private collections so we prove NONE leaked into public ledger
    const piiFieldsToCheck = new Set([
      'senderName',
      'emiratesId',
      'senderAccountNo',
      'kycDocRef',
      'beneficiaryName',
      'accountNumber',
      'ifscCode',
      'upiId',
      'bankName',
    ]);
    const privateSecrets: string[] = [];
    for (const p of this.privateStore.values()) {
      if (p.collection === 'CorridorPrivateCollection') continue;
      for (const [k, v] of Object.entries(p.payload)) {
        if (piiFieldsToCheck.has(k) && typeof v === 'string' && v.trim().length >= 4) {
          privateSecrets.push(v.trim());
        }
      }
    }

    const inspectText = (location: string, rawObj: unknown) => {
      const json = JSON.stringify(rawObj);
      for (const field of SENSITIVE_FIELD_NAMES) {
        if (json.includes(`"${field}"`)) {
          findings.push({ location, pattern: `sensitive_key:${field}`, sample: field });
        }
      }
      for (const [name, rx] of [
        ['emirates_id', emiratesIdRegex],
        ['upi_handle', upiRegex],
        ['ifsc_code', ifscRegex],
        ['email_address', emailRegex],
      ] as const) {
        const m = json.match(rx);
        if (m) {
          findings.push({ location, pattern: name, sample: m[0] });
        }
      }
      for (const secret of privateSecrets) {
        if (json.includes(secret)) {
          findings.push({ location, pattern: 'private_store_leak', sample: secret });
        }
      }
    };

    for (const rec of this.remittances.values()) {
      inspectText(`remittance:${rec.remittanceId}`, rec);
    }
    for (const passport of this.passports.values()) {
      inspectText(`passport:${passport.passportId}`, passport);
    }
    for (const block of this.blocks) {
      inspectText(`block:${block.blockNumber}`, block);
    }

    return {
      clean: findings.length === 0,
      scannedRecords: this.remittances.size + this.passports.size,
      scannedBlocks: this.blocks.length,
      findings,
      checkedPatterns: [
        'sensitive_field_names',
        'emirates_id (784-XXXX-XXXXXXX-X)',
        'upi_handles (@ok*/@ybl/@upi)',
        'indian_ifsc_codes',
        'email_addresses',
        'cross_check_against_private_store_values',
      ],
      timestamp: this.now(),
    };
  }

  // ==================== DEMO TAMPER UTILITY ====================

  /**
   * Intentionally mutates a committed block in-memory WITHOUT updating its blockHash.
   * Used exclusively by the Demo Controls "Tamper test" button to prove block hash-chain verification catches edits.
   */
  public tamperBlockForDemo(blockNumber: number, tamperedMethodLabel = 'TAMPERED_SETTLEMENT_PAYLOAD'): LedgerBlock {
    const target = this.blocks[blockNumber];
    if (!target) {
      throw new ChaincodeError('ERR_NOT_FOUND', `Block #${blockNumber} does not exist`);
    }
    if (!this.demoTamperBackups.has(blockNumber)) {
      this.demoTamperBackups.set(blockNumber, structuredClone(target));
    }
    target.method = tamperedMethodLabel;
    return structuredClone(target);
  }

  /** Restores only blocks changed through the demo tamper utility. */
  public restoreTamperedBlocksForDemo(): number {
    let restored = 0;
    for (const [blockNumber, original] of this.demoTamperBackups) {
      this.blocks[blockNumber] = structuredClone(original);
      restored += 1;
    }
    this.demoTamperBackups.clear();
    return restored;
  }

  public exportSnapshot(): LedgerSnapshot {
    return {
      remittances: Array.from(this.remittances.values()).map((r) => structuredClone(r)),
      passports: Array.from(this.passports.values()).map((p) => structuredClone(p)),
      blocks: structuredClone(this.blocks),
      privateData: Array.from(this.privateStore.values()).map((p) => structuredClone(p)),
      clockOffsetMs: this.clockOffsetMs,
    };
  }
}

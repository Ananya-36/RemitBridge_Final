export type OrgMSP =
  | 'SenderBankMSP'
  | 'IndiaBankMSP'
  | 'FxProviderMSP'
  | 'RegulatorObserverMSP';

export type RemittanceState =
  | 'INITIATED'
  | 'COMPLIANCE_CLEARED'
  | 'BENEFICIARY_VALIDATED'
  | 'FX_LOCKED'
  | 'FUNDS_IN_TRANSIT'
  | 'SETTLED'
  | 'CREDITED'
  | 'REJECTED'
  | 'REFUNDED';

export type ChaincodeErrorCode =
  | 'ERR_UNAUTHENTICATED'
  | 'ERR_WRONG_ORG'
  | 'ERR_INVALID_TRANSITION'
  | 'ERR_COMPLIANCE_MISSING'
  | 'ERR_BENEFICIARY_NOT_VALIDATED'
  | 'ERR_FX_LOCK_MISSING'
  | 'ERR_FX_LOCK_EXPIRED'
  | 'ERR_FX_QUOTE_EXPIRED'
  | 'ERR_FX_QUOTE_MISMATCH'
  | 'ERR_CUSTOMER_REQUEST_REQUIRED'
  | 'ERR_PASSPORT_ISSUER_UNAUTHORIZED'
  | 'ERR_PASSPORT_EXPIRED'
  | 'ERR_PASSPORT_INVALID_SIG'
  | 'ERR_PASSPORT_NOT_FOUND'
  | 'ERR_PASSPORT_SUBJECT_MISMATCH'
  | 'ERR_ALREADY_EXISTS'
  | 'ERR_NOT_FOUND'
  | 'ERR_ALREADY_CREDITED'
  | 'ERR_INVALID_AMOUNT'
  | 'ERR_INVALID_TTL'
  | 'ERR_INVALID_INPUT'
  | 'ERR_PRIVATE_DATA_MISSING';

export class ChaincodeError extends Error {
  public readonly code: ChaincodeErrorCode;
  public readonly details?: Record<string, unknown>;

  constructor(code: ChaincodeErrorCode, message: string, details?: Record<string, unknown>) {
    super(`${code}: ${message}`);
    this.name = 'ChaincodeError';
    this.code = code;
    this.details = details;
  }
}

export type RiskTier = 'LOW' | 'MEDIUM' | 'HIGH';
export type ComplianceResult = 'PASS' | 'FAIL';

export interface CompliancePassport {
  passportId: string;
  senderSubjectHash: string;
  issuerOrg: OrgMSP;
  result: ComplianceResult;
  riskTier: RiskTier;
  issuedAt: number; // epoch ms
  expiresAt: number; // epoch ms
  payloadHash: string; // sha256 of private KYC/AML payload
  signature: string; // base64 ed25519 signature
  reuseCount: number;
}

export interface TimelineEntry {
  step: number;
  action: string;
  fromState: RemittanceState | 'NONE';
  toState: RemittanceState;
  actorOrg: OrgMSP;
  txId: string;
  blockNumber: number;
  timestamp: number;
  note?: string;
}

export interface LedgerEvent {
  eventId: string;
  eventName: string;
  remittanceId: string;
  actorOrg: OrgMSP;
  txId: string;
  blockNumber: number;
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface RemittanceRecord {
  remittanceId: string;
  corridor: 'AED_INR';
  senderOrg: OrgMSP;
  beneficiaryOrg: OrgMSP;
  senderSubjectHash: string;
  beneficiaryHash: string;
  privateDataHash: string;
  amountFils: number; // integer AED minor units (1 AED = 100 fils)
  feeFils: number; // integer fee in AED fils
  netAedFils: number; // integer amountFils - feeFils
  fxRateScaled: number; // integer rate * 10000 (e.g. 228500 = 22.8500 INR/AED)
  payoutPaise: number; // deterministic integer INR paise (1 INR = 100 paise)
  state: RemittanceState;
  compliancePassportId?: string;
  complianceMode?: 'FRESH_ATTESTATION' | 'PASSPORT_REUSED';
  riskTier?: RiskTier;
  checksSaved: number;
  secondsSaved: number;
  beneficiaryValidationRef?: string;
  fxQuoteId?: string;
  fxLockExpiresAt?: number;
  offeredFxQuoteId?: string;
  offeredFxQuoteExpiresAt?: number;
  transitRef?: string;
  settlementRef?: string;
  creditRef?: string;
  rejectionReason?: string;
  disputed: boolean;
  disputeReason?: string;
  disputeRaisedBy?: OrgMSP;
  refundRef?: string;
  createdAt: number;
  updatedAt: number;
  creditedAt?: number;
  history: TimelineEntry[];
}

export type PrivateCollectionName =
  | 'SenderBankPrivateCollection'
  | 'IndiaBankPrivateCollection'
  | 'CorridorPrivateCollection';

export interface SenderPrivatePayload {
  senderName: string;
  emiratesId: string;
  senderAccountNo: string;
  kycDocRef: string;
  amlScore: number;
  sourceOfFunds: string;
}

export interface BeneficiaryPrivatePayload {
  beneficiaryName: string;
  accountNumber: string;
  ifscCode: string;
  upiId?: string;
  bankName: string;
}

export interface PrivateDataEntry {
  collection: PrivateCollectionName;
  remittanceId: string;
  dataHash: string;
  storedAt: number;
  authorizedOrgs: OrgMSP[];
  payload: Record<string, unknown>;
}

export interface LedgerBlock {
  blockNumber: number;
  timestamp: number;
  txId: string;
  callerOrg: OrgMSP;
  method: string;
  remittanceId?: string;
  previousHash: string;
  stateHash: string;
  events: LedgerEvent[];
  blockHash: string;
}

export interface IntegrityReport {
  valid: boolean;
  checkedBlocks: number;
  brokenAtBlock?: number;
  reason?: string;
  latestBlockHash: string;
}

export interface PiiScanFinding {
  location: string;
  pattern: string;
  sample: string;
}

export interface PiiScanResult {
  clean: boolean;
  scannedRecords: number;
  scannedBlocks: number;
  findings: PiiScanFinding[];
  checkedPatterns: string[];
  timestamp: number;
}

export interface OrgIdentity {
  mspId: OrgMSP;
  displayName: string;
  role: string;
  publicKeyBase64: string;
  privateKeyBase64?: string;
}

export interface InvokeResult<T = unknown> {
  txId: string;
  blockNumber: number;
  blockHash: string;
  timestamp: number;
  events: LedgerEvent[];
  result: T;
}

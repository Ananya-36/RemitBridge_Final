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

export interface RemittanceRecord {
  remittanceId: string;
  corridor: 'AED_INR';
  senderOrg: OrgMSP;
  beneficiaryOrg: OrgMSP;
  senderSubjectHash: string;
  beneficiaryHash: string;
  privateDataHash: string;
  amountFils: number;
  feeFils: number;
  netAedFils: number;
  fxRateScaled: number;
  payoutPaise: number;
  state: RemittanceState;
  compliancePassportId?: string;
  complianceMode?: 'FRESH_ATTESTATION' | 'PASSPORT_REUSED';
  riskTier?: 'LOW' | 'MEDIUM' | 'HIGH';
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

export interface CompliancePassport {
  passportId: string;
  senderSubjectHash: string;
  issuerOrg: OrgMSP;
  result: 'PASS' | 'FAIL';
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  issuedAt: number;
  expiresAt: number;
  payloadHash: string;
  signature: string;
  reuseCount: number;
  isExpired?: boolean;
}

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

export interface IntegrityReport {
  valid: boolean;
  checkedBlocks: number;
  brokenAtBlock?: number;
  reason?: string;
  latestBlockHash: string;
}

export interface HealthStatus {
  status: string;
  ledgerMode: 'simulated' | 'drunix';
  drunixConnected: boolean;
  bannerText: string;
  blockHeight: number;
  integrity: IntegrityReport;
  clockOffsetMs: number;
}

export interface MetricsSummary {
  totalRemittances: number;
  creditedCount: number;
  avgTimeToCreditMs: number;
  checksAvoided: number;
  secondsSaved: number;
  onChainEvents: number;
}

export interface DemoProfile {
  id: string;
  label: string;
  senderSubjectHash: string;
  beneficiaryHash: string;
  senderPrivate: {
    senderName: string;
    emiratesId: string;
    senderAccountNo: string;
    kycDocRef: string;
    amlScore: number;
    sourceOfFunds: string;
  };
  beneficiaryPrivate: {
    beneficiaryName: string;
    accountNumber: string;
    ifscCode: string;
    upiId?: string;
    bankName: string;
  };
  activePassport: CompliancePassport | null;
}

export interface PiiScanResult {
  clean: boolean;
  scannedRecords: number;
  scannedBlocks: number;
  findings: Array<{ location: string; pattern: string; sample: string }>;
  checkedPatterns: string[];
  timestamp: number;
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

export interface InspectorResponse {
  viewerOrg: OrgMSP;
  publicRecord: RemittanceRecord;
  privateView: {
    viewerOrg: OrgMSP;
    visibleCollections: Array<{
      collection: string;
      remittanceId: string;
      dataHash: string;
      storedAt: number;
      authorizedOrgs: OrgMSP[];
      payload: Record<string, unknown>;
    }>;
    redactedCollections: Array<{
      collection: string;
      reason: string;
      dataHash?: string;
    }>;
  };
  integrity: IntegrityReport;
  blocks: LedgerBlock[];
}

export function formatAedFromFils(fils: number): string {
  return `AED ${(fils / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatInrFromPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatTimeShort(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = targetMs - nowMs;
  if (diff <= 0) return 'EXPIRED';
  const totalSec = Math.floor(diff / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

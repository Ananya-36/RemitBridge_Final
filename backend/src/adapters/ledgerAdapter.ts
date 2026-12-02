import {
  DrunixSimulatedEngine,
  type CompliancePassport,
  type CreateRemittanceInput,
  type CreateRemittanceTransient,
  type CreditInput,
  type DisputeInput,
  type IntegrityReport,
  type InvokeResult,
  type LedgerBlock,
  type LedgerEvent,
  type LockFXRateInput,
  type OrgIdentity,
  type OrgMSP,
  type PiiScanResult,
  type RefundInput,
  type RejectInput,
  type RemittanceRecord,
  type SettleInput,
  type SubmitComplianceInput,
  type TimelineEntry,
  type TransitInput,
  type ValidateBeneficiaryInput,
} from '@remitbridge/engine';

export type LedgerMode = 'simulated' | 'drunix';

export interface LedgerStatus {
  ledgerMode: LedgerMode;
  drunixConnected: boolean;
  bannerText: string;
  blockHeight: number;
  integrity: IntegrityReport;
  clockOffsetMs: number;
}

export interface LedgerAdapter {
  readonly mode: LedgerMode;
  getStatus(): Promise<LedgerStatus>;
  getOrgIdentities(): Promise<Record<OrgMSP, OrgIdentity>>;
  getOrgPrivateKey(org: OrgMSP): string;
  now(): number;
  advanceClockMs(deltaMs: number): number;
  onEvent(listener: (event: LedgerEvent) => void): () => void;

  createRemittance(
    org: OrgMSP,
    input: CreateRemittanceInput,
    transient?: CreateRemittanceTransient,
  ): Promise<InvokeResult<RemittanceRecord>>;
  submitComplianceAttestation(
    org: OrgMSP,
    input: SubmitComplianceInput,
  ): Promise<InvokeResult<RemittanceRecord>>;
  validateBeneficiary(
    org: OrgMSP,
    input: ValidateBeneficiaryInput,
  ): Promise<InvokeResult<RemittanceRecord>>;
  lockFXRate(org: OrgMSP, input: LockFXRateInput): Promise<InvokeResult<RemittanceRecord>>;
  markFundsInTransit(org: OrgMSP, input: TransitInput): Promise<InvokeResult<RemittanceRecord>>;
  settleRemittance(org: OrgMSP, input: SettleInput): Promise<InvokeResult<RemittanceRecord>>;
  creditBeneficiary(org: OrgMSP, input: CreditInput): Promise<InvokeResult<RemittanceRecord>>;
  rejectRemittance(org: OrgMSP, input: RejectInput): Promise<InvokeResult<RemittanceRecord>>;
  raiseDispute(org: OrgMSP, input: DisputeInput): Promise<InvokeResult<RemittanceRecord>>;
  refundRemittance(org: OrgMSP, input: RefundInput): Promise<InvokeResult<RemittanceRecord>>;

  queryRemittance(remittanceId: string): Promise<RemittanceRecord>;
  getRemittanceHistory(remittanceId: string): Promise<TimelineEntry[]>;
  listRemittances(): Promise<RemittanceRecord[]>;
  listPassports(): Promise<CompliancePassport[]>;
  getLatestPassportForSubject(senderSubjectHash: string): Promise<CompliancePassport | undefined>;
  getPrivateDataForOrg(
    remittanceId: string,
    viewerOrg: OrgMSP,
  ): Promise<ReturnType<DrunixSimulatedEngine['getPrivateDataForOrg']>>;
  getBlocks(): Promise<LedgerBlock[]>;
  getAllEvents(): Promise<LedgerEvent[]>;
  scanPublicLedgerForPII(): Promise<PiiScanResult>;
  verifyChainIntegrity(): Promise<IntegrityReport>;
  tamperBlockForDemo(blockNumber: number): Promise<LedgerBlock>;
  restoreTamperedBlocksForDemo(): Promise<number>;
  reset(): Promise<void>;
}

export class SimulatedLedger implements LedgerAdapter {
  public readonly mode: LedgerMode = 'simulated';
  private engine: DrunixSimulatedEngine;
  private listeners = new Set<(event: LedgerEvent) => void>();
  private unsubEngine: () => void;

  constructor() {
    this.engine = new DrunixSimulatedEngine();
    this.unsubEngine = this.engine.onEvent((evt) => {
      for (const l of this.listeners) l(evt);
    });
  }

  public async reset(): Promise<void> {
    this.unsubEngine();
    this.engine = new DrunixSimulatedEngine();
    this.unsubEngine = this.engine.onEvent((evt) => {
      for (const l of this.listeners) l(evt);
    });
  }

  public now(): number {
    return this.engine.now();
  }

  public advanceClockMs(deltaMs: number): number {
    return this.engine.advanceClockMs(deltaMs);
  }

  public onEvent(listener: (event: LedgerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public async getStatus(): Promise<LedgerStatus> {
    const blocks = this.engine.getBlocks();
    return {
      ledgerMode: 'simulated',
      drunixConnected: false,
      bannerText: 'SIMULATION MODE - ledger engine mimics Drunix semantics; not a live Drunix network',
      blockHeight: blocks.length,
      integrity: this.engine.verifyChainIntegrity(),
      clockOffsetMs: this.engine.getClockOffsetMs(),
    };
  }

  public async getOrgIdentities(): Promise<Record<OrgMSP, OrgIdentity>> {
    return this.engine.getOrgIdentities(false);
  }

  public getOrgPrivateKey(org: OrgMSP): string {
    return this.engine.getOrgPrivateKey(org);
  }

  public async createRemittance(
    org: OrgMSP,
    input: CreateRemittanceInput,
    transient?: CreateRemittanceTransient,
  ) {
    return this.engine.createRemittance(org, input, transient);
  }

  public async submitComplianceAttestation(org: OrgMSP, input: SubmitComplianceInput) {
    return this.engine.submitComplianceAttestation(org, input);
  }

  public async validateBeneficiary(org: OrgMSP, input: ValidateBeneficiaryInput) {
    return this.engine.validateBeneficiary(org, input);
  }

  public async lockFXRate(org: OrgMSP, input: LockFXRateInput) {
    return this.engine.lockFXRate(org, input);
  }

  public async markFundsInTransit(org: OrgMSP, input: TransitInput) {
    return this.engine.markFundsInTransit(org, input);
  }

  public async settleRemittance(org: OrgMSP, input: SettleInput) {
    return this.engine.settleRemittance(org, input);
  }

  public async creditBeneficiary(org: OrgMSP, input: CreditInput) {
    return this.engine.creditBeneficiary(org, input);
  }

  public async rejectRemittance(org: OrgMSP, input: RejectInput) {
    return this.engine.rejectRemittance(org, input);
  }

  public async raiseDispute(org: OrgMSP, input: DisputeInput) {
    return this.engine.raiseDispute(org, input);
  }

  public async refundRemittance(org: OrgMSP, input: RefundInput) {
    return this.engine.refundRemittance(org, input);
  }

  public async queryRemittance(remittanceId: string) {
    return this.engine.queryRemittance(remittanceId);
  }

  public async getRemittanceHistory(remittanceId: string) {
    return this.engine.getRemittanceHistory(remittanceId);
  }

  public async listRemittances() {
    return this.engine.listRemittances();
  }

  public async listPassports() {
    return this.engine.listPassports();
  }

  public async getLatestPassportForSubject(senderSubjectHash: string) {
    return this.engine.getLatestPassportForSubject(senderSubjectHash);
  }

  public async getPrivateDataForOrg(remittanceId: string, viewerOrg: OrgMSP) {
    return this.engine.getPrivateDataForOrg(remittanceId, viewerOrg);
  }

  public async getBlocks() {
    return this.engine.getBlocks();
  }

  public async getAllEvents() {
    return this.engine.getAllEvents();
  }

  public async scanPublicLedgerForPII() {
    return this.engine.scanPublicLedgerForPII();
  }

  public async verifyChainIntegrity() {
    return this.engine.verifyChainIntegrity();
  }

  public async tamperBlockForDemo(blockNumber: number) {
    return this.engine.tamperBlockForDemo(blockNumber);
  }

  public async restoreTamperedBlocksForDemo() {
    return this.engine.restoreTamperedBlocksForDemo();
  }
}

export interface DrunixGatewayConfig {
  peerEndpoint: string;
  channelName: string;
  chaincodeName: string;
  mspId: string;
  certPath: string;
  keyPath: string;
  tlsCertPath: string;
}

/**
 * DrunixGatewayLedger wires the official @hyperledger/fabric-gateway client structure
 * for connecting to a live NPCI Drunix Lite/Committing Peer network.
 *
 * Currently UNCONNECTED until a live Drunix test network and MSP crypto material are supplied
 * (see docs/drunix-deployment.md and scripts/deploy-drunix.sh).
 */
export class DrunixGatewayLedger implements LedgerAdapter {
  public readonly mode: LedgerMode = 'drunix';
  private readonly config: DrunixGatewayConfig;

  constructor(config?: Partial<DrunixGatewayConfig>) {
    this.config = {
      peerEndpoint: config?.peerEndpoint ?? process.env.DRUNIX_PEER_ENDPOINT ?? 'localhost:7051',
      channelName: config?.channelName ?? process.env.DRUNIX_CHANNEL ?? 'remitbridge-channel',
      chaincodeName: config?.chaincodeName ?? process.env.DRUNIX_CHAINCODE ?? 'remitbridge',
      mspId: config?.mspId ?? process.env.DRUNIX_MSP_ID ?? 'SenderBankMSP',
      certPath: config?.certPath ?? process.env.DRUNIX_CERT_PATH ?? '',
      keyPath: config?.keyPath ?? process.env.DRUNIX_KEY_PATH ?? '',
      tlsCertPath: config?.tlsCertPath ?? process.env.DRUNIX_TLS_CERT_PATH ?? '',
    };
  }

  private notConnectedError(): Error {
    return new Error(
      `ERR_DRUNIX_NOT_CONNECTED: LEDGER_MODE=drunix is configured for ${this.config.peerEndpoint} ` +
        `(channel=${this.config.channelName}, chaincode=${this.config.chaincodeName}), ` +
        `but no live Drunix Gateway TLS/MSP connection is active. See docs/drunix-deployment.md.`,
    );
  }

  // TODO(drunix): When live Drunix network is running, open @grpc/grpc-js client with TLS root cert,
  // call connect({ client, identity, signer }) from @hyperledger/fabric-gateway, and submit/evaluate
  // transactions against network.getContract(this.config.chaincodeName).
  public async getStatus(): Promise<LedgerStatus> {
    return {
      ledgerMode: 'drunix',
      drunixConnected: false,
      bannerText: `DRUNIX GATEWAY MODE (UNCONNECTED) - target ${this.config.peerEndpoint} not reachable`,
      blockHeight: 0,
      integrity: { valid: false, checkedBlocks: 0, reason: 'Not connected to Drunix peer', latestBlockHash: '' },
      clockOffsetMs: 0,
    };
  }

  public now(): number {
    return Date.now();
  }
  public advanceClockMs(): number {
    throw this.notConnectedError();
  }
  public onEvent(): () => void {
    return () => {};
  }
  public getOrgPrivateKey(): string {
    throw this.notConnectedError();
  }
  public async getOrgIdentities(): Promise<Record<OrgMSP, OrgIdentity>> {
    throw this.notConnectedError();
  }
  public async createRemittance(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async submitComplianceAttestation(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async validateBeneficiary(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async lockFXRate(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async markFundsInTransit(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async settleRemittance(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async creditBeneficiary(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async rejectRemittance(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async raiseDispute(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async refundRemittance(): Promise<InvokeResult<RemittanceRecord>> {
    throw this.notConnectedError();
  }
  public async queryRemittance(): Promise<RemittanceRecord> {
    throw this.notConnectedError();
  }
  public async getRemittanceHistory(): Promise<TimelineEntry[]> {
    throw this.notConnectedError();
  }
  public async listRemittances(): Promise<RemittanceRecord[]> {
    throw this.notConnectedError();
  }
  public async listPassports(): Promise<CompliancePassport[]> {
    throw this.notConnectedError();
  }
  public async getLatestPassportForSubject(): Promise<CompliancePassport | undefined> {
    throw this.notConnectedError();
  }
  public async getPrivateDataForOrg(): Promise<ReturnType<DrunixSimulatedEngine['getPrivateDataForOrg']>> {
    throw this.notConnectedError();
  }
  public async getBlocks(): Promise<LedgerBlock[]> {
    throw this.notConnectedError();
  }
  public async getAllEvents(): Promise<LedgerEvent[]> {
    throw this.notConnectedError();
  }
  public async scanPublicLedgerForPII(): Promise<PiiScanResult> {
    throw this.notConnectedError();
  }
  public async verifyChainIntegrity(): Promise<IntegrityReport> {
    throw this.notConnectedError();
  }
  public async tamperBlockForDemo(): Promise<LedgerBlock> {
    throw this.notConnectedError();
  }
  public async restoreTamperedBlocksForDemo(): Promise<number> {
    throw this.notConnectedError();
  }
  public async reset(): Promise<void> {
    throw this.notConnectedError();
  }
}

export function createLedgerAdapter(): LedgerAdapter {
  const mode = (process.env.LEDGER_MODE ?? 'simulated').toLowerCase();
  if (mode === 'drunix') {
    return new DrunixGatewayLedger();
  }
  return new SimulatedLedger();
}

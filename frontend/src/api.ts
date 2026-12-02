import type {
  DemoProfile,
  FxQuote,
  HealthStatus,
  InspectorResponse,
  LedgerBlock,
  LedgerEvent,
  MetricsSummary,
  OrgMSP,
  PiiScanResult,
  RemittanceRecord,
  CompliancePassport,
} from './types';

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let sessionToken = sessionStorage.getItem('remitbridge-demo-token');
export const getSessionToken = () => sessionToken;

export function setSessionToken(token: string | null) {
  sessionToken = token;
  if (token) sessionStorage.setItem('remitbridge-demo-token', token);
  else sessionStorage.removeItem('remitbridge-demo-token');
}

async function request<T>(path: string, opts?: RequestInit & { org?: OrgMSP }): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
  };
  const res = await fetch(path, {
    ...opts,
    headers: { ...headers, ...(opts?.headers as Record<string, string> | undefined) },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new ApiClientError(
      data?.code ?? 'ERR_HTTP',
      data?.message ?? `Request failed (${res.status})`,
      res.status,
    );
  }
  return data as T;
}

export const api = {
  login: (username: string, password: string) =>
    request<{ token: string; org?: OrgMSP; role?: 'customer'; displayName: string }>('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  getSession: () => request<{ role: 'org' | 'customer'; org?: OrgMSP; displayName: string }>('/api/auth/me'),
  getHealth: () => request<HealthStatus>('/api/health'),
  getProfiles: () => request<{ profiles: DemoProfile[] }>('/api/profiles'),
  getRemittances: () =>
    request<{ remittances: RemittanceRecord[]; metrics: MetricsSummary }>('/api/remittances'),
  getRemittance: (id: string) =>
    request<{ remittance: RemittanceRecord; passport: CompliancePassport | null }>(
      `/api/remittances/${encodeURIComponent(id)}`,
    ),
  getInspector: (id: string, viewerOrg: OrgMSP) =>
    request<InspectorResponse>(
      `/api/remittances/${encodeURIComponent(id)}/inspector?org=${encodeURIComponent(viewerOrg)}`,
    ),
  getAudit: () =>
    request<{
      blocks: LedgerBlock[];
      events: LedgerEvent[];
      integrity: HealthStatus['integrity'];
      piiScan: PiiScanResult;
    }>('/api/audit'),
  getQuote: (amountAed: number) =>
    request<FxQuote>('/api/quote', {
      method: 'POST',
      body: JSON.stringify({ amountAed }),
    }),
  getCustomerProfile: () => request<{ customerName: string; beneficiaryName: string; beneficiaryBank: string }>('/api/customer/profile'),
  getCustomerRequests: () => request<{ requests: Array<{ requestId: string; clientRequestId: string; profileId: string; customerName: string; amountFils: number; quote: FxQuote; status: string; transferState?: string; createdAt: number; remittanceId?: string; rejectionReason?: string }> }>('/api/customer/requests'),
  createCustomerRequest: (body: { amountAed: number; quoteId: string; clientRequestId: string }) => request<{ request: { requestId: string; status: string } }>('/api/customer/requests', { method: 'POST', body: JSON.stringify(body) }),
  decideCustomerRequest: (id: string, decision: 'accept' | 'reject') => request(`/api/customer/requests/${encodeURIComponent(id)}/${decision}`, { method: 'POST', body: JSON.stringify({ reason: 'Sender Bank review declined this request.' }) }),
  attest: (id: string, org: OrgMSP, body?: { forceFresh?: boolean; forceFail?: boolean }) =>
    request<{ result: RemittanceRecord; adapterMeta: Record<string, unknown> }>(
      `/api/remittances/${encodeURIComponent(id)}/attest`,
      { method: 'POST', org, body: JSON.stringify(body ?? {}) },
    ),
  validateBeneficiary: (id: string, org: OrgMSP, body?: { forceFail?: boolean }) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/validate`,
      { method: 'POST', org, body: JSON.stringify(body ?? {}) },
    ),
  lockFx: (id: string, org: OrgMSP) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/lock`,
      { method: 'POST', org, body: JSON.stringify({}) },
    ),
  markInTransit: (id: string, org: OrgMSP) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/transit`,
      { method: 'POST', org, body: JSON.stringify({}) },
    ),
  settle: (id: string, org: OrgMSP) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/settle`,
      { method: 'POST', org, body: JSON.stringify({}) },
    ),
  credit: (id: string, org: OrgMSP) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/credit`,
      { method: 'POST', org, body: JSON.stringify({}) },
    ),
  dispute: (id: string, org: OrgMSP, reason: string) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/dispute`,
      { method: 'POST', org, body: JSON.stringify({ reason }) },
    ),
  reject: (id: string, org: OrgMSP, reason: string) =>
    request<{ result: RemittanceRecord }>(`/api/remittances/${encodeURIComponent(id)}/reject`, {
      method: 'POST', org, body: JSON.stringify({ reason }),
    }),
  refund: (id: string, org: OrgMSP) =>
    request<{ result: RemittanceRecord }>(
      `/api/remittances/${encodeURIComponent(id)}/refund`,
      { method: 'POST', org, body: JSON.stringify({}) },
    ),

  // Demo controls
  demoIllegalSettlement: (remittanceId?: string) =>
    request('/api/demo/illegal-settlement', {
      method: 'POST',
      body: JSON.stringify(remittanceId ? { remittanceId } : {}),
    }),
  demoExpirePassport: () =>
    request<{ ok: boolean; nowMs: number; expiredPassports: string[] }>(
      '/api/demo/expire-passport',
      { method: 'POST' },
    ),
  demoHappyPath: () =>
    request<{ remittance: RemittanceRecord }>('/api/demo/happy-path', { method: 'POST' }),
  demoReusePassport: () =>
    request<{ remittance: RemittanceRecord; reusedPassportId: string }>(
      '/api/demo/reuse-passport',
      { method: 'POST' },
    ),
  demoFailAndRefund: () =>
    request<{ remittance: RemittanceRecord }>('/api/demo/fail-and-refund', { method: 'POST' }),
  demoTamper: () =>
    request<{ integrity: HealthStatus['integrity'] }>('/api/demo/tamper', { method: 'POST' }),
  demoRestoreIntegrity: () =>
    request<{ restoredBlocks: number; integrity: HealthStatus['integrity'] }>(
      '/api/demo/restore-integrity', { method: 'POST' },
    ),
  demoReset: () =>
    request<{ ok: boolean; seededRemittances: string[] }>('/api/demo/reset', { method: 'POST' }),
};

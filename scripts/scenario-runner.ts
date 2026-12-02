import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { createRemitBridgeApp } from '../backend/src/app.js';

type ApiInvoker = (
  path: string,
  method?: string,
  body?: unknown,
  org?: string,
) => Promise<{ status: number; json: any }>;

function createInProcessInvoker(): ApiInvoker {
  const ctx = createRemitBridgeApp();
  const rawCall = async (path: string, method = 'GET', body?: unknown, token?: string, spoofOrg?: string) => {
    await ctx.ready;
    return new Promise((resolve, reject) => {
      const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
      const stream = new PassThrough();
      const req = new IncomingMessage(stream as any);
      req.method = method;
      req.url = path;
      req.headers = {
        host: 'localhost',
        ...(payload
          ? {
              'content-type': 'application/json',
              'content-length': String(payload.length),
            }
          : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(spoofOrg ? { 'x-org-msp': spoofOrg } : {}),
      };

      const res = new ServerResponse(req);
      const chunks: Buffer[] = [];
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);

      res.write = ((chunk: any, encoding?: any, cb?: any) => {
        if (chunk) {
          chunks.push(
            Buffer.isBuffer(chunk)
              ? chunk
              : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'),
          );
        }
        return origWrite(chunk, encoding, cb);
      }) as typeof res.write;

      res.end = ((chunk?: any, encoding?: any, cb?: any) => {
        if (chunk) {
          chunks.push(
            Buffer.isBuffer(chunk)
              ? chunk
              : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'),
          );
        }
        const out = origEnd(chunk, encoding, cb);
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
        } catch {
          reject(new Error(`Invalid JSON (${res.statusCode}): ${raw}`));
        }
        return out;
      }) as typeof res.end;

      (ctx.app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
      setImmediate(() => {
        if (payload) req.push(payload);
        req.push(null);
      });
    });
  };
  return async (path, method = 'GET', body, org = 'SenderBankMSP') => {
    const accounts: Record<string, { username: string; password: string }> = {
      Customer: { username: 'fatima.demo', password: 'FatimaCustomer2026!' },
      SenderBankMSP: { username: 'sender.demo', password: 'SenderUAE2026!' },
      IndiaBankMSP: { username: 'india.demo', password: 'IndiaBank2026!' },
      FxProviderMSP: { username: 'fx.demo', password: 'FxDesk2026!' },
      RegulatorObserverMSP: { username: 'regulator.demo', password: 'Regulator2026!' },
    };
    const account = accounts[org] ?? accounts.SenderBankMSP;
    const login = await rawCall('/api/auth/login', 'POST', account);
    return rawCall(path, method, body, login.json.token, org);
  };
}

async function resolveInvoker(): Promise<{ call: ApiInvoker; target: string }> {
  const liveUrl = process.env.REMITBRIDGE_API_URL;
  if (liveUrl) {
    const tokens = new Map<string, string>();
    const call: ApiInvoker = async (path, method = 'GET', body, org = 'SenderBankMSP') => {
      const accounts: Record<string, { username: string; password: string }> = {
        Customer: { username: 'fatima.demo', password: 'FatimaCustomer2026!' },
        SenderBankMSP: { username: 'sender.demo', password: 'SenderUAE2026!' },
        IndiaBankMSP: { username: 'india.demo', password: 'IndiaBank2026!' },
        FxProviderMSP: { username: 'fx.demo', password: 'FxDesk2026!' },
        RegulatorObserverMSP: { username: 'regulator.demo', password: 'Regulator2026!' },
      };
      if (!tokens.has(org)) {
        const login = await fetch(`${liveUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(accounts[org] ?? accounts.SenderBankMSP) });
        const session = await login.json() as { token: string };
        tokens.set(org, session.token);
      }
      const res = await fetch(`${liveUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokens.get(org)}`,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json() };
    };
    return { call, target: liveUrl };
  }
  return { call: createInProcessInvoker(), target: 'in-process Express + DrunixSimulatedEngine' };
}

async function main() {
  const { call, target } = await resolveInvoker();
  console.log(`\n=== RemitBridge End-to-End Scenario Runner (${target}) ===\n`);

  // 0. Reset to clean baseline
  const reset = await call('/api/demo/reset', 'POST');
  assert.equal(reset.status, 200);
  console.log('1. [RESET] Seeded clean ledger state:', reset.json.seededRemittances.join(', '));

  // 1. Happy Path (manual step-by-step across all 3 active orgs)
  const quote = await call('/api/quote', 'POST', { amountAed: 1500 }, 'Customer');
  assert.equal(quote.status, 200);
  const requested = await call('/api/customer/requests', 'POST', { amountAed: 1500, quoteId: quote.json.quoteId, clientRequestId: 'scenario-happy-path' }, 'Customer');
  assert.equal(requested.status, 201);
  const created = await call(`/api/customer/requests/${requested.json.request.requestId}/accept`, 'POST', {}, 'SenderBankMSP');
  assert.equal(created.status, 200);
  const remId = created.json.request.remittanceId as string;
  assert.equal(created.json.remittance.state, 'INITIATED');

  // Wrong-org negative check: RegulatorObserverMSP cannot submit compliance
  const regAttempt = await call(`/api/remittances/${remId}/attest`, 'POST', {}, 'RegulatorObserverMSP');
  assert.equal(regAttempt.status, 403);
  assert.equal(regAttempt.json.code, 'ERR_WRONG_ORG');
  console.log(`2. [WRONG ORG REJECTED] RegulatorObserverMSP blocked with ${regAttempt.json.code}`);

  // Illegal settlement negative check before compliance/beneficiary/FX
  const illegalSettle = await call(`/api/remittances/${remId}/settle`, 'POST', {}, 'IndiaBankMSP');
  assert.equal(illegalSettle.status, 400);
  assert.equal(illegalSettle.json.code, 'ERR_COMPLIANCE_MISSING');
  console.log(`3. [ILLEGAL SETTLEMENT REJECTED] Early settle blocked with ${illegalSettle.json.code}`);

  // Continue valid happy path
  const attested = await call(`/api/remittances/${remId}/attest`, 'POST', {}, 'SenderBankMSP');
  assert.equal(attested.json.result.state, 'COMPLIANCE_CLEARED');

  const validated = await call(`/api/remittances/${remId}/validate`, 'POST', {}, 'IndiaBankMSP');
  assert.equal(validated.json.result.state, 'BENEFICIARY_VALIDATED');

  const locked = await call(`/api/remittances/${remId}/lock`, 'POST', {}, 'FxProviderMSP');
  assert.equal(locked.json.result.state, 'FX_LOCKED');

  const transit = await call(`/api/remittances/${remId}/transit`, 'POST', {}, 'SenderBankMSP');
  assert.equal(transit.json.result.state, 'FUNDS_IN_TRANSIT');

  const settled = await call(`/api/remittances/${remId}/settle`, 'POST', {}, 'IndiaBankMSP');
  assert.equal(settled.json.result.state, 'SETTLED');

  const credited = await call(`/api/remittances/${remId}/credit`, 'POST', {}, 'IndiaBankMSP');
  assert.equal(credited.json.result.state, 'CREDITED');
  const customerHistory = await call('/api/customer/requests', 'GET', undefined, 'Customer');
  assert.equal(customerHistory.json.requests.find((r: any) => r.remittanceId === remId)?.transferState, 'CREDITED');
  console.log(`4. [HAPPY PATH] ${remId} completed all 7 enforced transitions -> CREDITED`);

  // 2. Passport Reuse on a second transfer for Tariq (seeded PP-TARIQ-001)
  const reuse = await call('/api/demo/reuse-passport', 'POST');
  assert.equal(reuse.status, 201);
  assert.equal(reuse.json.remittance.complianceMode, 'PASSPORT_REUSED');
  assert.equal(reuse.json.remittance.checksSaved, 4);
  console.log(
    `5. [PASSPORT REUSED] ${reuse.json.remittance.remittanceId} skipped re-screening via ${reuse.json.reusedPassportId} (4 checks, 14s saved)`,
  );

  // 3. Fail & Refund scenario
  const failRefund = await call('/api/demo/fail-and-refund', 'POST');
  assert.equal(failRefund.status, 201);
  assert.equal(failRefund.json.remittance.state, 'REFUNDED');
  console.log(`6. [FAIL & REFUND] ${failRefund.json.remittance.remittanceId} -> REJECTED -> REFUNDED`);

  // 4. Privacy & Org-scoped PDC isolation + PII scan
  const senderInspector = await call(`/api/remittances/${remId}/inspector`, 'GET', undefined, 'SenderBankMSP');
  const regInspector = await call(`/api/remittances/${remId}/inspector`, 'GET', undefined, 'RegulatorObserverMSP');
  assert.equal(senderInspector.json.privateView.visibleCollections.length, 2);
  assert.equal(regInspector.json.privateView.visibleCollections.length, 0);

  const audit = await call('/api/audit');
  assert.equal(audit.json.piiScan.clean, true);
  assert.equal(audit.json.integrity.valid, true);
  console.log(
    `7. [PRIVACY PROOF] PII scan clean across ${audit.json.piiScan.scannedRecords} records & ${audit.json.piiScan.scannedBlocks} blocks`,
  );

  // 5. Expiry + Tamper detection
  await call('/api/demo/expire-passport', 'POST');
  const expiredQuote = await call('/api/quote', 'POST', { amountAed: 500 }, 'Customer');
  const expiredRequest = await call('/api/customer/requests', 'POST', { amountAed: 500, quoteId: expiredQuote.json.quoteId, clientRequestId: 'scenario-expired-passport' }, 'Customer');
  const expiredReuse = await call(`/api/customer/requests/${expiredRequest.json.request.requestId}/accept`, 'POST', {}, 'SenderBankMSP');
  const expiredAttest = await call(
    `/api/remittances/${expiredReuse.json.request.remittanceId}/attest`,
    'POST',
    { reusePassport: true },
    'SenderBankMSP',
  );
  assert.equal(expiredAttest.status, 400);
  assert.equal(expiredAttest.json.code, 'ERR_PASSPORT_EXPIRED');
  console.log(`8. [PASSPORT EXPIRY] Expired passport rejected with ${expiredAttest.json.code}`);

  const tamper = await call('/api/demo/tamper', 'POST', { blockNumber: 2 });
  assert.equal(tamper.json.integrity.valid, false);
  console.log(`9. [TAMPER TEST] Hash-chain verifier caught mutation at Block #${tamper.json.integrity.brokenAtBlock}`);

  const restore = await call('/api/demo/restore-integrity', 'POST');
  assert.equal(restore.status, 200);
  assert.equal(restore.json.integrity.valid, true);
  console.log(`10. [RESTORE] ${restore.json.restoredBlocks} block restored; hash chain verifies again`);

  // Clean reset at end
  await call('/api/demo/reset', 'POST');
  console.log('\nALL SCENARIOS PASSED!\n');
}

main().catch((err) => {
  console.error('\nScenario runner failed:', err);
  process.exit(1);
});

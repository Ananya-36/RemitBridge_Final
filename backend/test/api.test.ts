import { IncomingMessage, ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { DrunixGatewayLedger } from '../src/adapters/ledgerAdapter.js';
import { createRemitBridgeApp } from '../src/app.js';

async function dispatchRaw(
  app: ReturnType<typeof createRemitBridgeApp>['app'],
  path: string,
  method = 'GET',
  body?: unknown,
  token?: string,
  spoofOrg?: string,
): Promise<{ status: number; json: any }> {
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
      const result = origEnd(chunk, encoding, cb);
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve({
          status: res.statusCode,
          json: raw ? JSON.parse(raw) : null,
        });
      } catch {
        reject(new Error(`Failed to parse JSON response (${res.statusCode}): ${raw}`));
      }
      return result;
    }) as typeof res.end;

    (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);

    setImmediate(() => {
      if (payload) {
        req.push(payload);
      }
      req.push(null);
    });
  });
}

const ACCOUNT_BY_ORG: Record<string, { username: string; password: string }> = {
  Customer: { username: 'fatima.demo', password: 'FatimaCustomer2026!' },
  SenderBankMSP: { username: 'sender.demo', password: 'SenderUAE2026!' },
  IndiaBankMSP: { username: 'india.demo', password: 'IndiaBank2026!' },
  FxProviderMSP: { username: 'fx.demo', password: 'FxDesk2026!' },
  RegulatorObserverMSP: { username: 'regulator.demo', password: 'Regulator2026!' },
};

async function dispatch(
  app: ReturnType<typeof createRemitBridgeApp>['app'], path: string,
  method = 'GET', body?: unknown, org = 'SenderBankMSP',
) {
  if (path === '/api/health' || path === '/api/auth/login') return dispatchRaw(app, path, method, body);
  const account = ACCOUNT_BY_ORG[org] ?? ACCOUNT_BY_ORG.SenderBankMSP;
  const login = await dispatchRaw(app, '/api/auth/login', 'POST', account);
  return dispatchRaw(app, path, method, body, login.json.token, org);
}

describe('RemitBridge Backend API', () => {
  it('exposes simulation health status and seeded remittances', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;

    const health = await dispatch(ctx.app, '/api/health');
    expect(health.status).toBe(200);
    expect(health.json.ledgerMode).toBe('simulated');
    expect(health.json.drunixConnected).toBe(false);
    expect(health.json.integrity.valid).toBe(true);

    const list = await dispatch(ctx.app, '/api/remittances');
    expect(list.status).toBe(200);
    expect(list.json.remittances.length).toBeGreaterThanOrEqual(2);
  });

  it('requires a login and ignores organisation spoofing headers', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;
    const anonymous = await dispatchRaw(ctx.app, '/api/remittances');
    expect(anonymous.status).toBe(401);
    const sender = await dispatchRaw(ctx.app, '/api/auth/login', 'POST', { username: 'sender.demo', password: 'SenderUAE2026!' });
    const inspector = await dispatchRaw(ctx.app, '/api/remittances/REM-SEED-1001/inspector?org=IndiaBankMSP', 'GET', undefined, sender.json.token, 'IndiaBankMSP');
    expect(inspector.json.viewerOrg).toBe('SenderBankMSP');
    expect(inspector.json.privateView.visibleCollections.map((c: any) => c.collection)).toContain('SenderBankPrivateCollection');
    const wrongOrgAction = await dispatchRaw(ctx.app, '/api/remittances/REM-SEED-1001/validate', 'POST', {}, sender.json.token, 'IndiaBankMSP');
    expect(wrongOrgAction.status).toBe(403);
    expect(wrongOrgAction.json.code).toBe('ERR_WRONG_ORG');
    const regulator = await dispatchRaw(ctx.app, '/api/auth/login', 'POST', { username: 'regulator.demo', password: 'Regulator2026!' });
    const regulatorCreate = await dispatchRaw(ctx.app, '/api/remittances', 'POST', { profileId: 'fatima-rohan', amountAed: 100 }, regulator.json.token);
    expect(regulatorCreate.status).toBe(403);
    expect(regulatorCreate.json.code).toBe('ERR_WRONG_ORG');
    const profileView = await dispatchRaw(ctx.app, '/api/profiles', 'GET', undefined, regulator.json.token);
    expect(profileView.json.profiles).toHaveLength(0);
  });

  it('computes simulated FX quote with integer minor units', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;

    const q = await dispatch(ctx.app, '/api/quote', 'POST', { amountAed: 1000 });
    expect(q.status).toBe(200);
    expect(q.json.simulated).toBe(true);
    expect(q.json.adapter).toBe('FxAdapter');
    expect(q.json.amountFils).toBe(100000);
    expect(Number.isInteger(q.json.payoutPaise)).toBe(true);
    const tooSmall = await dispatch(ctx.app, '/api/quote', 'POST', { amountAed: 49.99 });
    expect(tooSmall.status).toBe(400);
    expect(tooSmall.json.code).toBe('ERR_INVALID_AMOUNT');
  });

  it('routes a customer quote through a duplicate-safe Sender Bank request inbox', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;
    const quote = await dispatch(ctx.app, '/api/quote', 'POST', { amountAed: 1000 }, 'Customer');
    const requestBody = { amountAed: 1000, quoteId: quote.json.quoteId, clientRequestId: 'test-customer-request' };
    const first = await dispatch(ctx.app, '/api/customer/requests', 'POST', requestBody, 'Customer');
    const duplicate = await dispatch(ctx.app, '/api/customer/requests', 'POST', requestBody, 'Customer');
    expect(first.status).toBe(201);
    expect(duplicate.json.duplicate).toBe(true);
    expect(duplicate.json.request.requestId).toBe(first.json.request.requestId);
    const accepted = await dispatch(ctx.app, `/api/customer/requests/${first.json.request.requestId}/accept`, 'POST', {}, 'SenderBankMSP');
    expect(accepted.status).toBe(200);
    expect(accepted.json.remittance.offeredFxQuoteId).toBe(quote.json.quoteId);
    const customerHistory = await dispatch(ctx.app, '/api/customer/requests', 'GET', undefined, 'Customer');
    expect(customerHistory.json.requests[0].transferState).toBe('INITIATED');
    const direct = await dispatch(ctx.app, '/api/remittances', 'POST', { profileId: 'fatima-rohan', amountAed: 1000 }, 'SenderBankMSP');
    expect(direct.status).toBe(400);
    expect(direct.json.code).toBe('ERR_CUSTOMER_REQUEST_REQUIRED');
  });

  it('keeps the customer session valid during the post-login identity check', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;
    const login = await dispatchRaw(ctx.app, '/api/auth/login', 'POST', { username: 'fatima.demo', password: 'FatimaCustomer2026!' });
    expect(login.status).toBe(200);
    const me = await dispatchRaw(ctx.app, '/api/auth/me', 'GET', undefined, login.json.token);
    expect(me.status).toBe(200);
    expect(me.json.role).toBe('customer');
  });

  it('rejects illegal settlement and allows full happy path + passport reuse', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;

    const illegal = await dispatch(ctx.app, '/api/demo/illegal-settlement', 'POST', {
      remittanceId: 'REM-SEED-1002',
    });
    expect(illegal.status).toBe(400);
    expect(illegal.json.rejected).toBe(true);
    expect(illegal.json.code).toBe('ERR_COMPLIANCE_MISSING');

    const reuse = await dispatch(ctx.app, '/api/demo/reuse-passport', 'POST');
    expect(reuse.status).toBe(201);
    expect(reuse.json.remittance.state).toBe('CREDITED');
    expect(reuse.json.remittance.complianceMode).toBe('PASSPORT_REUSED');
    expect(reuse.json.remittance.checksSaved).toBe(4);
  });

  it('enforces org-scoped private data and proves zero PII on public ledger', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;

    const senderView = await dispatch(
      ctx.app,
      '/api/remittances/REM-SEED-1001/inspector?org=SenderBankMSP',
    );
    expect(senderView.json.privateView.visibleCollections).toHaveLength(2);

    const regView = await dispatch(
      ctx.app,
      '/api/remittances/REM-SEED-1001/inspector?org=RegulatorObserverMSP',
      'GET', undefined, 'RegulatorObserverMSP',
    );
    expect(regView.json.privateView.visibleCollections).toHaveLength(0);
    expect(regView.json.privateView.redactedCollections).toHaveLength(3);

    const audit = await dispatch(ctx.app, '/api/audit');
    expect(audit.json.piiScan.clean).toBe(true);
    expect(audit.json.integrity.valid).toBe(true);
  });

  it('executes fail-and-refund, tamper test, and clean reset', async () => {
    const ctx = createRemitBridgeApp();
    await ctx.ready;

    const failRefund = await dispatch(ctx.app, '/api/demo/fail-and-refund', 'POST');
    expect(failRefund.status).toBe(201);
    expect(failRefund.json.remittance.state).toBe('REFUNDED');

    const tamper = await dispatch(ctx.app, '/api/demo/tamper', 'POST', { blockNumber: 2 });
    expect(tamper.status).toBe(200);
    expect(tamper.json.integrity.valid).toBe(false);
    expect(tamper.json.integrity.brokenAtBlock).toBe(2);

    const restore = await dispatch(ctx.app, '/api/demo/restore-integrity', 'POST');
    expect(restore.status).toBe(200);
    expect(restore.json.restoredBlocks).toBe(1);
    expect(restore.json.integrity.valid).toBe(true);

    const reset = await dispatch(ctx.app, '/api/demo/reset', 'POST');
    expect(reset.status).toBe(200);

    const auditAfterReset = await dispatch(ctx.app, '/api/audit');
    expect(auditAfterReset.json.integrity.valid).toBe(true);
  });

  it('reports DrunixGatewayLedger as honestly unconnected when LEDGER_MODE=drunix', async () => {
    const gw = new DrunixGatewayLedger();
    const status = await gw.getStatus();
    expect(status.ledgerMode).toBe('drunix');
    expect(status.drunixConnected).toBe(false);
    await expect(gw.listRemittances()).rejects.toThrow(/ERR_DRUNIX_NOT_CONNECTED/);
  });
});

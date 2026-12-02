import cors from 'cors';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  ChaincodeError,
  sha256Hex,
  verifyPassportSignature,
  type BeneficiaryPrivatePayload,
  type OrgMSP,
  type SenderPrivatePayload,
} from '@remitbridge/engine';
import {
  ComplianceAdapter,
  FxAdapter,
  NpciAdapter,
} from './adapters/externalAdapters.js';
import { createLedgerAdapter, type LedgerAdapter } from './adapters/ledgerAdapter.js';
import { DEMO_PROFILES, seedDemoLedger } from './seed.js';

const VALID_ORGS = new Set<OrgMSP>([
  'SenderBankMSP',
  'IndiaBankMSP',
  'FxProviderMSP',
  'RegulatorObserverMSP',
]);

type DemoSession = { kind: 'org'; org: OrgMSP; displayName: string } | { kind: 'customer'; profileId: string; displayName: string };
const DEMO_ACCOUNTS: Record<string, { password: string; session: DemoSession }> = {
  'sender.demo': { password: 'SenderUAE2026!', session: { kind: 'org', org: 'SenderBankMSP', displayName: 'Sender Bank' } },
  'india.demo': { password: 'IndiaBank2026!', session: { kind: 'org', org: 'IndiaBankMSP', displayName: 'India Bank' } },
  'fx.demo': { password: 'FxDesk2026!', session: { kind: 'org', org: 'FxProviderMSP', displayName: 'FX Provider' } },
  'regulator.demo': { password: 'Regulator2026!', session: { kind: 'org', org: 'RegulatorObserverMSP', displayName: 'Regulator / Observer' } },
  'fatima.demo': { password: 'FatimaCustomer2026!', session: { kind: 'customer', profileId: 'fatima-rohan', displayName: 'Fatima Al Zahra' } },
};

function parseOrg(_req: Request, res: Response): OrgMSP {
  const candidate = res.locals.authOrg as OrgMSP | undefined;
  if (!candidate || !VALID_ORGS.has(candidate)) {
    throw new ChaincodeError('ERR_UNAUTHENTICATED', 'Sign in with a demo organisation account first.');
  }
  return candidate;
}

function requireOrg(req: Request, res: Response, allowed: OrgMSP): OrgMSP {
  const actual = parseOrg(req, res);
  if (actual !== allowed) {
    throw new ChaincodeError('ERR_WRONG_ORG', `${actual} is not authorised for this operation; ${allowed} must act.`);
  }
  return actual;
}

function parseAmountFils(value: unknown): number {
  const amountAed = Number(value);
  const fils = Math.round(amountAed * 100);
  if (!Number.isFinite(amountAed) || !Number.isSafeInteger(fils) || amountAed < 50 || amountAed > 100000 || fils / 100 !== amountAed) {
    throw new ChaincodeError('ERR_INVALID_AMOUNT', 'Amount must be AED 50 to AED 100,000 with at most two decimal places.');
  }
  return fils;
}

export interface AppContext {
  app: express.Express;
  ledger: LedgerAdapter;
  fx: FxAdapter;
  npci: NpciAdapter;
  compliance: ComplianceAdapter;
  ready: Promise<void>;
}

type CustomerRequest = {
  requestId: string; clientRequestId: string; profileId: string; customerName: string;
  amountFils: number; quote: ReturnType<FxAdapter['quote']>;
  status: 'PENDING_REVIEW' | 'PROCESSING' | 'ACCEPTED' | 'REJECTED'; createdAt: number;
  remittanceId?: string; rejectionReason?: string; transferState?: string;
};

export function createRemitBridgeApp(opts?: {
  ledger?: LedgerAdapter;
  autoSeed?: boolean;
}): AppContext {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const sessions = new Map<string, DemoSession>();
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || (req.path === '/auth/login' && req.method === 'POST')) return next();
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const token = bearer ?? (typeof req.query.token === 'string' ? req.query.token : undefined);
    const session = token ? sessions.get(token) : undefined;
    if (!session) {
      res.status(401).json({ ok: false, code: 'ERR_UNAUTHENTICATED', message: 'A valid demo login session is required.' });
      return;
    }
    res.locals.authOrg = session.kind === 'org' ? session.org : undefined;
    res.locals.authSession = session;
    const customerPath = req.path.startsWith('/customer/') || req.path === '/quote' || req.path.startsWith('/auth/');
    if (session.kind === 'customer' && !customerPath) {
      res.status(403).json({ ok: false, code: 'ERR_WRONG_ORG', message: 'Customer sessions cannot perform organisation operations.' });
      return;
    }
    if (req.path.startsWith('/demo/') && (session.kind !== 'org' || session.org !== 'SenderBankMSP')) {
      res.status(403).json({ ok: false, code: 'ERR_WRONG_ORG', message: 'Simulation controls are available only to the Sender Bank demo operator.' });
      return;
    }
    next();
  });

  const ledger = opts?.ledger ?? createLedgerAdapter();
  const fx = new FxAdapter();
  const customerRequests = new Map<string, CustomerRequest>();
  const requestIdempotency = new Map<string, string>();
  const npci = new NpciAdapter();
  const compliance = new ComplianceAdapter();

  const sseClients = new Set<Response>();
  const broadcast = (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  };

  ledger.onEvent((ledgerEvent) => {
    broadcast('ledger-event', ledgerEvent);
  });

  const ready =
    opts?.autoSeed === false || ledger.mode !== 'simulated'
      ? Promise.resolve()
      : seedDemoLedger(ledger, fx, npci, compliance).then(() => undefined);

  const asyncHandler =
    (fn: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      ready.then(() => fn(req, res)).catch(next);
    };

  app.post('/api/auth/login', (req, res) => {
    const account = DEMO_ACCOUNTS[String(req.body?.username ?? '').toLowerCase()];
    if (!account || req.body?.password !== account.password) {
      res.status(401).json({ ok: false, code: 'ERR_LOGIN', message: 'Username or password is incorrect.' });
      return;
    }
    const token = randomUUID();
    sessions.set(token, account.session);
    res.json({ token, ...(account.session.kind === 'org' ? { org: account.session.org } : { role: 'customer' }), displayName: account.session.displayName });
  });

  app.get('/api/auth/me', (req, res) => {
    const session = res.locals.authSession as DemoSession;
    res.json(session.kind === 'org' ? { role: 'org', org: session.org, displayName: session.displayName } : { role: 'customer', displayName: session.displayName });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (token) sessions.delete(token);
    res.json({ ok: true });
  });

  // ==================== HEALTH & SSE ====================

  app.get(
    '/api/health',
    asyncHandler(async (req, res) => {
      const status = await ledger.getStatus();
      res.json({ status: 'ok', ...status });
    }),
  );

  app.get('/api/events', async (req, res) => {
    await ready;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ mode: ledger.mode, now: ledger.now() })}\n\n`);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  app.get(
    '/api/profiles',
    asyncHandler(async (req, res) => {
      const passports = ledger.mode === 'simulated' ? await ledger.listPassports() : [];
      const nowMs = ledger.now();
      const org = parseOrg(req, res);
      const profilesWithPassport = (org === 'SenderBankMSP' ? DEMO_PROFILES : []).map((p) => {
        const passport = passports.find((pp) => pp.senderSubjectHash === p.senderSubjectHash);
        return {
          ...p,
          activePassport: passport
            ? {
                ...passport,
                isExpired: passport.expiresAt <= nowMs,
              }
            : null,
        };
      });
      res.json({ profiles: profilesWithPassport });
    }),
  );

  // ==================== QUOTES & LIFECYCLE ====================

  app.post(
    '/api/quote',
    asyncHandler(async (req, res) => {
      const amountFils = req.body?.amountFils !== undefined
        ? parseAmountFils(Number(req.body.amountFils) / 100)
        : parseAmountFils(req.body?.amountAed);
      const quote = fx.quote(amountFils, ledger.now());
      res.json(quote);
    }),
  );

  app.get('/api/customer/profile', (req, res, next) => {
    try {
      const session = res.locals.authSession as DemoSession;
      if (session.kind !== 'customer') throw new ChaincodeError('ERR_WRONG_ORG', 'Customer sign in required.');
      const profile = DEMO_PROFILES.find((p) => p.id === session.profileId)!;
      res.json({ customerName: profile.senderPrivate.senderName, beneficiaryName: profile.beneficiaryPrivate.beneficiaryName, beneficiaryBank: profile.beneficiaryPrivate.bankName });
    } catch (e) { next(e); }
  });

  app.get('/api/customer/requests', asyncHandler(async (req, res) => {
    const session = res.locals.authSession as DemoSession;
    const records = await ledger.listRemittances();
    const withTransferState = (items: CustomerRequest[]) => items.map((item) => ({
      ...item,
      transferState: item.remittanceId ? records.find((record) => record.remittanceId === item.remittanceId)?.state : undefined,
    }));
    if (session.kind === 'customer') {
      res.json({ requests: withTransferState([...customerRequests.values()].filter((r) => r.profileId === session.profileId)) });
      return;
    }
    if (session.org !== 'SenderBankMSP') throw new ChaincodeError('ERR_WRONG_ORG', 'Only Sender Bank can review incoming customer requests.');
    res.json({ requests: withTransferState([...customerRequests.values()].sort((a, b) => b.createdAt - a.createdAt)) });
  }));

  app.post('/api/customer/requests', (req, res, next) => {
    try {
      const session = res.locals.authSession as DemoSession;
      if (session.kind !== 'customer') throw new ChaincodeError('ERR_WRONG_ORG', 'Customer sign in required.');
      const amountFils = parseAmountFils(req.body?.amountAed);
      const quote = fx.getQuote(String(req.body?.quoteId ?? ''), ledger.now(), amountFils);
      const clientRequestId = String(req.body?.clientRequestId ?? '').trim();
      if (!clientRequestId) throw new ChaincodeError('ERR_INVALID_INPUT', 'clientRequestId is required for duplicate protection.');
      const priorId = requestIdempotency.get(`${session.profileId}:${clientRequestId}`);
      if (priorId) { res.json({ request: customerRequests.get(priorId), duplicate: true }); return; }
      const requestId = `CR-${randomUUID()}`;
      const request: CustomerRequest = { requestId, clientRequestId, profileId: session.profileId, customerName: 'Fatima Al Zahra', amountFils, quote, status: 'PENDING_REVIEW', createdAt: ledger.now() };
      customerRequests.set(requestId, request);
      requestIdempotency.set(`${session.profileId}:${clientRequestId}`, requestId);
      broadcast('customer-request', { requestId, status: request.status });
      res.status(201).json({ request });
    } catch (e) { next(e); }
  });

  app.post('/api/customer/requests/:id/:decision', asyncHandler(async (req, res) => {
    const session = res.locals.authSession as DemoSession;
    if (session.kind !== 'org' || session.org !== 'SenderBankMSP') throw new ChaincodeError('ERR_WRONG_ORG', 'Only Sender Bank may process customer requests.');
    const request = customerRequests.get(String(req.params.id));
    if (!request) throw new ChaincodeError('ERR_NOT_FOUND', 'Customer request not found.');
    if (req.params.decision === 'reject') {
      if (request.status !== 'PENDING_REVIEW') throw new ChaincodeError('ERR_INVALID_TRANSITION', 'Only pending requests can be rejected.');
      request.status = 'REJECTED'; request.rejectionReason = String(req.body?.reason ?? 'Sender Bank declined the request.');
      res.json({ request }); return;
    }
    if (req.params.decision !== 'accept') throw new ChaincodeError('ERR_INVALID_INPUT', 'Decision must be accept or reject.');
    if (request.status === 'ACCEPTED' && request.remittanceId) { res.json({ request, duplicate: true }); return; }
    if (request.status !== 'PENDING_REVIEW') throw new ChaincodeError('ERR_INVALID_TRANSITION', 'Only pending requests can be accepted.');
    request.status = 'PROCESSING';
    try {
      const quote = fx.getQuote(request.quote.quoteId, ledger.now(), request.amountFils);
      const profile = DEMO_PROFILES.find((p) => p.id === request.profileId)!;
      const remittanceId = `REM-${randomUUID().slice(0, 8).toUpperCase()}`;
      const created = await ledger.createRemittance('SenderBankMSP', {
        remittanceId, senderSubjectHash: profile.senderSubjectHash, beneficiaryHash: profile.beneficiaryHash,
        amountFils: quote.amountFils, feeFils: quote.feeBreakdown.totalFeeFils, fxRateScaled: quote.fxRateScaled,
        offeredFxQuoteId: quote.quoteId, offeredFxQuoteExpiresAt: quote.expiresAt,
      }, { senderPrivate: profile.senderPrivate, beneficiaryPrivate: profile.beneficiaryPrivate });
      request.status = 'ACCEPTED'; request.remittanceId = remittanceId;
      broadcast('state-updated', { remittanceId, state: created.result.state });
      res.json({ request, remittance: created.result });
    } catch (err) {
      request.status = 'PENDING_REVIEW';
      throw err;
    }
  }));

  app.get(
    '/api/remittances',
    asyncHandler(async (_req, res) => {
      const remittances = await ledger.listRemittances();
      const events = await ledger.getAllEvents();
      const credited = remittances.filter((r) => r.state === 'CREDITED' && r.creditedAt);
      const avgTimeToCreditMs =
        credited.length > 0
          ? Math.round(
              credited.reduce((acc, r) => acc + Math.max(0, (r.creditedAt ?? r.updatedAt) - r.createdAt), 0) /
                credited.length,
            )
          : 0;
      const checksAvoided = remittances.reduce((acc, r) => acc + r.checksSaved, 0);
      const secondsSaved = remittances.reduce((acc, r) => acc + r.secondsSaved, 0);

      res.json({
        remittances,
        metrics: {
          totalRemittances: remittances.length,
          creditedCount: credited.length,
          avgTimeToCreditMs,
          checksAvoided,
          secondsSaved,
          onChainEvents: events.length,
        },
      });
    }),
  );

  app.get(
    '/api/remittances/:id',
    asyncHandler(async (req, res) => {
      const remittance = await ledger.queryRemittance(String(req.params.id));
      const passport = remittance.compliancePassportId
        ? (await ledger.listPassports()).find((p) => p.passportId === remittance.compliancePassportId)
        : await ledger.getLatestPassportForSubject(remittance.senderSubjectHash);
      res.json({
        remittance,
        passport: passport
          ? { ...passport, isExpired: passport.expiresAt <= ledger.now() }
          : null,
      });
    }),
  );

  app.get(
    '/api/remittances/:id/history',
    asyncHandler(async (req, res) => {
      const history = await ledger.getRemittanceHistory(String(req.params.id));
      res.json({ remittanceId: req.params.id, history });
    }),
  );

  app.get(
    '/api/remittances/:id/inspector',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const viewerOrg = parseOrg(req, res);
      const publicRecord = await ledger.queryRemittance(id);
      const privateView = await ledger.getPrivateDataForOrg(id, viewerOrg);
      const integrity = await ledger.verifyChainIntegrity();
      const blocks = (await ledger.getBlocks()).filter(
        (b) => b.remittanceId === id || b.blockNumber === 0,
      );
      res.json({
        viewerOrg,
        publicRecord,
        privateView,
        integrity,
        blocks,
      });
    }),
  );

  app.get(
    '/api/passports',
    asyncHandler(async (_req, res) => {
      const passports = await ledger.listPassports();
      const orgIdentities = await ledger.getOrgIdentities();
      const nowMs = ledger.now();
      res.json({
        nowMs,
        passports: passports.map((p) => ({
          ...p,
          isExpired: p.expiresAt <= nowMs,
        })),
        orgIdentities,
      });
    }),
  );

  app.get(
    '/api/audit',
    asyncHandler(async (_req, res) => {
      const blocks = await ledger.getBlocks();
      const events = await ledger.getAllEvents();
      const integrity = await ledger.verifyChainIntegrity();
      const piiScan = await ledger.scanPublicLedgerForPII();
      res.json({ blocks, events, integrity, piiScan });
    }),
  );

  app.post(
    '/api/remittances',
    asyncHandler(async (req, res) => {
      const callerOrg = requireOrg(req, res, 'SenderBankMSP');
      void callerOrg;
      throw new ChaincodeError('ERR_CUSTOMER_REQUEST_REQUIRED', 'Create transfers through a customer-confirmed request; Sender Bank may only accept or reject that request.');
      const profile = DEMO_PROFILES.find((p) => p.id === req.body?.profileId);

      const senderPrivate: SenderPrivatePayload = req.body?.senderPrivate ??
        profile?.senderPrivate ?? {
          senderName: req.body?.senderName ?? 'Tariq Al Mansoor',
          emiratesId: req.body?.emiratesId ?? '784-1990-4829104-1',
          senderAccountNo: req.body?.senderAccountNo ?? 'AE070331234567890123456',
          kycDocRef: req.body?.kycDocRef ?? 'KYC-DXB-CUSTOM',
          amlScore: Number(req.body?.amlScore ?? 15),
          sourceOfFunds: req.body?.sourceOfFunds ?? 'SALARY',
        };

      const beneficiaryPrivate: BeneficiaryPrivatePayload = req.body?.beneficiaryPrivate ??
        profile?.beneficiaryPrivate ?? {
          beneficiaryName: req.body?.beneficiaryName ?? 'Ananya Sharma',
          accountNumber: req.body?.accountNumber ?? '50100234891234',
          ifscCode: req.body?.ifscCode ?? 'HDFC0001234',
          upiId: req.body?.upiId ?? 'ananya.sharma@okhdfcbank',
          bankName: req.body?.bankName ?? 'HDFC Bank Mumbai',
        };

      const senderSubjectHash =
        req.body?.senderSubjectHash ??
        profile?.senderSubjectHash ??
        sha256Hex(`subject:emirates-id:${senderPrivate.emiratesId}`);
      const beneficiaryHash =
        req.body?.beneficiaryHash ??
        profile?.beneficiaryHash ??
        sha256Hex(`beneficiary:${beneficiaryPrivate.ifscCode}:${beneficiaryPrivate.accountNumber}`);

      const amountFils = req.body?.amountFils !== undefined
        ? parseAmountFils(Number(req.body.amountFils) / 100)
        : parseAmountFils(req.body?.amountAed ?? 1000);

      const quote = fx.quote(amountFils, ledger.now());
      const remittanceId =
        req.body?.remittanceId ??
        `REM-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`;

      const created = await ledger.createRemittance(
        callerOrg,
        {
          remittanceId,
          senderSubjectHash,
          beneficiaryHash,
          amountFils: quote.amountFils,
          feeFils: quote.feeBreakdown.totalFeeFils,
          fxRateScaled: quote.fxRateScaled,
        },
        { senderPrivate, beneficiaryPrivate },
      );

      broadcast('state-updated', { remittanceId, state: created.result.state });
      res.status(201).json({ ...created, quote });
    }),
  );

  app.post(
    '/api/remittances/:id/attest',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'SenderBankMSP');
      const rec = await ledger.queryRemittance(id);

      const reuseRequested = Boolean(req.body?.reusePassport || req.body?.reusePassportId);
      const existing = await ledger.getLatestPassportForSubject(rec.senderSubjectHash);

      let invokeRes;
      let adapterMeta: Record<string, unknown>;

      if (reuseRequested || (existing && req.body?.forceFresh !== true)) {
        const passportId = req.body?.reusePassportId ?? existing?.passportId;
        invokeRes = await ledger.submitComplianceAttestation(callerOrg, {
          remittanceId: id,
          reusePassportId: passportId,
        });
        adapterMeta = {
          simulated: true,
          adapter: 'ComplianceAdapter',
          reusedPassport: true,
          screeningSkipped: true,
        };
      } else {
        const priv = await ledger.getPrivateDataForOrg(id, 'SenderBankMSP');
        const senderEntry = priv.visibleCollections.find(
          (c) => c.collection === 'SenderBankPrivateCollection',
        );
        const senderPriv = (senderEntry?.payload as unknown as SenderPrivatePayload) ?? DEMO_PROFILES[0].senderPrivate;
        const screening = compliance.screenAndSign(
          rec.senderSubjectHash,
          senderPriv,
          ledger.getOrgPrivateKey('SenderBankMSP'),
          ledger.now(),
          {
            forceFail: Boolean(req.body?.forceFail),
            ttlMs: req.body?.ttlMs ? Number(req.body.ttlMs) : undefined,
          },
        );
        invokeRes = await ledger.submitComplianceAttestation(callerOrg, {
          remittanceId: id,
          passport: screening.passport,
        });
        adapterMeta = {
          simulated: true,
          adapter: 'ComplianceAdapter',
          reusedPassport: false,
          checksPerformed: screening.checksPerformed,
        };
      }

      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json({ ...invokeRes, adapterMeta });
    }),
  );

  app.post(
    '/api/remittances/:id/validate',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'IndiaBankMSP');
      const remittance = await ledger.queryRemittance(id);
      if (!remittance.compliancePassportId) throw new ChaincodeError('ERR_COMPLIANCE_MISSING', 'Sender Bank Compliance Passport is required before beneficiary verification.');
      const passport = (await ledger.listPassports()).find((p) => p.passportId === remittance.compliancePassportId);
      if (!passport) throw new ChaincodeError('ERR_PASSPORT_NOT_FOUND', 'Compliance Passport is unavailable.');
      if (passport.issuerOrg !== 'SenderBankMSP') throw new ChaincodeError('ERR_PASSPORT_ISSUER_UNAUTHORIZED', 'India Bank only accepts a passport issued by Sender Bank.');
      if (passport.senderSubjectHash !== remittance.senderSubjectHash || passport.result !== 'PASS' || passport.expiresAt <= ledger.now()) throw new ChaincodeError('ERR_PASSPORT_INVALID_SIG', 'India Bank verification failed: subject, result, or expiry is invalid.');
      const senderIdentity = (await ledger.getOrgIdentities()).SenderBankMSP;
      if (!senderIdentity || !verifyPassportSignature(passport, senderIdentity.publicKeyBase64)) throw new ChaincodeError('ERR_PASSPORT_INVALID_SIG', 'India Bank independently rejected the Compliance Passport signature.');
      const priv = await ledger.getPrivateDataForOrg(id, 'IndiaBankMSP');
      const benEntry = priv.visibleCollections.find(
        (c) => c.collection === 'IndiaBankPrivateCollection',
      );
      const benPayload =
        (benEntry?.payload as unknown as BeneficiaryPrivatePayload) ?? DEMO_PROFILES[0].beneficiaryPrivate;

      const npciRes = npci.validateBeneficiary(
        benPayload,
        ledger.now(),
        Boolean(req.body?.forceFail),
      );

      const invokeRes = await ledger.validateBeneficiary(callerOrg, {
        remittanceId: id,
        validationRef: npciRes.validationRef,
        valid: npciRes.valid,
        rejectionReason: npciRes.rejectionReason,
      });

      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json({ ...invokeRes, adapterMeta: npciRes });
    }),
  );

  app.post(
    '/api/remittances/:id/lock',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'FxProviderMSP');
      const rec = await ledger.queryRemittance(id);
      if (!rec.offeredFxQuoteId) throw new ChaincodeError('ERR_FX_QUOTE_MISMATCH', 'This remittance has no customer-accepted FX quote.');
      const quote = fx.getQuote(rec.offeredFxQuoteId, ledger.now(), rec.amountFils);
      const invokeRes = await ledger.lockFXRate(callerOrg, {
        remittanceId: id,
        fxQuoteId: quote.quoteId,
        fxRateScaled: quote.fxRateScaled,
        feeFils: quote.feeBreakdown.totalFeeFils,
        fxLockExpiresAt: quote.expiresAt,
      });

      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json({ ...invokeRes, adapterMeta: quote });
    }),
  );

  app.post(
    '/api/remittances/:id/transit',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'SenderBankMSP');
      const transitRef = req.body?.transitRef ?? `NOSTRO-${id.slice(-6)}`;
      const invokeRes = await ledger.markFundsInTransit(callerOrg, {
        remittanceId: id,
        transitRef,
      });
      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json(invokeRes);
    }),
  );

  app.post(
    '/api/remittances/:id/settle',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'IndiaBankMSP');
      const payout = npci.confirmCredit(id, ledger.now());
      const invokeRes = await ledger.settleRemittance(callerOrg, {
        remittanceId: id,
        settlementRef: req.body?.settlementRef ?? payout.settlementRef,
      });
      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json({ ...invokeRes, adapterMeta: payout });
    }),
  );

  app.post(
    '/api/remittances/:id/credit',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'IndiaBankMSP');
      const payout = npci.confirmCredit(id, ledger.now());
      const invokeRes = await ledger.creditBeneficiary(callerOrg, {
        remittanceId: id,
        creditRef: req.body?.creditRef ?? payout.creditRef,
      });
      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json({ ...invokeRes, adapterMeta: payout });
    }),
  );

  app.post(
    '/api/remittances/:id/reject',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'IndiaBankMSP');
      const invokeRes = await ledger.rejectRemittance(callerOrg, {
        remittanceId: id,
        reason: req.body?.reason ?? 'Rejected by institution',
      });
      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json(invokeRes);
    }),
  );

  app.post(
    '/api/remittances/:id/dispute',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'IndiaBankMSP');
      const invokeRes = await ledger.raiseDispute(callerOrg, {
        remittanceId: id,
        reason: req.body?.reason ?? 'Beneficiary bank rail reconciliation mismatch',
      });
      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json(invokeRes);
    }),
  );

  app.post(
    '/api/remittances/:id/refund',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id);
      const callerOrg = requireOrg(req, res, 'SenderBankMSP');
      const invokeRes = await ledger.refundRemittance(callerOrg, {
        remittanceId: id,
        refundRef: req.body?.refundRef ?? `REFUND-${id.slice(-6)}`,
      });
      broadcast('state-updated', { remittanceId: id, state: invokeRes.result.state });
      res.json(invokeRes);
    }),
  );

  // ==================== DEMO CONTROLS ====================

  app.post(
    '/api/demo/illegal-settlement',
    asyncHandler(async (req, res) => {
      const all = await ledger.listRemittances();
      let target = req.body?.remittanceId
        ? await ledger.queryRemittance(String(req.body.remittanceId))
        : all.find((r) => r.state === 'INITIATED' || r.state === 'COMPLIANCE_CLEARED');

      if (!target) {
        const p = DEMO_PROFILES[1];
        const q = fx.quote(100000, ledger.now());
        const created = await ledger.createRemittance(
          'SenderBankMSP',
          {
            remittanceId: `REM-ILL-${Date.now().toString().slice(-5)}`,
            senderSubjectHash: p.senderSubjectHash,
            beneficiaryHash: p.beneficiaryHash,
            amountFils: q.amountFils,
            feeFils: q.feeBreakdown.totalFeeFils,
            fxRateScaled: q.fxRateScaled,
          },
          { senderPrivate: p.senderPrivate, beneficiaryPrivate: p.beneficiaryPrivate },
        );
        target = created.result;
      }

      const actorOrg = (req.body?.callerOrg as OrgMSP | undefined) ?? 'IndiaBankMSP';
      try {
        await ledger.settleRemittance(actorOrg, {
          remittanceId: target.remittanceId,
          settlementRef: 'ILLEGAL-BYPASS-ATTEMPT',
        });
        res.status(500).json({ error: 'Unexpectedly allowed illegal settlement' });
      } catch (err) {
        if (err instanceof ChaincodeError) {
          const rejectionPayload = {
            rejected: true,
            remittanceId: target.remittanceId,
            currentState: target.state,
            attemptedAction: 'SettleRemittance',
            callerOrg: actorOrg,
            code: err.code,
            message: err.message,
            timestamp: ledger.now(),
          };
          broadcast('error-demo', rejectionPayload);
          res.status(400).json(rejectionPayload);
          return;
        }
        throw err;
      }
    }),
  );

  app.post(
    '/api/demo/expire-passport',
    asyncHandler(async (_req, res) => {
      // Advance simulated ledger clock by 25 hours so existing 24h passports expire cleanly
      // while preserving valid Ed25519 signatures (proving expiry check vs signature check).
      const newNow = ledger.advanceClockMs(25 * 60 * 60 * 1000);
      const passports = await ledger.listPassports();
      broadcast('state-updated', { action: 'CLOCK_ADVANCED', nowMs: newNow });
      res.json({
        ok: true,
        nowMs: newNow,
        expiredPassports: passports.filter((p) => p.expiresAt <= newNow).map((p) => p.passportId),
      });
    }),
  );

  app.post(
    '/api/demo/tamper',
    asyncHandler(async (req, res) => {
      const blocks = await ledger.getBlocks();
      const blockNumber = Number(req.body?.blockNumber ?? Math.min(2, blocks.length - 1));
      const tamperedBlock = await ledger.tamperBlockForDemo(blockNumber);
      const integrity = await ledger.verifyChainIntegrity();
      broadcast('state-updated', { action: 'TAMPER_DETECTED', integrity });
      res.json({ tamperedBlock, integrity });
    }),
  );

  app.post(
    '/api/demo/restore-integrity',
    asyncHandler(async (_req, res) => {
      const restoredBlocks = await ledger.restoreTamperedBlocksForDemo();
      const integrity = await ledger.verifyChainIntegrity();
      broadcast('state-updated', { action: 'INTEGRITY_RESTORED', integrity });
      res.json({ restoredBlocks, integrity });
    }),
  );

  app.post(
    '/api/demo/happy-path',
    asyncHandler(async (_req, res) => {
      const p = DEMO_PROFILES[1];
      const remittanceId = `REM-HP-${Date.now().toString().slice(-5)}`;
      const q = fx.quote(150000, ledger.now());

      await ledger.createRemittance(
        'SenderBankMSP',
        {
          remittanceId,
          senderSubjectHash: p.senderSubjectHash,
          beneficiaryHash: p.beneficiaryHash,
          amountFils: q.amountFils,
          feeFils: q.feeBreakdown.totalFeeFils,
          fxRateScaled: q.fxRateScaled,
        },
        { senderPrivate: p.senderPrivate, beneficiaryPrivate: p.beneficiaryPrivate },
      );

      const existing = await ledger.getLatestPassportForSubject(p.senderSubjectHash);
      if (existing && existing.expiresAt > ledger.now()) {
        await ledger.submitComplianceAttestation('SenderBankMSP', {
          remittanceId,
          reusePassportId: existing.passportId,
        });
      } else {
        const comp = compliance.screenAndSign(
          p.senderSubjectHash,
          p.senderPrivate,
          ledger.getOrgPrivateKey('SenderBankMSP'),
          ledger.now(),
        );
        await ledger.submitComplianceAttestation('SenderBankMSP', {
          remittanceId,
          passport: comp.passport,
        });
      }

      const val = npci.validateBeneficiary(p.beneficiaryPrivate, ledger.now());
      await ledger.validateBeneficiary('IndiaBankMSP', {
        remittanceId,
        validationRef: val.validationRef,
        valid: true,
      });

      const lockQ = fx.quote(150000, ledger.now(), 120);
      await ledger.lockFXRate('FxProviderMSP', {
        remittanceId,
        fxQuoteId: lockQ.quoteId,
        fxRateScaled: lockQ.fxRateScaled,
        feeFils: lockQ.feeBreakdown.totalFeeFils,
        fxLockExpiresAt: lockQ.expiresAt,
      });

      await ledger.markFundsInTransit('SenderBankMSP', {
        remittanceId,
        transitRef: `NOSTRO-${remittanceId}`,
      });

      const payout = npci.confirmCredit(remittanceId, ledger.now());
      await ledger.settleRemittance('IndiaBankMSP', {
        remittanceId,
        settlementRef: payout.settlementRef,
      });
      const credited = await ledger.creditBeneficiary('IndiaBankMSP', {
        remittanceId,
        creditRef: payout.creditRef,
      });

      broadcast('state-updated', { remittanceId, state: credited.result.state });
      res.status(201).json({ remittance: credited.result });
    }),
  );

  app.post(
    '/api/demo/reuse-passport',
    asyncHandler(async (_req, res) => {
      const p = DEMO_PROFILES[0]; // Tariq Al Mansoor (has PP-TARIQ-001)
      let passport = await ledger.getLatestPassportForSubject(p.senderSubjectHash);
      if (!passport || passport.expiresAt <= ledger.now()) {
        const remFirst = `REM-BASE-${Date.now().toString().slice(-5)}`;
        const q0 = fx.quote(100000, ledger.now());
        await ledger.createRemittance(
          'SenderBankMSP',
          {
            remittanceId: remFirst,
            senderSubjectHash: p.senderSubjectHash,
            beneficiaryHash: p.beneficiaryHash,
            amountFils: q0.amountFils,
            feeFils: q0.feeBreakdown.totalFeeFils,
            fxRateScaled: q0.fxRateScaled,
          },
          { senderPrivate: p.senderPrivate, beneficiaryPrivate: p.beneficiaryPrivate },
        );
        const comp = compliance.screenAndSign(
          p.senderSubjectHash,
          p.senderPrivate,
          ledger.getOrgPrivateKey('SenderBankMSP'),
          ledger.now(),
        );
        await ledger.submitComplianceAttestation('SenderBankMSP', {
          remittanceId: remFirst,
          passport: comp.passport,
        });
        passport = await ledger.getLatestPassportForSubject(p.senderSubjectHash);
      }

      const remittanceId = `REM-REUSE-${Date.now().toString().slice(-5)}`;
      const q = fx.quote(80000, ledger.now());
      await ledger.createRemittance(
        'SenderBankMSP',
        {
          remittanceId,
          senderSubjectHash: p.senderSubjectHash,
          beneficiaryHash: p.beneficiaryHash,
          amountFils: q.amountFils,
          feeFils: q.feeBreakdown.totalFeeFils,
          fxRateScaled: q.fxRateScaled,
        },
        { senderPrivate: p.senderPrivate, beneficiaryPrivate: p.beneficiaryPrivate },
      );

      await ledger.submitComplianceAttestation('SenderBankMSP', {
        remittanceId,
        reusePassportId: passport!.passportId,
      });
      const val = npci.validateBeneficiary(p.beneficiaryPrivate, ledger.now());
      await ledger.validateBeneficiary('IndiaBankMSP', {
        remittanceId,
        validationRef: val.validationRef,
        valid: true,
      });
      const lockQ = fx.quote(80000, ledger.now(), 120);
      await ledger.lockFXRate('FxProviderMSP', {
        remittanceId,
        fxQuoteId: lockQ.quoteId,
        fxRateScaled: lockQ.fxRateScaled,
        feeFils: lockQ.feeBreakdown.totalFeeFils,
        fxLockExpiresAt: lockQ.expiresAt,
      });
      await ledger.markFundsInTransit('SenderBankMSP', {
        remittanceId,
        transitRef: `NOSTRO-${remittanceId}`,
      });
      const payout = npci.confirmCredit(remittanceId, ledger.now());
      await ledger.settleRemittance('IndiaBankMSP', {
        remittanceId,
        settlementRef: payout.settlementRef,
      });
      const credited = await ledger.creditBeneficiary('IndiaBankMSP', {
        remittanceId,
        creditRef: payout.creditRef,
      });

      broadcast('state-updated', { remittanceId, state: credited.result.state });
      res.status(201).json({ remittance: credited.result, reusedPassportId: passport!.passportId });
    }),
  );

  app.post(
    '/api/demo/fail-and-refund',
    asyncHandler(async (_req, res) => {
      const p = DEMO_PROFILES[2]; // Frozen beneficiary profile
      const remittanceId = `REM-FAIL-${Date.now().toString().slice(-5)}`;
      const q = fx.quote(90000, ledger.now());

      await ledger.createRemittance(
        'SenderBankMSP',
        {
          remittanceId,
          senderSubjectHash: p.senderSubjectHash,
          beneficiaryHash: p.beneficiaryHash,
          amountFils: q.amountFils,
          feeFils: q.feeBreakdown.totalFeeFils,
          fxRateScaled: q.fxRateScaled,
        },
        { senderPrivate: p.senderPrivate, beneficiaryPrivate: p.beneficiaryPrivate },
      );

      const comp = compliance.screenAndSign(
        p.senderSubjectHash,
        p.senderPrivate,
        ledger.getOrgPrivateKey('SenderBankMSP'),
        ledger.now(),
      );
      await ledger.submitComplianceAttestation('SenderBankMSP', {
        remittanceId,
        passport: comp.passport,
      });

      const val = npci.validateBeneficiary(p.beneficiaryPrivate, ledger.now(), true);
      await ledger.validateBeneficiary('IndiaBankMSP', {
        remittanceId,
        validationRef: val.validationRef,
        valid: false,
        rejectionReason: val.rejectionReason,
      });

      const refunded = await ledger.refundRemittance('SenderBankMSP', {
        remittanceId,
        refundRef: `REFUND-${remittanceId}`,
      });

      broadcast('state-updated', { remittanceId, state: refunded.result.state });
      res.status(201).json({ remittance: refunded.result });
    }),
  );

  app.post(
    '/api/demo/reset',
    asyncHandler(async (_req, res) => {
      const seeded = await seedDemoLedger(ledger, fx, npci, compliance);
      broadcast('state-updated', { action: 'RESET', ...seeded });
      res.json({ ok: true, ...seeded });
    }),
  );

  // ==================== ERROR HANDLER ====================

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ChaincodeError) {
      const status =
        err.code === 'ERR_UNAUTHENTICATED'
          ? 401
          : err.code === 'ERR_NOT_FOUND' || err.code === 'ERR_PASSPORT_NOT_FOUND'
          ? 404
          : err.code === 'ERR_WRONG_ORG'
            ? 403
            : 400;
      res.status(status).json({
        ok: false,
        code: err.code,
        message: err.message,
        details: err.details,
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    const isDrunixDisconnected = message.includes('ERR_DRUNIX_NOT_CONNECTED');
    res.status(isDrunixDisconnected ? 503 : 500).json({
      ok: false,
      code: isDrunixDisconnected ? 'ERR_DRUNIX_NOT_CONNECTED' : 'ERR_INTERNAL',
      message,
    });
  });

  return { app, ledger, fx, npci, compliance, ready };
}

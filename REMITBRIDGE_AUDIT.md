# RemitBridge Proposal Gap Audit

Audit of the existing repository and the proposal-alignment changes. Statuses describe this prototype; no UI or documentation is evidence of a live service.

## Current state

The project keeps its React, Express, TypeScript engine, and Go chaincode architecture. The customer-to-bank handoff now uses a demo customer account, simulated FX quote, request history, and Sender Bank accept/reject inbox. Accepted requests become ledger records carrying the exact customer quote facts. India Bank independently verifies the Sender Bank passport before beneficiary validation. API/engine tests and the scenario runner pass. The quote/request/session/ledger data remains in memory. The Drunix gateway is still an unconnected stub; Go could not be compiled because Go is unavailable in this environment.

## Requirement matrix

| Requirement | Status | Existing implementation / remaining gap |
|---|---|---|
| Preserve existing app architecture and dashboards | FULLY IMPLEMENTED | Existing React/Express/TS engine/Go structure retained; customer workflow added to it. |
| Customer initiation, quote review and history | SIMULATED | `frontend/src/components/CustomerWorkflow.tsx` uses a fixed fictional Fatima → Rohan profile. No live bank account or real customer registration. |
| Sender Bank incoming request accept/reject | FULLY IMPLEMENTED (prototype) | Backend stores requests, accepts/rejects them, and prevents direct Sender Bank `/api/remittances` creation. Storage is process memory. |
| Duplicate customer request/accept handling | PARTIALLY IMPLEMENTED | `clientRequestId` returns the prior request and repeat accept returns the same remittance. Not durable or multi-instance safe. |
| Full state machine, actor attribution and audit events | FULLY IMPLEMENTED in TS simulation | Engine enforces transitions and records actor/timestamp/events; no distributed consensus is running. |
| Compliance Passport Ed25519 signature, reuse, expiry and issuer | FULLY IMPLEMENTED in TS simulation | Engine limits issuance to Sender Bank; India Bank independently checks issuer, subject, PASS, signature and expiry. Uses fixed demo keys. |
| Customer privacy / no raw PII in shared ledger | SIMULATED | Org-scoped in-memory private data and public-ledger PII scan. No live KeyDB PDC deployment. |
| FX minor-unit pricing, exact accepted quote and expiry | FULLY IMPLEMENTED in TS customer flow | Quote ID/rate/fees/amount/expiry are bound to remittance; expired or changed locks are rejected. Quote registry is in memory. |
| India beneficiary validation / payout | SIMULATED | NPCI adapter returns simulated checks and payout references; no live bank verification. |
| FX and Regulator least privilege | PARTIALLY IMPLEMENTED | API identity and in-memory private data access are role restricted; no production MSP identity or deployed PDC enforcement. |
| Go chaincode passport checks | PARTIALLY IMPLEMENTED | Issuer restriction and India-side signature/expiry verification added. Lock compares saved quote data when present. Legacy `CreateRemittance` does not set accepted quote metadata; Go compile/tests unavailable. |
| Persistence / YugabyteDB / KeyDB | MISSING | No application database connection or durable request/session/ledger storage was found. |
| Drunix Lite/Committing peers and stateless validation | MISSING / UNCONNECTED | `DrunixGatewayLedger` is a stub and reports disconnected. No running Drunix network. |
| Automated tests | PARTIALLY IMPLEMENTED | `npm test` and `npm run scenario` pass. Proposal-wide negative coverage for all mismatched/expired quotes and Go chaincode remains incomplete/unverified. |

## Important changed files

- `backend/src/app.ts`: customer session, quote/request APIs, request processing, passport verification, exact quote lock, direct-create denial.
- `backend/src/adapters/externalAdapters.ts`: issued-quote registry and unknown/expired/amount-mismatch checks.
- `engine/src/types.ts`, `engine/src/ledger.ts`: quote metadata, error codes, quote binding and issuer restriction.
- `frontend/src/components/CustomerWorkflow.tsx`, `frontend/src/components/LoginScreen.tsx`, `frontend/src/App.tsx`, `frontend/src/api.ts`: customer portal/login and Sender request inbox.
- `chaincode/types.go`, `chaincode/contract.go`: issuer restriction and India-side passport verification; compare lock values where quote metadata exists.
- `backend/test/api.test.ts`, `scripts/scenario-runner.ts`: exercise request idempotency and the customer-to-bank handoff.
- `README.md`, `docs/demo-script.md`: updated journey and demo credentials.

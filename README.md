# RemitBridge — UAE → India Cross-Border Remittance Coordination Layer

**RemitBridge** is a cross-border remittance coordination prototype (UAE → India corridor) designed for **NPCI's Drunix** (multi-org permissioned Hyperledger Fabric fork featuring Lite/Committing peer split, stateless validation service, optional YugabyteDB state DB, KeyDB transient store for private data, Go chaincode, and Fabric Gateway).

> **Honesty Notice**: By default (`LEDGER_MODE=simulated`), the running app uses `/engine`, an in-memory TypeScript ledger engine that enforces the exact same state machine, Ed25519 Compliance Passports, hash-chained blocks, and org-scoped private data collections as `/chaincode`. **It is not connected to a live Drunix network** in this standalone demo, and the UI displays a permanent `SIMULATION MODE` banner in the header.

---

## Key Capabilities

1. **Enforced Settlement State Machine**
   - Remittances advance strictly along:
     `INITIATED → COMPLIANCE_CLEARED → BENEFICIARY_VALIDATED → FX_LOCKED → FUNDS_IN_TRANSIT → SETTLED → CREDITED`
     (plus `REJECTED` and `REFUNDED` branches, and `RaiseDispute`).
   - Every transition enforces the caller's org MSP (`SenderBankMSP`, `IndiaBankMSP`, `FxProviderMSP`, with `RegulatorObserverMSP` strictly read-only) and returns typed errors (`ERR_COMPLIANCE_MISSING`, `ERR_BENEFICIARY_NOT_VALIDATED`, `ERR_FX_LOCK_MISSING`, `ERR_FX_LOCK_EXPIRED`, `ERR_WRONG_ORG`, `ERR_PASSPORT_EXPIRED`, `ERR_PASSPORT_INVALID_SIG`, `ERR_ALREADY_CREDITED`, `ERR_INVALID_TRANSITION`).
2. **Zero-PII Compliance Passport**
   - `SenderBankMSP` issues an Ed25519-signed attestation (`passportId`, `senderSubjectHash`, `issuerOrg`, `result`, `riskTier`, `issuedAt`, `expiresAt`, `payloadHash`, `signature`) with **no personal data** on the public ledger.
   - Subsequent transfers by the same sender reuse a valid passport and skip re-screening, recording checks and seconds saved (`4 checks`, `14s`). Expired or tampered signatures are rejected.
3. **Deterministic Minor-Unit Math**
   - All money and FX calculations use integer minor units (`amountFils`, `feeFils`, `fxRateScaled`, `payoutPaise`) with zero floating-point arithmetic.
4. **Org-Scoped Private Data & Audit Proof**
   - Sender KYC and beneficiary bank/UPI details live in org-scoped Private Data Collections (`SenderBankPrivateCollection`, `IndiaBankPrivateCollection`, `CorridorPrivateCollection`).
   - Built-in **Ledger Inspector** and **Regulator Audit View** prove zero PII leakage and verify the SHA-256 block hash-chain. The simulation includes a reversible tamper demonstration.

---

## Architecture

See [`docs/architecture.mmd`](docs/architecture.mmd) for the Mermaid diagram:

```mermaid
flowchart LR
  UI["React + Vite + Tailwind UI"] --> API["Express Backend + SSE"]
  API --> AD["FxAdapter / NpciAdapter / ComplianceAdapter (SIMULATED)"]
  API --> LA{"LedgerAdapter (LEDGER_MODE)"}
  LA -->|simulated default| ENG["/engine TypeScript Ledger Engine"]
  LA -->|drunix unconnected stub| GW["DrunixGatewayLedger (@hyperledger/fabric-gateway)"]
  GW -.-> DR["Drunix Peers + /chaincode Go + KeyDB PDC + YugabyteDB"]
```

---

## What Is Real vs Simulated vs Not Yet Connected

| Component | Status | Notes |
|---|---|---|
| State machine rules, org RBAC, minor-unit math, Ed25519 signature checks | **Real logic (TS `/engine` + Go `/chaincode`)** | Both implementations share `shared/test-vectors.json` |
| Go smart contract (`chaincode/`) & `collections_config.json` | **Real Fabric/Drunix Go contract** | Written for `fabric-contract-api-go/v2`; requires Go 1.22+ and a Drunix network to compile/run `go test` |
| TypeScript ledger engine (`engine/`) | **Simulated ledger runtime** | Hash-chained blocks, org-scoped PDC isolation, PII scanner, tamper detection |
| `FxAdapter`, `NpciAdapter`, `ComplianceAdapter` | **SIMULATED** | Explicitly tagged `simulated: true` in API responses and UI badges |
| `DrunixGatewayLedger` (`LEDGER_MODE=drunix`) | **Wired stub (UNCONNECTED)** | Uses `@hyperledger/fabric-gateway` types/config; returns `ERR_DRUNIX_NOT_CONNECTED` until pointed at a live Drunix peer |

---

## Repository Structure

```
/chaincode   Go chaincode (fabric-contract-api-go/v2), PDC collections_config.json, table-driven unit tests
/engine      TypeScript ledger engine mirroring chaincode rules, Ed25519 passports, hash-chained blocks, PDCs
/backend     Express + TypeScript API, LedgerAdapter, Simulated adapters, SSE live stream
/frontend    React + Vite + Tailwind v4 UI with role switcher, consoles, Ledger Inspector, Demo Controls
/shared      shared/test-vectors.json consumed by both /engine and /chaincode tests
/scripts     start-demo.mjs, reset.ts, seed.ts, scenario-runner.ts, deploy-drunix.sh
/docs        architecture.mmd, demo-script.md, drunix-deployment.md
```

---

## Quick Start

### Prerequisites
- **Node.js 20+** and **npm**
- *(Optional, for running `/chaincode` tests or deploying)* **Go 1.22+** and an NPCI Drunix test network

### 1. Install dependencies
```bash
npm install
```

### 2. Run all automated tests & scenario runner
```bash
npm test
npm run scenario
```
*(If Go 1.22+ is installed: `cd chaincode && go test -v ./...`)*

### 3. Launch the one-command demo
```bash
npm run demo
```
- Frontend UI: `http://localhost:5173`
- Backend API: `http://localhost:4000`

### 4. Reset demo data
```bash
npm run reset
```

For the presenter walkthrough, see [`docs/demo-script.md`](docs/demo-script.md).

## Demo Login Accounts

The login screen provides four fictional local prototype accounts:

| Organisation | Username | Password |
|---|---|---|
| Sender Bank | `sender.demo` | `SenderUAE2026!` |
| India Bank | `india.demo` | `IndiaBank2026!` |
| FX Provider | `fx.demo` | `FxDesk2026!` |
| Regulator / Observer | `regulator.demo` | `Regulator2026!` |

The app issues in-memory bearer sessions and derives the acting organisation from the session. The backend ignores caller-supplied organisation headers and body fields. Demo accounts and sessions are intentionally simple and are not production authentication; sessions expire when the backend restarts. Sign out and sign in as another role to inspect its real permissions. The Regulator is read-only. Sender Bank alone can access the separate Demo / Simulation testing controls.

## Role Workspaces and Simulation Limits

Sender Bank can initiate transfers, submit compliance attestations, mark funds in transit, and issue refunds. India Bank can validate beneficiaries, reject or settle eligible payouts, confirm credits, and raise disputes. FX Provider can lock simulated quotes. The Regulator can inspect the audit view and public ledger. State transitions are still validated by the existing ledger state machine; a UI action is never treated as a successful transition until the backend records it.

FX, NPCI validation and payout references are simulated. Login is local demo authentication. The TypeScript ledger is in memory, and there is no live bank, payment rail, FX provider, or Drunix network connection. Do not use real customer or account information in this prototype.

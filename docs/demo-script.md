# RemitBridge — 3-Minute Judge Demo Script

## Setup Before Presenting
Run:
```bash
npm run demo
```
Open `http://localhost:5173` and sign in with `fatima.demo` / `FatimaCustomer2026!`. Note the amber banner explicitly states `SIMULATION MODE - ledger engine mimics Drunix semantics; not a live Drunix network`.

---

## Beat 1 (0:00 – 0:45): Happy Path & Deterministic FX
1. Sign in as **Fatima Al Zahra** and enter `1500` AED. Point out the integer quote (rate, both fees, payout, quote ID, expiry), then submit the request.
2. Sign out and sign in as **Sender Bank**. Accept the request from **Incoming Customer Requests**; the ledger record keeps the customer-confirmed quote.
3. Complete compliance, India Bank validation, FX lock, transit, settlement and credit using each organisation dashboard. The India Bank validation endpoint independently verifies passport issuer, subject, result, Ed25519 signature and expiry.
4. Point to the **Live Timeline**: all 7 transitions (`INITIATED -> COMPLIANCE_CLEARED -> BENEFICIARY_VALIDATED -> FX_LOCKED -> FUNDS_IN_TRANSIT -> SETTLED -> CREDITED`) show acting MSP, tx ID, block number and timestamp.

## Beat 2 (0:45 – 1:25): Enforced State Machine (Illegal Settlement Rejected)
1. Click **Attempt illegal settlement** in Demo Controls.
2. Point out the toast AND the inline red chaincode alert inside the timeline: `ERR_COMPLIANCE_MISSING` — settlement without compliance clearance, beneficiary validation, and a valid FX lock fails deterministically inside the ledger engine/chaincode.

## Beat 3 (1:25 – 2:05): Compliance Passport Reuse (Zero Re-Screening)
1. Click **Reuse passport (2nd tx)**.
2. Open the **Compliance Passport** card: Tariq Al Mansoor's valid Ed25519-signed passport (`PP-TARIQ-001`) is verified cryptographically without repeating KYC/AML checks — showing **"Reused — screening skipped, 4 checks and 14 seconds saved"**.
3. Click **Expire the passport** to advance the simulated ledger clock past expiry and show the card turn `EXPIRED`.

## Beat 4 (2:05 – 2:40): Privacy Proof & Regulator View
1. Click **Ledger Inspector** on any remittance. The view reflects the authenticated organisation; it cannot be switched using a UI selector or request parameter.
2. Sign out and sign in with each role account to inspect its actual access:
   - `SenderBank` sees sender KYC (`SenderBankPrivateCollection`) and `CorridorPrivateCollection`.
   - `IndiaBank` sees beneficiary bank/UPI details (`IndiaBankPrivateCollection`).
   - `FxProvider` and `RegulatorObserver` see **REDACTED** for all PII collections.
3. As **Regulator**, show the immutable event log and the **No PII on Public Ledger** live scan (`0 LEAKS FOUND`).

## Beat 5 (2:40 – 3:00): Fail/Refund & Tamper Detection
1. Click **Fail and refund** to demonstrate an NPCI beneficiary failure transitioning cleanly `REJECTED -> REFUNDED`.
2. Click **Tamper test** to mutate Block #2; show the Metrics Strip and Regulator view flag `TAMPERED` at Block #2.
3. Click **Restore integrity** to restore the saved block and show the hash chain verifying again. **Reset demo** also restores the seeded ledger.

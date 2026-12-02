# Deploying `/chaincode` to NPCI Drunix (`LEDGER_MODE=drunix`)

> Note: `/chaincode` is authored for Hyperledger Fabric / Drunix (`fabric-contract-api-go/v2`) and matches `/engine` via `shared/test-vectors.json`. No live Drunix network is bundled in this standalone workspace.

## Prerequisites
- Running Drunix test network (`drunix-network/`) with Lite Peers, Committing Peers, Stateless Validation Service, and KeyDB transient store enabled.
- Go 1.22+ and Drunix peer CLI binaries.
- Channel `remitbridge-channel` joined by `SenderBankMSP`, `IndiaBankMSP`, `FxProviderMSP`, and `RegulatorObserverMSP`.

## 1. Run Go Chaincode Unit Tests
```bash
cd chaincode
go test -v ./...
```

## 2. Package & Deploy to Drunix
```bash
DRUNIX_NETWORK_DIR=/path/to/drunix/drunix-network ./scripts/deploy-drunix.sh
```
This passes `chaincode/collections_config.json` so `SenderBankPrivateCollection`, `IndiaBankPrivateCollection`, and `CorridorPrivateCollection` store PII exclusively in Drunix's KeyDB transient store and authorized peer private state DBs.

## 3. Switch Backend to Live Drunix Gateway
Set environment variables before starting the backend:
```bash
export LEDGER_MODE=drunix
export DRUNIX_PEER_ENDPOINT=localhost:7051
export DRUNIX_CHANNEL=remitbridge-channel
export DRUNIX_CHAINCODE=remitbridge
export DRUNIX_MSP_ID=SenderBankMSP
export DRUNIX_CERT_PATH=/path/to/signcerts/cert.pem
export DRUNIX_KEY_PATH=/path/to/keystore/priv_sk
export DRUNIX_TLS_CERT_PATH=/path/to/tlsca/cert.pem
```
Complete the `@grpc/grpc-js` TLS connection wiring in `backend/src/adapters/ledgerAdapter.ts` (`DrunixGatewayLedger`) using `@hyperledger/fabric-gateway`.

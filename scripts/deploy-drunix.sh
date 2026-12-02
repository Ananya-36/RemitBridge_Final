#!/usr/bin/env bash
set -euo pipefail

# P2 Deployment Helper for NPCI Drunix Test Network
# Usage:
#   DRUNIX_NETWORK_DIR=/path/to/drunix/drunix-network ./scripts/deploy-drunix.sh

DRUNIX_NETWORK_DIR="${DRUNIX_NETWORK_DIR:-../drunix/drunix-network}"
CHANNEL_NAME="${DRUNIX_CHANNEL:-remitbridge-channel}"
CHAINCODE_NAME="${DRUNIX_CHAINCODE:-remitbridge}"
CHAINCODE_PATH="$(cd "$(dirname "$0")/../chaincode" && pwd)"

if [ ! -d "$DRUNIX_NETWORK_DIR" ]; then
  echo "ERROR: Drunix network directory not found at $DRUNIX_NETWORK_DIR"
  echo "Set DRUNIX_NETWORK_DIR to your local drunix-network/ directory."
  exit 1
fi

echo "=== Packaging and deploying RemitBridge Go chaincode to Drunix ==="
echo "Chaincode Path : $CHAINCODE_PATH"
echo "Channel        : $CHANNEL_NAME"
echo "PDC Config     : $CHAINCODE_PATH/collections_config.json"

pushd "$DRUNIX_NETWORK_DIR" >/dev/null
./network.sh deployCC \
  -c "$CHANNEL_NAME" \
  -ccn "$CHAINCODE_NAME" \
  -ccp "$CHAINCODE_PATH" \
  -ccl go \
  -cccg "$CHAINCODE_PATH/collections_config.json"
popd >/dev/null

echo ""
echo "Next steps to switch backend to live Drunix Gateway:"
echo "  export LEDGER_MODE=drunix"
echo "  export DRUNIX_PEER_ENDPOINT=localhost:7051"
echo "  export DRUNIX_CHANNEL=$CHANNEL_NAME"
echo "  export DRUNIX_CHAINCODE=$CHAINCODE_NAME"
echo "  export DRUNIX_MSP_ID=SenderBankMSP"
echo "  export DRUNIX_CERT_PATH=.../signcerts/cert.pem"
echo "  export DRUNIX_KEY_PATH=.../keystore/priv_sk"
echo "  export DRUNIX_TLS_CERT_PATH=.../tlsca/tlsca.org1.example.com-cert.pem"

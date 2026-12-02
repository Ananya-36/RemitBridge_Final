package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/hyperledger/fabric-chaincode-go/v2/pkg/cid"
	"github.com/hyperledger/fabric-chaincode-go/v2/shim"
	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type mockClientIdentity struct {
	cid.ClientIdentity
	mspID string
}

func (m *mockClientIdentity) GetMSPID() (string, error) {
	return m.mspID, nil
}

type mockKV struct {
	key   string
	value []byte
}

type mockIterator struct {
	shim.StateQueryIteratorInterface
	items []mockKV
	idx   int
}

func (it *mockIterator) HasNext() bool { return it.idx < len(it.items) }
func (it *mockIterator) Close() error  { return nil }
func (it *mockIterator) Next() (*shim.StateQueryResult, error) {
	item := it.items[it.idx]
	it.idx++
	return &shim.StateQueryResult{Key: item.key, Value: item.value}, nil
}

type mockStub struct {
	shim.ChaincodeStubInterface
	state       map[string][]byte
	privateData map[string]map[string][]byte
	transient   map[string][]byte
	events      map[string][]byte
	txCounter   int
	now         time.Time
}

func newMockStub() *mockStub {
	return &mockStub{
		state:       make(map[string][]byte),
		privateData: make(map[string]map[string][]byte),
		transient:   make(map[string][]byte),
		events:      make(map[string][]byte),
		now:         time.UnixMilli(1764600000000),
	}
}

func (s *mockStub) GetState(key string) ([]byte, error) {
	return s.state[key], nil
}

func (s *mockStub) PutState(key string, value []byte) error {
	cp := make([]byte, len(value))
	copy(cp, value)
	s.state[key] = cp
	return nil
}

func (s *mockStub) GetStateByRange(startKey, endKey string) (shim.StateQueryIteratorInterface, error) {
	var keys []string
	for k := range s.state {
		if k >= startKey && k < endKey {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	var items []mockKV
	for _, k := range keys {
		items = append(items, mockKV{key: k, value: s.state[k]})
	}
	return &mockIterator{items: items}, nil
}

func (s *mockStub) PutPrivateData(collection, key string, value []byte) error {
	if s.privateData[collection] == nil {
		s.privateData[collection] = make(map[string][]byte)
	}
	cp := make([]byte, len(value))
	copy(cp, value)
	s.privateData[collection][key] = cp
	return nil
}

func (s *mockStub) GetPrivateData(collection, key string) ([]byte, error) {
	if s.privateData[collection] == nil {
		return nil, nil
	}
	return s.privateData[collection][key], nil
}

func (s *mockStub) GetTransient() (map[string][]byte, error) {
	return s.transient, nil
}

func (s *mockStub) SetEvent(name string, payload []byte) error {
	s.events[name] = payload
	return nil
}

func (s *mockStub) GetTxID() string {
	s.txCounter++
	return fmt.Sprintf("mock-tx-%04d", s.txCounter)
}

func (s *mockStub) GetTxTimestamp() (*timestamppb.Timestamp, error) {
	return timestamppb.New(s.now), nil
}

type mockTxCtx struct {
	contractapi.TransactionContext
	stub *mockStub
	org  string
}

func (c *mockTxCtx) GetStub() shim.ChaincodeStubInterface { return c.stub }
func (c *mockTxCtx) GetClientIdentity() cid.ClientIdentity {
	return &mockClientIdentity{mspID: c.org}
}

type sharedVectors struct {
	MathVectors []struct {
		Name                string `json:"name"`
		AmountFils          int64  `json:"amountFils"`
		FeeFils             int64  `json:"feeFils"`
		FxRateScaled        int64  `json:"fxRateScaled"`
		ExpectedNetFils     int64  `json:"expectedNetFils"`
		ExpectedPayoutPaise int64  `json:"expectedPayoutPaise"`
	} `json:"mathVectors"`
	ValidHappyPath []struct {
		Action        string `json:"action"`
		Org           string `json:"org"`
		ExpectedState string `json:"expectedState"`
	} `json:"validHappyPath"`
	NegativeCases []struct {
		Name              string `json:"name"`
		StartState        string `json:"startState"`
		Action            string `json:"action"`
		Org               string `json:"org"`
		ExpiredFx         bool   `json:"expiredFx"`
		ExpiredPassport   bool   `json:"expiredPassport"`
		TamperedSignature bool   `json:"tamperedSignature"`
		ExpectedError     string `json:"expectedError"`
	} `json:"negativeCases"`
}

func loadSharedVectors(t *testing.T) sharedVectors {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "shared", "test-vectors.json"))
	if err != nil {
		t.Fatalf("failed reading shared/test-vectors.json: %v", err)
	}
	var v sharedVectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("failed parsing shared/test-vectors.json: %v", err)
	}
	return v
}

func deterministicKeypair(seed string) (ed25519.PublicKey, ed25519.PrivateKey) {
	h := sha256.Sum256([]byte("remitbridge:" + seed))
	priv := ed25519.NewKeyFromSeed(h[:])
	return priv.Public().(ed25519.PublicKey), priv
}

func signTestPassport(
	t *testing.T,
	priv ed25519.PrivateKey,
	passportID, senderHash string,
	issuedAt, expiresAt int64,
	tamper bool,
) string {
	t.Helper()
	kycSum := sha256.Sum256([]byte("kyc-dossier"))
	p := CompliancePassport{
		PassportID:        passportID,
		SenderSubjectHash: senderHash,
		IssuerOrg:         OrgSenderBank,
		Result:            "PASS",
		RiskTier:          "LOW",
		IssuedAt:          issuedAt,
		ExpiresAt:         expiresAt,
		PayloadHash:       hex.EncodeToString(kycSum[:]),
	}
	msg := strings.Join([]string{
		p.PassportID, p.SenderSubjectHash, p.IssuerOrg, p.Result, p.RiskTier,
		strconv.FormatInt(p.IssuedAt, 10), strconv.FormatInt(p.ExpiresAt, 10), p.PayloadHash,
	}, "|")
	sig := ed25519.Sign(priv, []byte(msg))
	if tamper {
		sig[0] ^= 0xff
	}
	p.Signature = base64.StdEncoding.EncodeToString(sig)
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatalf("marshal passport: %v", err)
	}
	return string(b)
}

func TestSharedMathVectors(t *testing.T) {
	v := loadSharedVectors(t)
	for _, mv := range v.MathVectors {
		t.Run(mv.Name, func(t *testing.T) {
			net, payout, err := ComputePayoutPaise(mv.AmountFils, mv.FeeFils, mv.FxRateScaled)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if net != mv.ExpectedNetFils || payout != mv.ExpectedPayoutPaise {
				t.Fatalf("got (%d, %d), want (%d, %d)", net, payout, mv.ExpectedNetFils, mv.ExpectedPayoutPaise)
			}
		})
	}
}

func setupContractAndKeys(t *testing.T) (*RemitBridgeContract, *mockStub, ed25519.PrivateKey) {
	t.Helper()
	c := NewRemitBridgeContract()
	stub := newMockStub()
	pub, priv := deterministicKeypair("SenderBankMSP-v1")
	ctx := &mockTxCtx{stub: stub, org: OrgSenderBank}
	if err := c.RegisterOrgPublicKey(ctx, OrgSenderBank, base64.StdEncoding.EncodeToString(pub)); err != nil {
		t.Fatalf("register key: %v", err)
	}
	return c, stub, priv
}

func advanceRemittanceTo(
	t *testing.T,
	c *RemitBridgeContract,
	stub *mockStub,
	priv ed25519.PrivateKey,
	remID, targetState string,
	expiredFx bool,
) {
	t.Helper()
	senderHash := "sender-hash-1"
	benHash := "ben-hash-1"
	nowMs := stub.now.UnixMilli()

	stub.transient = map[string][]byte{
		"senderPrivate":      []byte(`{"senderName":"Tariq Al Mansoor","emiratesId":"784-1990-1234567-1"}`),
		"beneficiaryPrivate": []byte(`{"beneficiaryName":"Ananya Sharma","ifscCode":"HDFC0001234"}`),
	}
	_, err := c.CreateRemittance(&mockTxCtx{stub: stub, org: OrgSenderBank}, remID, senderHash, benHash, 100000, 1500, 228500, "")
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	stub.transient = map[string][]byte{}
	if targetState == StateInitiated {
		return
	}

	ppJSON := signTestPassport(t, priv, "PP-"+remID, senderHash, nowMs-1000, nowMs+86400000, false)
	if _, err := c.SubmitComplianceAttestation(&mockTxCtx{stub: stub, org: OrgSenderBank}, remID, ppJSON, ""); err != nil {
		t.Fatalf("attest: %v", err)
	}
	if targetState == StateComplianceCleared {
		return
	}

	if _, err := c.ValidateBeneficiary(&mockTxCtx{stub: stub, org: OrgIndiaBank}, remID, "NPCI-VAL-1", true, ""); err != nil {
		t.Fatalf("validate: %v", err)
	}
	if targetState == StateBeneficiaryValidated {
		return
	}

	if _, err := c.LockFXRate(&mockTxCtx{stub: stub, org: OrgFxProvider}, remID, "FXQ-1", 228500, 1500, nowMs+60000); err != nil {
		t.Fatalf("lock fx: %v", err)
	}
	if targetState == StateFxLocked {
		if expiredFx {
			stub.now = stub.now.Add(2 * time.Minute)
		}
		return
	}

	if _, err := c.MarkFundsInTransit(&mockTxCtx{stub: stub, org: OrgSenderBank}, remID, "NOSTRO-1"); err != nil {
		t.Fatalf("transit: %v", err)
	}
	if targetState == StateFundsInTransit {
		if expiredFx {
			stub.now = stub.now.Add(2 * time.Minute)
		}
		return
	}

	if _, err := c.SettleRemittance(&mockTxCtx{stub: stub, org: OrgIndiaBank}, remID, "SETTLE-1"); err != nil {
		t.Fatalf("settle: %v", err)
	}
	if targetState == StateSettled {
		return
	}

	if _, err := c.CreditBeneficiary(&mockTxCtx{stub: stub, org: OrgIndiaBank}, remID, "IMPS-1"); err != nil {
		t.Fatalf("credit: %v", err)
	}
}

func TestSharedHappyAndNegativeVectors(t *testing.T) {
	v := loadSharedVectors(t)

	t.Run("happy_path", func(t *testing.T) {
		c, stub, priv := setupContractAndKeys(t)
		remID := "REM-GO-HAPPY"
		senderHash := "sender-hash-1"
		nowMs := stub.now.UnixMilli()
		for _, step := range v.ValidHappyPath {
			ctx := &mockTxCtx{stub: stub, org: step.Org}
			var rec *RemittanceRecord
			var err error
			switch step.Action {
			case "CreateRemittance":
				rec, err = c.CreateRemittance(ctx, remID, senderHash, "ben-1", 100000, 1500, 228500, "privhash")
			case "SubmitComplianceAttestation":
				pp := signTestPassport(t, priv, "PP-HAPPY", senderHash, nowMs-1000, nowMs+86400000, false)
				rec, err = c.SubmitComplianceAttestation(ctx, remID, pp, "")
			case "ValidateBeneficiary":
				rec, err = c.ValidateBeneficiary(ctx, remID, "NPCI-1", true, "")
			case "LockFXRate":
				rec, err = c.LockFXRate(ctx, remID, "FXQ-1", 228500, 1500, nowMs+60000)
			case "MarkFundsInTransit":
				rec, err = c.MarkFundsInTransit(ctx, remID, "NOSTRO-1")
			case "SettleRemittance":
				rec, err = c.SettleRemittance(ctx, remID, "SETTLE-1")
			case "CreditBeneficiary":
				rec, err = c.CreditBeneficiary(ctx, remID, "IMPS-1")
			}
			if err != nil {
				t.Fatalf("step %s failed: %v", step.Action, err)
			}
			if rec.State != step.ExpectedState {
				t.Fatalf("step %s state=%s want %s", step.Action, rec.State, step.ExpectedState)
			}
		}
	})

	for _, nc := range v.NegativeCases {
		t.Run(nc.Name, func(t *testing.T) {
			c, stub, priv := setupContractAndKeys(t)
			remID := "REM-GO-" + nc.Name
			if nc.StartState != "NONE" {
				advanceRemittanceTo(t, c, stub, priv, remID, nc.StartState, nc.ExpiredFx)
			}
			nowMs := stub.now.UnixMilli()
			ctx := &mockTxCtx{stub: stub, org: nc.Org}
			var err error
			switch nc.Action {
			case "CreateRemittance":
				_, err = c.CreateRemittance(ctx, remID, "sender-hash-1", "ben-1", 100000, 1500, 228500, "privhash")
			case "SubmitComplianceAttestation":
				exp := nowMs + 86400000
				if nc.ExpiredPassport {
					exp = nowMs - 60000
				}
				pp := signTestPassport(t, priv, "PP-NEG", "sender-hash-1", nowMs-120000, exp, nc.TamperedSignature)
				_, err = c.SubmitComplianceAttestation(ctx, remID, pp, "")
			case "ValidateBeneficiary":
				_, err = c.ValidateBeneficiary(ctx, remID, "NPCI-1", true, "")
			case "LockFXRate":
				_, err = c.LockFXRate(ctx, remID, "FXQ-1", 228500, 1500, nowMs+60000)
			case "MarkFundsInTransit":
				_, err = c.MarkFundsInTransit(ctx, remID, "NOSTRO-1")
			case "SettleRemittance":
				_, err = c.SettleRemittance(ctx, remID, "SETTLE-1")
			case "CreditBeneficiary":
				_, err = c.CreditBeneficiary(ctx, remID, "IMPS-1")
			case "RefundRemittance":
				_, err = c.RefundRemittance(ctx, remID, "REFUND-1")
			}
			if err == nil || !strings.HasPrefix(err.Error(), nc.ExpectedError) {
				t.Fatalf("got err=%v, want prefix %s", err, nc.ExpectedError)
			}
		})
	}
}

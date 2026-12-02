package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const (
	collectionSenderPrivate   = "SenderBankPrivateCollection"
	collectionIndiaPrivate    = "IndiaBankPrivateCollection"
	collectionCorridorPrivate = "CorridorPrivateCollection"

	remittanceKeyPrefix = "REMIT:"
	passportKeyPrefix   = "PASSPORT:"
	subjectKeyPrefix    = "SUBJECT_PP:"
	orgKeyPrefix        = "ORGKEY:"
)

// RemitBridgeContract implements the UAE -> India remittance coordination state machine
// and Compliance Passport verification for NPCI Drunix.
type RemitBridgeContract struct {
	contractapi.Contract
}

func NewRemitBridgeContract() *RemitBridgeContract {
	return &RemitBridgeContract{}
}

var allowedTransitions = map[string][]string{
	StateInitiated:            {StateComplianceCleared, StateRejected},
	StateComplianceCleared:    {StateBeneficiaryValidated, StateRejected},
	StateBeneficiaryValidated: {StateFxLocked, StateRejected},
	StateFxLocked:             {StateFundsInTransit, StateRejected},
	StateFundsInTransit:       {StateSettled, StateRefunded},
	StateSettled:              {StateCredited, StateRefunded},
	StateCredited:             {},
	StateRejected:             {StateRefunded},
	StateRefunded:             {},
}

var actionAllowedOrgs = map[string][]string{
	"CreateRemittance":            {OrgSenderBank},
	"SubmitComplianceAttestation": {OrgSenderBank},
	"ValidateBeneficiary":         {OrgIndiaBank},
	"LockFXRate":                  {OrgFxProvider},
	"MarkFundsInTransit":          {OrgSenderBank},
	"SettleRemittance":            {OrgIndiaBank},
	"CreditBeneficiary":           {OrgIndiaBank},
	"RejectRemittance":            {OrgSenderBank, OrgIndiaBank},
	"RaiseDispute":                {OrgSenderBank, OrgIndiaBank},
	"RefundRemittance":            {OrgSenderBank},
}

// ComputePayoutPaise performs deterministic integer arithmetic in minor units.
// amountFils and feeFils are AED fils (1 AED = 100 fils).
// fxRateScaled is INR per AED * 10000 (e.g. 228500 = 22.8500 INR/AED).
func ComputePayoutPaise(amountFils, feeFils, fxRateScaled int64) (int64, int64, error) {
	if amountFils <= 0 {
		return 0, 0, codeError(ErrInvalidAmount, "amountFils must be a positive integer")
	}
	if feeFils < 0 || feeFils >= amountFils {
		return 0, 0, codeError(ErrInvalidAmount, "feeFils must be non-negative and less than amountFils")
	}
	if fxRateScaled <= 0 {
		return 0, 0, codeError(ErrInvalidAmount, "fxRateScaled must be a positive integer")
	}
	netAedFils := amountFils - feeFils
	payoutPaise := (netAedFils * fxRateScaled) / 10000
	if payoutPaise <= 0 {
		return 0, 0, codeError(ErrInvalidAmount, "computed payoutPaise must be positive")
	}
	return netAedFils, payoutPaise, nil
}

func assertAuthorizedOrg(ctx contractapi.TransactionContextInterface, action string) (string, error) {
	mspID, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return "", codeError(ErrWrongOrg, fmt.Sprintf("unable to resolve client MSP ID: %v", err))
	}
	allowed := actionAllowedOrgs[action]
	for _, org := range allowed {
		if org == mspID {
			return mspID, nil
		}
	}
	return "", codeError(ErrWrongOrg, fmt.Sprintf("org %s is not authorized for %s", mspID, action))
}

func txTimestampMs(ctx contractapi.TransactionContextInterface) (int64, error) {
	ts, err := ctx.GetStub().GetTxTimestamp()
	if err != nil {
		return 0, err
	}
	return ts.AsTime().UnixMilli(), nil
}

func assertValidTransition(rec *RemittanceRecord, targetState, action string, nowMs int64) error {
	if rec.State == StateCredited && (targetState == StateCredited || targetState == StateRefunded) {
		return codeError(ErrAlreadyCredited, fmt.Sprintf("remittance %s is already CREDITED", rec.RemittanceID))
	}

	if action == "SettleRemittance" || action == "CreditBeneficiary" {
		if rec.State == StateInitiated || rec.CompliancePassportID == "" {
			return codeError(ErrComplianceMissing, fmt.Sprintf("cannot %s without compliance clearance", action))
		}
		if rec.State == StateComplianceCleared || rec.BeneficiaryValidationRef == "" {
			return codeError(ErrBeneficiaryNotValidated, fmt.Sprintf("cannot %s without beneficiary validation", action))
		}
		if rec.State == StateBeneficiaryValidated || rec.FxQuoteID == "" || rec.FxLockExpiresAt == 0 {
			return codeError(ErrFxLockMissing, fmt.Sprintf("cannot %s without locked FX rate", action))
		}
	}

	if action == "LockFXRate" {
		if rec.State == StateInitiated {
			return codeError(ErrComplianceMissing, "cannot lock FX before compliance clearance")
		}
		if rec.State == StateComplianceCleared {
			return codeError(ErrBeneficiaryNotValidated, "cannot lock FX before beneficiary validation")
		}
	}

	if action == "MarkFundsInTransit" && rec.State == StateBeneficiaryValidated {
		return codeError(ErrFxLockMissing, "cannot mark funds in transit without an FX lock")
	}

	allowed := false
	for _, s := range allowedTransitions[rec.State] {
		if s == targetState {
			allowed = true
			break
		}
	}
	if !allowed {
		return codeError(ErrInvalidTransition, fmt.Sprintf("transition %s -> %s via %s is not allowed", rec.State, targetState, action))
	}

	if action == "MarkFundsInTransit" || action == "SettleRemittance" {
		if rec.FxLockExpiresAt == 0 || nowMs > rec.FxLockExpiresAt {
			return codeError(ErrFxLockExpired, fmt.Sprintf("FX lock expired at %d (now %d)", rec.FxLockExpiresAt, nowMs))
		}
	}

	if action == "RefundRemittance" && rec.State == StateSettled && !rec.Disputed {
		return codeError(ErrInvalidTransition, "cannot refund SETTLED remittance without an open dispute")
	}

	return nil
}

// RegisterOrgPublicKey registers an issuing org's Ed25519 public key (base64) for Compliance Passport checks.
func (c *RemitBridgeContract) RegisterOrgPublicKey(
	ctx contractapi.TransactionContextInterface,
	orgMSP string,
	publicKeyBase64 string,
) error {
	callerMSP, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return codeError(ErrWrongOrg, err.Error())
	}
	if callerMSP == OrgRegulatorObserver {
		return codeError(ErrWrongOrg, "RegulatorObserverMSP is read-only")
	}
	raw, err := base64.StdEncoding.DecodeString(publicKeyBase64)
	if err != nil || len(raw) != ed25519.PublicKeySize {
		return codeError(ErrInvalidInput, "invalid Ed25519 public key")
	}
	return ctx.GetStub().PutState(orgKeyPrefix+orgMSP, []byte(publicKeyBase64))
}

func verifyPassportEd25519(p *CompliancePassport, publicKeyBase64 string) bool {
	pubBytes, err := base64.StdEncoding.DecodeString(publicKeyBase64)
	if err != nil || len(pubBytes) != ed25519.PublicKeySize {
		return false
	}
	sigBytes, err := base64.StdEncoding.DecodeString(p.Signature)
	if err != nil || len(sigBytes) != ed25519.SignatureSize {
		return false
	}
	payload := strings.Join([]string{
		p.PassportID,
		p.SenderSubjectHash,
		p.IssuerOrg,
		p.Result,
		p.RiskTier,
		strconv.FormatInt(p.IssuedAt, 10),
		strconv.FormatInt(p.ExpiresAt, 10),
		p.PayloadHash,
	}, "|")
	return ed25519.Verify(ed25519.PublicKey(pubBytes), []byte(payload), sigBytes)
}

func (c *RemitBridgeContract) getRemittance(ctx contractapi.TransactionContextInterface, remittanceID string) (*RemittanceRecord, error) {
	raw, err := ctx.GetStub().GetState(remittanceKeyPrefix + remittanceID)
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, codeError(ErrNotFound, fmt.Sprintf("remittance %s does not exist", remittanceID))
	}
	var rec RemittanceRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return nil, err
	}
	return &rec, nil
}

func (c *RemitBridgeContract) saveRemittance(ctx contractapi.TransactionContextInterface, rec *RemittanceRecord) error {
	raw, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	return ctx.GetStub().PutState(remittanceKeyPrefix+rec.RemittanceID, raw)
}

func emitEvent(ctx contractapi.TransactionContextInterface, eventName string, payload any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return ctx.GetStub().SetEvent(eventName, raw)
}

// CreateRemittance initiates a remittance. Personal data MUST be passed in transient fields and
// is persisted exclusively in Drunix Private Data Collections (KeyDB transient store), never public state.
func (c *RemitBridgeContract) CreateRemittance(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	senderSubjectHash string,
	beneficiaryHash string,
	amountFils int64,
	feeFils int64,
	fxRateScaled int64,
	privateDataHash string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "CreateRemittance")
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(remittanceID) == "" || strings.TrimSpace(senderSubjectHash) == "" || strings.TrimSpace(beneficiaryHash) == "" {
		return nil, codeError(ErrInvalidInput, "remittanceId, senderSubjectHash, and beneficiaryHash are required")
	}

	existing, err := ctx.GetStub().GetState(remittanceKeyPrefix + remittanceID)
	if err != nil {
		return nil, err
	}
	if len(existing) > 0 {
		return nil, codeError(ErrAlreadyExists, fmt.Sprintf("remittance %s already exists", remittanceID))
	}

	netFils, payoutPaise, err := ComputePayoutPaise(amountFils, feeFils, fxRateScaled)
	if err != nil {
		return nil, err
	}

	transient, err := ctx.GetStub().GetTransient()
	if err != nil {
		return nil, err
	}

	computedHash := privateDataHash
	if senderPriv, ok := transient["senderPrivate"]; ok && len(senderPriv) > 0 {
		if err := ctx.GetStub().PutPrivateData(collectionSenderPrivate, remittanceID, senderPriv); err != nil {
			return nil, err
		}
		h := sha256.Sum256(senderPriv)
		if benPriv, okBen := transient["beneficiaryPrivate"]; okBen && len(benPriv) > 0 {
			if err := ctx.GetStub().PutPrivateData(collectionIndiaPrivate, remittanceID, benPriv); err != nil {
				return nil, err
			}
			hb := sha256.Sum256(benPriv)
			corridorPayload := fmt.Sprintf(`{"remittanceId":%q,"senderSubjectHash":%q,"beneficiaryHash":%q,"senderRecordHash":%q,"beneficiaryRecordHash":%q}`,
				remittanceID, senderSubjectHash, beneficiaryHash, hex.EncodeToString(h[:]), hex.EncodeToString(hb[:]))
			if err := ctx.GetStub().PutPrivateData(collectionCorridorPrivate, remittanceID, []byte(corridorPayload)); err != nil {
				return nil, err
			}
			hc := sha256.Sum256([]byte(corridorPayload))
			computedHash = hex.EncodeToString(hc[:])
		} else {
			computedHash = hex.EncodeToString(h[:])
		}
	} else if strings.TrimSpace(computedHash) == "" {
		return nil, codeError(ErrPrivateDataMissing, "transient private data or privateDataHash is required")
	}

	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	txID := ctx.GetStub().GetTxID()

	rec := &RemittanceRecord{
		RemittanceID:      remittanceID,
		Corridor:          "AED_INR",
		SenderOrg:         OrgSenderBank,
		BeneficiaryOrg:    OrgIndiaBank,
		SenderSubjectHash: senderSubjectHash,
		BeneficiaryHash:   beneficiaryHash,
		PrivateDataHash:   computedHash,
		AmountFils:        amountFils,
		FeeFils:           feeFils,
		NetAedFils:        netFils,
		FxRateScaled:      fxRateScaled,
		PayoutPaise:       payoutPaise,
		State:             StateInitiated,
		CreatedAt:         nowMs,
		UpdatedAt:         nowMs,
		History: []TimelineEntry{
			{
				Step:      1,
				Action:    "CreateRemittance",
				FromState: "NONE",
				ToState:   StateInitiated,
				ActorOrg:  callerMSP,
				TxID:      txID,
				Timestamp: nowMs,
				Note:      "Remittance initiated; PII stored in Private Data Collections",
			},
		},
	}

	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	if err := emitEvent(ctx, "RemittanceInitiated", map[string]any{
		"remittanceId":    rec.RemittanceID,
		"amountFils":      rec.AmountFils,
		"payoutPaise":     rec.PayoutPaise,
		"privateDataHash": rec.PrivateDataHash,
	}); err != nil {
		return nil, err
	}
	return rec, nil
}

// SubmitComplianceAttestation verifies an Ed25519-signed Compliance Passport (fresh or reused).
// Pass passportJSON for a fresh attestation, or reusePassportID to reuse an existing passport on-chain.
func (c *RemitBridgeContract) SubmitComplianceAttestation(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	passportJSON string,
	reusePassportID string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "SubmitComplianceAttestation")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	var passport CompliancePassport
	mode := "FRESH_ATTESTATION"

	if strings.TrimSpace(reusePassportID) != "" {
		mode = "PASSPORT_REUSED"
		raw, err := ctx.GetStub().GetState(passportKeyPrefix + reusePassportID)
		if err != nil {
			return nil, err
		}
		if len(raw) == 0 {
			return nil, codeError(ErrPassportNotFound, fmt.Sprintf("passport %s not found", reusePassportID))
		}
		if err := json.Unmarshal(raw, &passport); err != nil {
			return nil, err
		}
	} else if strings.TrimSpace(passportJSON) != "" {
		if err := json.Unmarshal([]byte(passportJSON), &passport); err != nil {
			return nil, codeError(ErrInvalidInput, fmt.Sprintf("invalid passport JSON: %v", err))
		}
	} else {
		latestID, err := ctx.GetStub().GetState(subjectKeyPrefix + rec.SenderSubjectHash)
		if err != nil {
			return nil, err
		}
		if len(latestID) == 0 {
			return nil, codeError(ErrPassportNotFound, "no compliance passport supplied or cached for sender")
		}
		mode = "PASSPORT_REUSED"
		raw, err := ctx.GetStub().GetState(passportKeyPrefix + string(latestID))
		if err != nil || len(raw) == 0 {
			return nil, codeError(ErrPassportNotFound, "cached compliance passport missing")
		}
		if err := json.Unmarshal(raw, &passport); err != nil {
			return nil, err
		}
	}

	if passport.SenderSubjectHash != rec.SenderSubjectHash {
		return nil, codeError(ErrPassportSubjectMismatch, "passport senderSubjectHash does not match remittance")
	}
	if passport.IssuerOrg != OrgSenderBank {
		return nil, codeError(ErrPassportIssuerUnauthorized, "only Sender Bank may issue this corridor's Compliance Passport")
	}

	pubKeyRaw, err := ctx.GetStub().GetState(orgKeyPrefix + passport.IssuerOrg)
	if err != nil {
		return nil, err
	}
	if len(pubKeyRaw) == 0 || !verifyPassportEd25519(&passport, string(pubKeyRaw)) {
		return nil, codeError(ErrPassportInvalidSig, fmt.Sprintf("Ed25519 signature invalid for passport %s", passport.PassportID))
	}

	if passport.ExpiresAt <= nowMs {
		return nil, codeError(ErrPassportExpired, fmt.Sprintf("passport %s expired at %d", passport.PassportID, passport.ExpiresAt))
	}

	targetState := StateComplianceCleared
	if passport.Result != "PASS" {
		targetState = StateRejected
	}
	if err := assertValidTransition(rec, targetState, "SubmitComplianceAttestation", nowMs); err != nil {
		return nil, err
	}

	if mode == "PASSPORT_REUSED" {
		passport.ReuseCount++
		rec.ChecksSaved = 4
		rec.SecondsSaved = 14
	} else {
		rec.ChecksSaved = 0
		rec.SecondsSaved = 0
		if passport.Result == "PASS" {
			if err := ctx.GetStub().PutState(subjectKeyPrefix+rec.SenderSubjectHash, []byte(passport.PassportID)); err != nil {
				return nil, err
			}
		}
	}

	ppBytes, err := json.Marshal(passport)
	if err != nil {
		return nil, err
	}
	if err := ctx.GetStub().PutState(passportKeyPrefix+passport.PassportID, ppBytes); err != nil {
		return nil, err
	}

	txID := ctx.GetStub().GetTxID()
	fromState := rec.State
	rec.State = targetState
	rec.CompliancePassportID = passport.PassportID
	rec.ComplianceMode = mode
	rec.RiskTier = passport.RiskTier
	rec.UpdatedAt = nowMs
	if targetState == StateRejected {
		rec.RejectionReason = "AML/KYC screening returned FAIL"
	}
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "SubmitComplianceAttestation",
		FromState: fromState,
		ToState:   targetState,
		ActorOrg:  callerMSP,
		TxID:      txID,
		Timestamp: nowMs,
	})

	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	eventName := "ComplianceCleared"
	if targetState == StateRejected {
		eventName = "ComplianceRejected"
	}
	if err := emitEvent(ctx, eventName, map[string]any{
		"remittanceId": rec.RemittanceID,
		"passportId":   passport.PassportID,
		"mode":         mode,
		"checksSaved":  rec.ChecksSaved,
	}); err != nil {
		return nil, err
	}
	return rec, nil
}

func (c *RemitBridgeContract) ValidateBeneficiary(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	validationRef string,
	valid bool,
	rejectionReason string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "ValidateBeneficiary")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(rec.CompliancePassportID) == "" {
		return nil, codeError(ErrComplianceMissing, "India Bank requires a Compliance Passport before beneficiary validation")
	}
	passportRaw, err := ctx.GetStub().GetState(passportKeyPrefix + rec.CompliancePassportID)
	if err != nil { return nil, err }
	if len(passportRaw) == 0 { return nil, codeError(ErrPassportNotFound, "Compliance Passport is unavailable to India Bank") }
	var passport CompliancePassport
	if err := json.Unmarshal(passportRaw, &passport); err != nil { return nil, err }
	if passport.IssuerOrg != OrgSenderBank { return nil, codeError(ErrPassportIssuerUnauthorized, "India Bank only accepts a passport issued by Sender Bank") }
	if passport.SenderSubjectHash != rec.SenderSubjectHash { return nil, codeError(ErrPassportSubjectMismatch, "India Bank passport subject does not match remittance") }
	if passport.Result != "PASS" { return nil, codeError(ErrComplianceMissing, "India Bank rejected a failed compliance attestation") }
	pubKeyRaw, err := ctx.GetStub().GetState(orgKeyPrefix + OrgSenderBank)
	if err != nil { return nil, err }
	if len(pubKeyRaw) == 0 || !verifyPassportEd25519(&passport, string(pubKeyRaw)) { return nil, codeError(ErrPassportInvalidSig, "India Bank independently rejected the passport signature") }
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if passport.ExpiresAt <= nowMs { return nil, codeError(ErrPassportExpired, fmt.Sprintf("passport %s expired at %d", passport.PassportID, passport.ExpiresAt)) }
	targetState := StateBeneficiaryValidated
	if !valid {
		targetState = StateRejected
	}
	if err := assertValidTransition(rec, targetState, "ValidateBeneficiary", nowMs); err != nil {
		return nil, err
	}

	fromState := rec.State
	rec.State = targetState
	rec.UpdatedAt = nowMs
	if valid {
		rec.BeneficiaryValidationRef = validationRef
	} else {
		if rejectionReason == "" {
			rejectionReason = "Beneficiary account validation failed"
		}
		rec.RejectionReason = rejectionReason
	}
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "ValidateBeneficiary",
		FromState: fromState,
		ToState:   targetState,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	eventName := "BeneficiaryValidated"
	if !valid {
		eventName = "BeneficiaryRejected"
	}
	_ = emitEvent(ctx, eventName, map[string]any{"remittanceId": rec.RemittanceID, "validationRef": validationRef})
	return rec, nil
}

func (c *RemitBridgeContract) LockFXRate(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	fxQuoteID string,
	fxRateScaled int64,
	feeFils int64,
	fxLockExpiresAt int64,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "LockFXRate")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if err := assertValidTransition(rec, StateFxLocked, "LockFXRate", nowMs); err != nil {
		return nil, err
	}
	if strings.TrimSpace(fxQuoteID) == "" {
		return nil, codeError(ErrInvalidInput, "fxQuoteId is required")
	}
	if fxLockExpiresAt <= nowMs {
		return nil, codeError(ErrFxLockExpired, "FX lock expiry must be in the future")
	}
	if rec.OfferedFxQuoteID != "" {
		if rec.OfferedFxQuoteExpiresAt <= nowMs {
			return nil, codeError(ErrFxQuoteExpired, "customer-accepted FX quote has expired")
		}
		if fxQuoteID != rec.OfferedFxQuoteID || fxRateScaled != rec.FxRateScaled || feeFils != rec.FeeFils || fxLockExpiresAt != rec.OfferedFxQuoteExpiresAt {
			return nil, codeError(ErrFxQuoteMismatch, "FX lock must match the customer-accepted quote ID, rate, fee, and expiry")
		}
	}
	netFils, payoutPaise, err := ComputePayoutPaise(rec.AmountFils, feeFils, fxRateScaled)
	if err != nil {
		return nil, err
	}

	fromState := rec.State
	rec.State = StateFxLocked
	rec.FxQuoteID = fxQuoteID
	rec.FeeFils = feeFils
	rec.NetAedFils = netFils
	rec.FxRateScaled = fxRateScaled
	rec.PayoutPaise = payoutPaise
	rec.FxLockExpiresAt = fxLockExpiresAt
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "LockFXRate",
		FromState: fromState,
		ToState:   StateFxLocked,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "FXRateLocked", map[string]any{"remittanceId": rec.RemittanceID, "fxQuoteId": fxQuoteID, "payoutPaise": payoutPaise})
	return rec, nil
}

func (c *RemitBridgeContract) MarkFundsInTransit(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	transitRef string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "MarkFundsInTransit")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if err := assertValidTransition(rec, StateFundsInTransit, "MarkFundsInTransit", nowMs); err != nil {
		return nil, err
	}
	fromState := rec.State
	rec.State = StateFundsInTransit
	rec.TransitRef = transitRef
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "MarkFundsInTransit",
		FromState: fromState,
		ToState:   StateFundsInTransit,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "FundsInTransit", map[string]any{"remittanceId": rec.RemittanceID, "transitRef": transitRef})
	return rec, nil
}

func (c *RemitBridgeContract) SettleRemittance(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	settlementRef string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "SettleRemittance")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if err := assertValidTransition(rec, StateSettled, "SettleRemittance", nowMs); err != nil {
		return nil, err
	}
	fromState := rec.State
	rec.State = StateSettled
	rec.SettlementRef = settlementRef
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "SettleRemittance",
		FromState: fromState,
		ToState:   StateSettled,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "RemittanceSettled", map[string]any{"remittanceId": rec.RemittanceID, "settlementRef": settlementRef})
	return rec, nil
}

func (c *RemitBridgeContract) CreditBeneficiary(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	creditRef string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "CreditBeneficiary")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if err := assertValidTransition(rec, StateCredited, "CreditBeneficiary", nowMs); err != nil {
		return nil, err
	}
	fromState := rec.State
	rec.State = StateCredited
	rec.CreditRef = creditRef
	rec.CreditedAt = nowMs
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "CreditBeneficiary",
		FromState: fromState,
		ToState:   StateCredited,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "BeneficiaryCredited", map[string]any{"remittanceId": rec.RemittanceID, "creditRef": creditRef})
	return rec, nil
}

func (c *RemitBridgeContract) RejectRemittance(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	reason string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "RejectRemittance")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if err := assertValidTransition(rec, StateRejected, "RejectRemittance", nowMs); err != nil {
		return nil, err
	}
	fromState := rec.State
	rec.State = StateRejected
	rec.RejectionReason = reason
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "RejectRemittance",
		FromState: fromState,
		ToState:   StateRejected,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
		Note:      reason,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "RemittanceRejected", map[string]any{"remittanceId": rec.RemittanceID, "reason": reason})
	return rec, nil
}

func (c *RemitBridgeContract) RaiseDispute(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	reason string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "RaiseDispute")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	if rec.State != StateFundsInTransit && rec.State != StateSettled && rec.State != StateRejected {
		return nil, codeError(ErrInvalidTransition, fmt.Sprintf("cannot raise dispute in state %s", rec.State))
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	rec.Disputed = true
	rec.DisputeReason = reason
	rec.DisputeRaisedBy = callerMSP
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "RaiseDispute",
		FromState: rec.State,
		ToState:   rec.State,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
		Note:      reason,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "DisputeRaised", map[string]any{"remittanceId": rec.RemittanceID, "reason": reason})
	return rec, nil
}

func (c *RemitBridgeContract) RefundRemittance(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
	refundRef string,
) (*RemittanceRecord, error) {
	callerMSP, err := assertAuthorizedOrg(ctx, "RefundRemittance")
	if err != nil {
		return nil, err
	}
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	nowMs, err := txTimestampMs(ctx)
	if err != nil {
		return nil, err
	}
	if err := assertValidTransition(rec, StateRefunded, "RefundRemittance", nowMs); err != nil {
		return nil, err
	}
	fromState := rec.State
	rec.State = StateRefunded
	rec.RefundRef = refundRef
	rec.UpdatedAt = nowMs
	rec.History = append(rec.History, TimelineEntry{
		Step:      len(rec.History) + 1,
		Action:    "RefundRemittance",
		FromState: fromState,
		ToState:   StateRefunded,
		ActorOrg:  callerMSP,
		TxID:      ctx.GetStub().GetTxID(),
		Timestamp: nowMs,
	})
	if err := c.saveRemittance(ctx, rec); err != nil {
		return nil, err
	}
	_ = emitEvent(ctx, "RemittanceRefunded", map[string]any{"remittanceId": rec.RemittanceID, "refundRef": refundRef})
	return rec, nil
}

func (c *RemitBridgeContract) QueryRemittance(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
) (*RemittanceRecord, error) {
	return c.getRemittance(ctx, remittanceID)
}

func (c *RemitBridgeContract) GetRemittanceHistory(
	ctx contractapi.TransactionContextInterface,
	remittanceID string,
) ([]TimelineEntry, error) {
	rec, err := c.getRemittance(ctx, remittanceID)
	if err != nil {
		return nil, err
	}
	return rec.History, nil
}

func (c *RemitBridgeContract) ListRemittances(
	ctx contractapi.TransactionContextInterface,
) ([]*RemittanceRecord, error) {
	iter, err := ctx.GetStub().GetStateByRange(remittanceKeyPrefix, remittanceKeyPrefix+"~")
	if err != nil {
		return nil, err
	}
	defer iter.Close()

	var out []*RemittanceRecord
	for iter.HasNext() {
		kv, err := iter.Next()
		if err != nil {
			return nil, err
		}
		var rec RemittanceRecord
		if err := json.Unmarshal(kv.Value, &rec); err != nil {
			return nil, err
		}
		out = append(out, &rec)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt > out[j].CreatedAt
	})
	return out, nil
}

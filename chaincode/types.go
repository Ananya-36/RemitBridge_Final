package main

import "fmt"

// Org MSP identifiers on the Drunix permissioned network.
const (
	OrgSenderBank        = "SenderBankMSP"
	OrgIndiaBank         = "IndiaBankMSP"
	OrgFxProvider        = "FxProviderMSP"
	OrgRegulatorObserver = "RegulatorObserverMSP"
)

// Remittance lifecycle states.
const (
	StateInitiated            = "INITIATED"
	StateComplianceCleared    = "COMPLIANCE_CLEARED"
	StateBeneficiaryValidated = "BENEFICIARY_VALIDATED"
	StateFxLocked             = "FX_LOCKED"
	StateFundsInTransit       = "FUNDS_IN_TRANSIT"
	StateSettled              = "SETTLED"
	StateCredited             = "CREDITED"
	StateRejected             = "REJECTED"
	StateRefunded             = "REFUNDED"
)

// Typed chaincode error codes (mirrored in /engine).
const (
	ErrWrongOrg                 = "ERR_WRONG_ORG"
	ErrInvalidTransition        = "ERR_INVALID_TRANSITION"
	ErrComplianceMissing        = "ERR_COMPLIANCE_MISSING"
	ErrBeneficiaryNotValidated  = "ERR_BENEFICIARY_NOT_VALIDATED"
	ErrFxLockMissing            = "ERR_FX_LOCK_MISSING"
	ErrFxLockExpired            = "ERR_FX_LOCK_EXPIRED"
	ErrPassportExpired          = "ERR_PASSPORT_EXPIRED"
	ErrPassportInvalidSig       = "ERR_PASSPORT_INVALID_SIG"
	ErrPassportNotFound         = "ERR_PASSPORT_NOT_FOUND"
	ErrPassportSubjectMismatch  = "ERR_PASSPORT_SUBJECT_MISMATCH"
	ErrPassportIssuerUnauthorized = "ERR_PASSPORT_ISSUER_UNAUTHORIZED"
	ErrFxQuoteExpired           = "ERR_FX_QUOTE_EXPIRED"
	ErrFxQuoteMismatch           = "ERR_FX_QUOTE_MISMATCH"
	ErrAlreadyExists            = "ERR_ALREADY_EXISTS"
	ErrNotFound                 = "ERR_NOT_FOUND"
	ErrAlreadyCredited          = "ERR_ALREADY_CREDITED"
	ErrInvalidAmount            = "ERR_INVALID_AMOUNT"
	ErrInvalidInput             = "ERR_INVALID_INPUT"
	ErrPrivateDataMissing       = "ERR_PRIVATE_DATA_MISSING"
)

func codeError(code, msg string) error {
	return fmt.Errorf("%s: %s", code, msg)
}

type CompliancePassport struct {
	PassportID        string `json:"passportId"`
	SenderSubjectHash string `json:"senderSubjectHash"`
	IssuerOrg         string `json:"issuerOrg"`
	Result            string `json:"result"`
	RiskTier          string `json:"riskTier"`
	IssuedAt          int64  `json:"issuedAt"`
	ExpiresAt         int64  `json:"expiresAt"`
	PayloadHash       string `json:"payloadHash"`
	Signature         string `json:"signature"`
	ReuseCount        int    `json:"reuseCount"`
}

type TimelineEntry struct {
	Step        int    `json:"step"`
	Action      string `json:"action"`
	FromState   string `json:"fromState"`
	ToState     string `json:"toState"`
	ActorOrg    string `json:"actorOrg"`
	TxID        string `json:"txId"`
	BlockNumber int64  `json:"blockNumber"`
	Timestamp   int64  `json:"timestamp"`
	Note        string `json:"note,omitempty"`
}

type RemittanceRecord struct {
	RemittanceID             string          `json:"remittanceId"`
	Corridor                 string          `json:"corridor"`
	SenderOrg                string          `json:"senderOrg"`
	BeneficiaryOrg           string          `json:"beneficiaryOrg"`
	SenderSubjectHash        string          `json:"senderSubjectHash"`
	BeneficiaryHash          string          `json:"beneficiaryHash"`
	PrivateDataHash          string          `json:"privateDataHash"`
	AmountFils               int64           `json:"amountFils"`
	FeeFils                  int64           `json:"feeFils"`
	NetAedFils               int64           `json:"netAedFils"`
	FxRateScaled             int64           `json:"fxRateScaled"`
	PayoutPaise              int64           `json:"payoutPaise"`
	State                    string          `json:"state"`
	CompliancePassportID     string          `json:"compliancePassportId,omitempty"`
	ComplianceMode           string          `json:"complianceMode,omitempty"`
	RiskTier                 string          `json:"riskTier,omitempty"`
	ChecksSaved              int             `json:"checksSaved"`
	SecondsSaved             int             `json:"secondsSaved"`
	BeneficiaryValidationRef string          `json:"beneficiaryValidationRef,omitempty"`
	FxQuoteID                string          `json:"fxQuoteId,omitempty"`
	FxLockExpiresAt          int64           `json:"fxLockExpiresAt,omitempty"`
	OfferedFxQuoteID         string          `json:"offeredFxQuoteId,omitempty"`
	OfferedFxQuoteExpiresAt  int64           `json:"offeredFxQuoteExpiresAt,omitempty"`
	TransitRef               string          `json:"transitRef,omitempty"`
	SettlementRef            string          `json:"settlementRef,omitempty"`
	CreditRef                string          `json:"creditRef,omitempty"`
	RejectionReason          string          `json:"rejectionReason,omitempty"`
	Disputed                 bool            `json:"disputed"`
	DisputeReason            string          `json:"disputeReason,omitempty"`
	DisputeRaisedBy          string          `json:"disputeRaisedBy,omitempty"`
	RefundRef                string          `json:"refundRef,omitempty"`
	CreatedAt                int64           `json:"createdAt"`
	UpdatedAt                int64           `json:"updatedAt"`
	CreditedAt               int64           `json:"creditedAt,omitempty"`
	History                  []TimelineEntry `json:"history"`
}

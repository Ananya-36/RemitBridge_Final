import { ArrowRight, CheckCircle2, Lock, Send, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, ApiClientError } from '../api';
import {
  formatAedFromFils,
  formatInrFromPaise,
  type DemoProfile,
  type FxQuote,
  type OrgMSP,
} from '../types';

export function SendMoneyPanel({
  profiles,
  activeOrg,
  onCreated,
  onErrorToast,
}: {
  profiles: DemoProfile[];
  activeOrg: OrgMSP;
  onCreated: (remittanceId: string, txId: string, blockNumber: number) => void;
  onErrorToast: (title: string, msg: string) => void;
}) {
  const [profileId, setProfileId] = useState<string>(profiles[0]?.id ?? 'tariq-ananya');
  const [amountAed, setAmountAed] = useState<number>(1000);
  const [quote, setQuote] = useState<FxQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    remittanceId: string;
    txId: string;
    blockNumber: number;
    payoutPaise: number;
  } | null>(null);

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some((p) => p.id === profileId)) {
      setProfileId(profiles[0].id);
    }
  }, [profiles, profileId]);

  useEffect(() => {
    if (!amountAed || amountAed <= 0) {
      setQuote(null);
      return;
    }
    const timer = setTimeout(() => {
      setQuoteLoading(true);
      api
        .getQuote(amountAed)
        .then(setQuote)
        .catch(() => setQuote(null))
        .finally(() => setQuoteLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [amountAed]);

  const selectedProfile = profiles.find((p) => p.id === profileId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quote || !selectedProfile || amountAed < 50 || amountAed > 100000 || Math.round(amountAed * 100) !== amountAed * 100) {
      onErrorToast('ERR_INVALID_AMOUNT', 'Enter an amount from AED 50 to AED 100,000 with up to two decimal places.');
      return;
    }
    setConfirmOpen(true);
  };

  const confirmTransfer = async () => {
    if (!quote) return;
    setSubmitting(true);
    setConfirmation(null);
    try {
      const res = await api.createRemittance(activeOrg, { profileId, amountAed });
      setConfirmation({
        remittanceId: res.result.remittanceId,
        txId: res.txId,
        blockNumber: res.blockNumber,
        payoutPaise: res.result.payoutPaise,
      });
      setConfirmOpen(false);
      onCreated(res.result.remittanceId, res.txId, res.blockNumber);
    } catch (err) {
      if (err instanceof ApiClientError) {
        onErrorToast(err.code, err.message);
      } else {
        onErrorToast('ERR_CREATE', err instanceof Error ? err.message : 'Create failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Send Money (UAE → India)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Integer minor-unit quote & Private Data Collection initiation
          </p>
        </div>
        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-semibold">
          FxAdapter [SIMULATED]
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Sender & Beneficiary Corridor Profile (PII stored in PDC only)
          </label>
          <select
            value={profileId}
            onChange={(e) => setProfileId(e.target.value)}
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          {selectedProfile?.activePassport && !selectedProfile.activePassport.isExpired && (
            <div className="mt-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 px-2.5 py-1.5 text-xs text-indigo-800 dark:text-indigo-200 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
              <span>
                Active passport <span className="font-mono font-semibold">{selectedProfile.activePassport.passportId}</span>{' '}
                detected — next compliance step will skip re-screening!
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Send Amount (AED)
            </label>
            <input
              type="number"
              min={50}
              max={100000}
              step={0.01}
              value={amountAed}
              onChange={(e) => setAmountAed(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Corridor & Delivery Rail
            </label>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-800/50 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span>AED → INR</span>
              <span className="text-xs font-mono text-slate-500">UPI / IMPS</span>
            </div>
          </div>
        </div>

        {/* Live Quote Breakdown */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2 text-xs">
          {quoteLoading && <div className="text-slate-500">Fetching simulated FX quote...</div>}
          {quote && !quoteLoading && (
            <>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Corridor Rail Fee</span>
                <span className="font-mono">{formatAedFromFils(quote.feeBreakdown.corridorRailFeeFils)}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>FX Spread Fee (0.35%)</span>
                <span className="font-mono">{formatAedFromFils(quote.feeBreakdown.fxSpreadFeeFils)}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Net Converted Principal</span>
                <span className="font-mono">{formatAedFromFils(quote.netAedFils)}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Quoted FX Rate ({quote.quoteId})</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  1 AED = ₹{quote.fxRateDisplay}
                </span>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Deterministic INR Payout
                </span>
                <span className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
                  {formatInrFromPaise(quote.payoutPaise)}
                </span>
              </div>
            </>
          )}
        </div>

        {activeOrg !== 'SenderBankMSP' && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>
              You are viewing as <span className="font-mono font-semibold">{activeOrg}</span>.
              Initiating as this role will be rejected by chaincode (<span className="font-mono">ERR_WRONG_ORG</span>) — switch to Sender Bank to initiate legitimately, or click anyway to test enforcement!
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !quote}
          className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-2.5 px-4 text-sm flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <Send className="h-4 w-4" />
          <span>{submitting ? 'Submitting to Ledger...' : 'Confirm & Initiate Remittance'}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>

      {confirmOpen && quote && selectedProfile && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="transfer-confirm-title" className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h3 id="transfer-confirm-title" className="text-lg font-bold">Review transfer</h3>
            <p className="mt-1 text-sm text-slate-500">Confirm these simulated corridor details before creating the ledger record.</p>
            <dl className="mt-4 space-y-2 rounded-xl bg-slate-50 dark:bg-slate-800 p-4 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Sender</dt><dd className="text-right font-medium">{selectedProfile.senderPrivate.senderName} · UAE<br /><span className="text-xs font-normal text-slate-500">Customer ID {selectedProfile.senderPrivate.emiratesId}</span></dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Beneficiary</dt><dd className="text-right font-medium">{selectedProfile.beneficiaryPrivate.beneficiaryName} · India<br /><span className="text-xs font-normal text-slate-500">{selectedProfile.beneficiaryPrivate.bankName} · {selectedProfile.beneficiaryPrivate.accountNumber} · {selectedProfile.beneficiaryPrivate.ifscCode}</span></dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Amount</dt><dd className="font-mono">{formatAedFromFils(quote.amountFils)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Fee</dt><dd className="font-mono">{formatAedFromFils(quote.feeBreakdown.totalFeeFils)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-500">Simulated FX</dt><dd className="font-mono">1 AED = ₹{quote.fxRateDisplay}</dd></div>
              <div className="flex justify-between gap-3 border-t border-slate-200 dark:border-slate-700 pt-2 font-semibold"><dt>Estimated payout</dt><dd className="font-mono text-emerald-600">{formatInrFromPaise(quote.payoutPaise)}</dd></div>
            </dl>
            <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setConfirmOpen(false)} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm">Back</button><button type="button" disabled={submitting} onClick={confirmTransfer} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{submitting ? 'Submitting…' : 'Confirm & create'}</button></div>
          </section>
        </div>
      )}

      {confirmation && (
        <div className="mt-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Remittance {confirmation.remittanceId} committed at Block #{confirmation.blockNumber}
          </div>
          <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
            txId: {confirmation.txId} • Expected Payout: {formatInrFromPaise(confirmation.payoutPaise)}
          </div>
        </div>
      )}
    </div>
  );
}

import { BadgeCheck, Clock, ShieldCheck, ShieldOff, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCountdown, type CompliancePassport, type RemittanceRecord } from '../types';

export function CompliancePassportCard({
  passport,
  remittance,
  clockOffsetMs,
}: {
  passport: CompliancePassport | null;
  remittance: RemittanceRecord | null;
  clockOffsetMs: number;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);

  useEffect(() => {
    setNowMs(Date.now() + clockOffsetMs);
    const id = setInterval(() => setNowMs(Date.now() + clockOffsetMs), 1000);
    return () => clearInterval(id);
  }, [clockOffsetMs]);

  const isExpired = passport ? passport.expiresAt <= nowMs : false;
  const reused = remittance?.complianceMode === 'PASSPORT_REUSED';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          {isExpired ? (
            <ShieldOff className="h-5 w-5 text-rose-500" />
          ) : (
            <ShieldCheck className="h-5 w-5 text-emerald-500" />
          )}
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Compliance Passport
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Signed Ed25519 attestation • Zero PII on shared ledger
            </p>
          </div>
        </div>
        {passport && (
          <span
            className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
              isExpired
                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                : passport.result === 'PASS'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
            }`}
          >
            {isExpired ? 'EXPIRED' : `${passport.result} • ${passport.riskTier} RISK`}
          </span>
        )}
      </div>

      {!passport ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
          No Compliance Passport attached to this remittance yet. Submit attestation as{' '}
          <span className="font-mono font-semibold">SenderBankMSP</span> (fresh check or reuse an
          existing sender passport).
        </div>
      ) : (
        <div className="space-y-3">
          {reused && (
            <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
              <Sparkles className="h-4 w-4 text-indigo-500 shrink-0" />
              <span>
                Reused — screening skipped, {remittance.checksSaved} checks and{' '}
                {remittance.secondsSaved} seconds saved
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <div className="text-slate-500 dark:text-slate-400">Passport ID</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {passport.passportId}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <div className="text-slate-500 dark:text-slate-400">Issuer Org</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 flex items-center gap-1">
                <BadgeCheck className="h-3.5 w-3.5 text-emerald-500" />
                {passport.issuerOrg}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <div className="text-slate-500 dark:text-slate-400">Expiry Countdown</div>
              <div
                className={`font-mono font-semibold mt-0.5 flex items-center gap-1 ${
                  isExpired
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                {formatCountdown(passport.expiresAt, nowMs)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
              <div className="text-slate-500 dark:text-slate-400">Cross-Transfer Reuses</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {passport.reuseCount}x verified
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5 text-[11px] font-mono">
            <div className="text-slate-500 dark:text-slate-400 mb-0.5">
              Ed25519 Signature & Payload Hash (Non-PII)
            </div>
            <div className="truncate text-slate-700 dark:text-slate-300">
              sig: {passport.signature}
            </div>
            <div className="truncate text-slate-500 dark:text-slate-400">
              hash: {passport.payloadHash}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

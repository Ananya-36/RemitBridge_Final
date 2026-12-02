import { AlertTriangle, CheckCircle2, Circle, Clock, RotateCcw, ShieldAlert, XCircle } from 'lucide-react';
import type { RemittanceRecord, RemittanceState } from '../types';
import { formatTimeShort } from '../types';

const HAPPY_STEPS: Array<{ state: RemittanceState; label: string; owner: string }> = [
  { state: 'INITIATED', label: 'Initiated', owner: 'SenderBankMSP' },
  { state: 'COMPLIANCE_CLEARED', label: 'Compliance Cleared', owner: 'SenderBankMSP' },
  { state: 'BENEFICIARY_VALIDATED', label: 'Beneficiary Validated', owner: 'IndiaBankMSP' },
  { state: 'FX_LOCKED', label: 'FX Locked', owner: 'FxProviderMSP' },
  { state: 'FUNDS_IN_TRANSIT', label: 'Funds In Transit', owner: 'SenderBankMSP' },
  { state: 'SETTLED', label: 'Settled', owner: 'IndiaBankMSP' },
  { state: 'CREDITED', label: 'Credited', owner: 'IndiaBankMSP' },
];

export interface TimelineErrorBanner {
  remittanceId: string;
  code: string;
  message: string;
  attemptedAction: string;
  callerOrg: string;
  timestamp: number;
}

export function TimelineStepper({
  remittance,
  inlineError,
  onClearError,
}: {
  remittance: RemittanceRecord | null;
  inlineError: TimelineErrorBanner | null;
  onClearError?: () => void;
}) {
  if (!remittance) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <Clock className="mx-auto h-8 w-8 text-slate-400 mb-2" />
        <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
          Select a remittance from the list or send a new transfer to inspect its live state machine.
        </p>
      </div>
    );
  }

  const historyByTarget = new Map(
    remittance.history.map((h) => [h.toState, h]),
  );

  const showError = inlineError && inlineError.remittanceId === remittance.remittanceId;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Enforced Settlement State Machine
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Strict transition graph enforced by chaincode/engine on every commit
          </p>
        </div>
        <div className="flex items-center gap-2">
          {remittance.disputed && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              DISPUTED
            </span>
          )}
          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold tracking-wide ${
              remittance.state === 'CREDITED'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                : remittance.state === 'REJECTED'
                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                  : remittance.state === 'REFUNDED'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                    : 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
            }`}
          >
            {remittance.state}
          </span>
        </div>
      </div>

      {showError && (
        <div className="mb-4 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 p-3.5 flex items-start justify-between gap-3 animate-pulse">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-bold text-rose-800 dark:text-rose-300 font-mono">
                CHAINCODE REJECTED: {inlineError.code}
              </div>
              <p className="text-xs text-rose-700 dark:text-rose-200 mt-0.5">
                {inlineError.message}
              </p>
              <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 font-mono">
                Attempted: {inlineError.attemptedAction} as {inlineError.callerOrg} • State remained{' '}
                {remittance.state}
              </div>
            </div>
          </div>
          {onClearError && (
            <button
              onClick={onClearError}
              className="text-xs text-rose-600 dark:text-rose-400 hover:underline shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className="space-y-2.5">
        {HAPPY_STEPS.map((step, idx) => {
          const entry = historyByTarget.get(step.state);
          const isCurrent = remittance.state === step.state;
          const completed = Boolean(entry);

          return (
            <div
              key={step.state}
              className={`rounded-xl border p-3 transition-all ${
                completed
                  ? isCurrent
                    ? 'border-emerald-400/70 dark:border-emerald-700 bg-emerald-50/60 dark:bg-emerald-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40'
                  : 'border-dashed border-slate-200 dark:border-slate-800 bg-transparent opacity-65'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {completed ? (
                    <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Circle className="h-4.5 w-4.5 text-slate-300 dark:text-slate-600 shrink-0" />
                  )}
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <span>
                        {idx + 1}. {step.label}
                      </span>
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/60 text-slate-700 dark:text-slate-300">
                        {entry?.actorOrg ?? step.owner}
                      </span>
                    </div>
                    {entry?.note && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        {entry.note}
                      </p>
                    )}
                  </div>
                </div>
                {entry ? (
                  <div className="text-right font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    <div>
                      Block #{entry.blockNumber} • {formatTimeShort(entry.timestamp)}
                    </div>
                    <div className="text-slate-400 dark:text-slate-500">{entry.txId}</div>
                  </div>
                ) : (
                  <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    Pending
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {(remittance.state === 'REJECTED' || remittance.state === 'REFUNDED') && (
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            {historyByTarget.get('REJECTED') && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <XCircle className="h-4.5 w-4.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-rose-800 dark:text-rose-300">
                      Branch: REJECTED ({historyByTarget.get('REJECTED')?.actorOrg})
                    </div>
                    <p className="text-xs text-rose-700 dark:text-rose-300">
                      {remittance.rejectionReason ?? historyByTarget.get('REJECTED')?.note}
                    </p>
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] text-rose-600 dark:text-rose-400">
                  <div>Block #{historyByTarget.get('REJECTED')?.blockNumber}</div>
                  <div>{historyByTarget.get('REJECTED')?.txId}</div>
                </div>
              </div>
            )}

            {historyByTarget.get('REFUNDED') && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <RotateCcw className="h-4.5 w-4.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                      Branch: REFUNDED ({historyByTarget.get('REFUNDED')?.actorOrg})
                    </div>
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {historyByTarget.get('REFUNDED')?.note}
                    </p>
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] text-amber-600 dark:text-amber-400">
                  <div>Block #{historyByTarget.get('REFUNDED')?.blockNumber}</div>
                  <div>{historyByTarget.get('REFUNDED')?.txId}</div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

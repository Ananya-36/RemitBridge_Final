import {
  AlertOctagon,
  Clock,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Undo2,
  Zap,
} from 'lucide-react';

export function DemoControlsPanel({
  busy,
  onIllegalSettlement,
  onExpirePassport,
  onHappyPath,
  onReusePassport,
  onFailRefund,
  onTamper,
  onRestoreIntegrity,
  onReset,
}: {
  busy: string | null;
  onIllegalSettlement: () => void;
  onExpirePassport: () => void;
  onHappyPath: () => void;
  onReusePassport: () => void;
  onFailRefund: () => void;
  onTamper: () => void;
  onRestoreIntegrity: () => void;
  onReset: () => void;
}) {
  const btnBase =
    'rounded-xl border px-3 py-2 text-xs font-semibold flex items-center gap-2 transition cursor-pointer disabled:opacity-50 text-left';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-indigo-500" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Judge Demo Controls (One-Click Scenarios)
          </h3>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Every button invokes the live ledger engine state machine
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-2">
        <button
          disabled={Boolean(busy)}
          onClick={onHappyPath}
          className={`${btnBase} border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/70`}
        >
          <Play className="h-3.5 w-3.5 shrink-0" />
          <span>Run full happy path</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onIllegalSettlement}
          className={`${btnBase} border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/70`}
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Attempt illegal settlement</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onReusePassport}
          className={`${btnBase} border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-950/70`}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>Reuse passport (2nd tx)</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onExpirePassport}
          className={`${btnBase} border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/70`}
        >
          <Clock className="h-3.5 w-3.5 shrink-0" />
          <span>Expire the passport</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onFailRefund}
          className={`${btnBase} border-orange-300 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/40 text-orange-800 dark:text-orange-200 hover:bg-orange-100 dark:hover:bg-orange-950/70`}
        >
          <Undo2 className="h-3.5 w-3.5 shrink-0" />
          <span>Fail and refund</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onTamper}
          className={`${btnBase} border-fuchsia-300 dark:border-fuchsia-800 bg-fuchsia-50/70 dark:bg-fuchsia-950/40 text-fuchsia-800 dark:text-fuchsia-200 hover:bg-fuchsia-100 dark:hover:bg-fuchsia-950/70`}
        >
          <AlertOctagon className="h-3.5 w-3.5 shrink-0" />
          <span>Tamper test</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onRestoreIntegrity}
          className={`${btnBase} border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/70`}
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Restore integrity</span>
        </button>

        <button
          disabled={Boolean(busy)}
          onClick={onReset}
          className={`${btnBase} border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700`}
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>Reset demo</span>
        </button>
      </div>
    </div>
  );
}

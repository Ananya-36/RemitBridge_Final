import { Filter, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import {
  formatTimeShort,
  type IntegrityReport,
  type LedgerBlock,
  type LedgerEvent,
  type PiiScanResult,
} from '../types';

export function RegulatorAuditView({
  blocks,
  events,
  integrity,
  piiScan,
  onRefreshAudit,
}: {
  blocks: LedgerBlock[];
  events: LedgerEvent[];
  integrity: IntegrityReport | null;
  piiScan: PiiScanResult | null;
  onRefreshAudit: () => void;
}) {
  const [orgFilter, setOrgFilter] = useState<string>('ALL');
  const [eventFilter, setEventFilter] = useState<string>('ALL');

  const uniqueEvents = Array.from(new Set(events.map((e) => e.eventName)));
  const filteredEvents = events
    .filter((e) => (orgFilter === 'ALL' ? true : e.actorOrg === orgFilter))
    .filter((e) => (eventFilter === 'ALL' ? true : e.eventName === eventFilter))
    .slice()
    .reverse();

  return (
    <div className="space-y-5">
      {/* Privacy & Integrity Proof Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div
          className={`rounded-2xl border p-5 ${
            piiScan?.clean
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
              : 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {piiScan?.clean ? (
                <ShieldCheck className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-6 w-6 text-rose-600 dark:text-rose-400" />
              )}
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  No PII on Public Ledger — Automated Proof
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Live scan across world state records, passports, and all committed blocks
                </p>
              </div>
            </div>
            <button
              onClick={onRefreshAudit}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-scan
            </button>
          </div>

          {piiScan && (
            <div className="mt-4 space-y-2 text-xs">
              <div className="grid grid-cols-3 gap-2 font-mono">
                <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5">
                  <div className="text-slate-500">Status</div>
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">
                    {piiScan.clean ? '0 LEAKS FOUND' : `${piiScan.findings.length} FINDINGS`}
                  </div>
                </div>
                <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5">
                  <div className="text-slate-500">Records</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    {piiScan.scannedRecords} scanned
                  </div>
                </div>
                <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5">
                  <div className="text-slate-500">Blocks</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    {piiScan.scannedBlocks} scanned
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {piiScan.checkedPatterns.map((pat) => (
                  <span
                    key={pat}
                    className="rounded-md bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300"
                  >
                    ✓ {pat}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div
          className={`rounded-2xl border p-5 ${
            integrity?.valid
              ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              : 'border-rose-400 dark:border-rose-700 bg-rose-50/70 dark:bg-rose-950/30'
          }`}
        >
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Immutable Hash-Chained Block Log
            </h3>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                integrity?.valid
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
              }`}
            >
              {integrity?.valid ? 'CHAIN VALID' : `BROKEN AT #${integrity?.brokenAtBlock}`}
            </span>
          </div>
          {integrity?.reason && (
            <div className="mb-3 rounded-lg bg-rose-100/80 dark:bg-rose-950/70 p-2.5 text-xs font-mono text-rose-800 dark:text-rose-200">
              {integrity.reason}
            </div>
          )}
          <div className="max-h-40 overflow-y-auto space-y-1.5 font-mono text-[11px]">
            {blocks
              .slice()
              .reverse()
              .map((b) => (
                <div
                  key={b.blockNumber}
                  className={`rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 border ${
                    integrity && !integrity.valid && integrity.brokenAtBlock === b.blockNumber
                      ? 'border-rose-500 bg-rose-100/70 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span>
                    #{b.blockNumber} {b.method} ({b.callerOrg.replace('MSP', '')})
                  </span>
                  <span className="text-slate-500 truncate max-w-44">
                    {b.blockHash.slice(0, 14)}...
                  </span>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Filterable Event Audit Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-slate-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Regulator Read-Only Audit Stream ({filteredEvents.length} events)
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={orgFilter}
              onChange={(e) => setOrgFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono"
            >
              <option value="ALL">All Orgs</option>
              <option value="SenderBankMSP">SenderBankMSP</option>
              <option value="IndiaBankMSP">IndiaBankMSP</option>
              <option value="FxProviderMSP">FxProviderMSP</option>
            </select>
            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono"
            >
              <option value="ALL">All Events</option>
              {uniqueEvents.map((ev) => (
                <option key={ev} value={ev}>
                  {ev}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3">Block</th>
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Event</th>
                <th className="py-2 pr-3">Remittance</th>
                <th className="py-2 pr-3">Actor Org</th>
                <th className="py-2">Payload (Non-PII)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
              {filteredEvents.map((e) => (
                <tr key={e.eventId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 pr-3 text-slate-500">#{e.blockNumber}</td>
                  <td className="py-2 pr-3 text-slate-500">{formatTimeShort(e.timestamp)}</td>
                  <td className="py-2 pr-3 font-semibold text-indigo-600 dark:text-indigo-400">
                    {e.eventName}
                  </td>
                  <td className="py-2 pr-3">{e.remittanceId}</td>
                  <td className="py-2 pr-3">{e.actorOrg}</td>
                  <td className="py-2 text-[11px] text-slate-600 dark:text-slate-400 max-w-md truncate">
                    {JSON.stringify(e.payload)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Landmark, ShieldCheck } from 'lucide-react';
import type { OrgMSP } from '../types';

const ACCOUNTS: Array<{ org: OrgMSP | 'customer'; name: string; username: string; password: string; detail: string }> = [
  { org: 'customer', name: 'Customer', username: 'fatima.demo', password: 'FatimaCustomer2026!', detail: 'Request a transfer and track its status' },
  { org: 'SenderBankMSP', name: 'Sender Bank', username: 'sender.demo', password: 'SenderUAE2026!', detail: 'Review customer requests and compliance' },
  { org: 'IndiaBankMSP', name: 'India Bank', username: 'india.demo', password: 'IndiaBank2026!', detail: 'Beneficiary checks and payout' },
  { org: 'FxProviderMSP', name: 'FX Provider', username: 'fx.demo', password: 'FxDesk2026!', detail: 'Simulated FX quoting and rate locks' },
  { org: 'RegulatorObserverMSP', name: 'Regulator', username: 'regulator.demo', password: 'Regulator2026!', detail: 'Read-only ledger and audit access' },
];

export function LoginScreen({ onLogin }: { onLogin: (username: string, password: string) => Promise<void> }) {
  const [selected, setSelected] = useState(ACCOUNTS[0]);
  const [username, setUsername] = useState(selected.username);
  const [password, setPassword] = useState(selected.password);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const choose = (account: typeof ACCOUNTS[number]) => {
    setSelected(account);
    setUsername(account.username);
    setPassword(account.password);
    setError('');
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await onLogin(username, password); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to sign in.'); }
    finally { setBusy(false); }
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl grid lg:grid-cols-[1.1fr_.9fr] overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 shadow-2xl">
        <section className="p-8 sm:p-10 bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-emerald-400 grid place-items-center font-bold">RB</div>
            <div><div className="font-bold">RemitBridge</div><div className="text-xs text-slate-400">UAE → India coordination prototype</div></div>
          </div>
          <div className="mt-14 max-w-lg">
            <div className="text-xs font-semibold uppercase tracking-[.2em] text-indigo-300">Multi-organisation operations</div>
            <h1 className="mt-3 text-4xl sm:text-5xl font-semibold tracking-tight">A clearer view of every transfer.</h1>
            <p className="mt-5 text-sm leading-6 text-slate-300">Sign in to the workspace for your organisation. Each role has its own permitted actions, enforced by the backend.</p>
            <div className="mt-8 flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              <ShieldCheck className="h-5 w-5 shrink-0" />
              Simulation mode: no live bank, FX, NPCI, or Drunix network is connected.
            </div>
          </div>
        </section>
        <section className="p-6 sm:p-10">
          <div className="flex items-center gap-2 text-sm font-semibold"><Landmark className="h-4 w-4 text-indigo-400" /> Sign in</div>
          <p className="mt-1 text-xs text-slate-400">Choose a fictional customer or organisation demo account.</p>
          <div className="mt-5 grid grid-cols-2 gap-2">
            {ACCOUNTS.map((account) => <button key={account.org} onClick={() => choose(account)} className={`rounded-xl border p-3 text-left transition ${selected.org === account.org ? 'border-indigo-400 bg-indigo-500/10' : 'border-slate-700 bg-slate-950/40 hover:border-slate-500'}`}>
              <div className="text-sm font-semibold">{account.name}</div><div className="mt-1 text-[11px] text-slate-400">{account.detail}</div>
            </button>)}
          </div>
          <form onSubmit={submit} className="mt-5 space-y-3">
            <label className="block text-xs text-slate-400">Username<input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-400" /></label>
            <label className="block text-xs text-slate-400">Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-400" /></label>
            {error && <div role="alert" className="rounded-lg bg-rose-950/70 p-3 text-xs text-rose-200">{error}</div>}
            <button disabled={busy} className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60">{busy ? 'Signing in…' : `Continue to ${selected.name}`}</button>
          </form>
          <p className="mt-4 text-[11px] leading-5 text-slate-500">Demo credentials are listed in the project README. These accounts are for this local prototype only.</p>
        </section>
      </div>
    </main>
  );
}

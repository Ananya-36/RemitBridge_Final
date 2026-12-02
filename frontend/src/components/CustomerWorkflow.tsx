import { useEffect, useState } from 'react';
import { api } from '../api';
import type { FxQuote } from '../types';

type CustomerRequest = { requestId: string; amountFils: number; quote: FxQuote; status: string; transferState?: string; createdAt: number; remittanceId?: string; rejectionReason?: string };
const aed = (fils: number) => `AED ${(fils / 100).toFixed(2)}`;
const inr = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

export function CustomerPortal({ onLogout }: { onLogout: () => void }) {
  const [amount, setAmount] = useState(1000);
  const [quote, setQuote] = useState<FxQuote | null>(null);
  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [error, setError] = useState('');
  const refresh = () => api.getCustomerRequests().then((x) => setRequests(x.requests as CustomerRequest[]));
  useEffect(() => { refresh().catch((e) => setError(e.message)); }, []);
  useEffect(() => { const timer = window.setInterval(() => { refresh().catch(() => undefined); }, 4000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { if (amount >= 50) api.getQuote(amount).then(setQuote).catch((e) => setError(e.message)); }, [amount]);
  const submit = async () => {
    if (!quote) return;
    try {
      await api.createCustomerRequest({ amountAed: amount, quoteId: quote.quoteId, clientRequestId: crypto.randomUUID() });
      await refresh(); setError('Your priced transfer request was sent to Sender Bank for review.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
  };
  return <main className="min-h-screen bg-slate-950 p-5 text-slate-100"><div className="mx-auto max-w-3xl">
    <header className="mb-6 flex items-center justify-between"><div><h1 className="text-2xl font-bold">RemitBridge · Customer</h1><p className="text-sm text-slate-400">Fatima Al Zahra → Rohan Kulkarni · ICICI Bank Pune</p></div><button onClick={onLogout} className="rounded-lg border border-slate-700 px-3 py-2 text-sm">Sign out</button></header>
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5"><h2 className="font-semibold">Request a transfer</h2><p className="mb-4 text-xs text-slate-400">The quote below is simulated. Sender Bank reviews your request before creating a remittance.</p>
      <label className="text-sm">Amount in AED<input type="number" min={50} max={100000} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" /></label>
      {quote && <div className="my-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-950 p-4 text-sm"><span>Exchange rate</span><b>1 AED = ₹{quote.fxRateDisplay}</b><span>Corridor fee</span><b>{aed(quote.feeBreakdown.corridorRailFeeFils)}</b><span>FX spread</span><b>{aed(quote.feeBreakdown.fxSpreadFeeFils)}</b><span>Quote ID / expiry</span><b>{quote.quoteId} · {new Date(quote.expiresAt).toLocaleTimeString()}</b><span>Expected payout</span><b className="text-emerald-400">{inr(quote.payoutPaise)}</b></div>}
      <button onClick={submit} disabled={!quote} className="w-full rounded-lg bg-indigo-600 py-3 font-semibold disabled:opacity-50">Review and send request</button>{error && <p role="status" className="mt-3 text-sm text-indigo-200">{error}</p>}
    </section>
    <section className="mt-5 rounded-2xl border border-slate-800 bg-slate-900 p-5"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Transfer history</h2><button onClick={() => refresh().catch((e) => setError(e.message))} className="rounded border border-slate-700 px-2 py-1 text-xs">Refresh</button></div>{requests.length ? requests.map((r) => <article key={r.requestId} className="mb-2 rounded-lg bg-slate-950 p-3 text-sm"><div className="flex justify-between"><b>{aed(r.amountFils)} · {inr(r.quote.payoutPaise)}</b><span className="text-indigo-300">{r.transferState ? `Transfer: ${r.transferState}` : `Request: ${r.status}`}</span></div><p className="mt-1 text-xs text-slate-400">{r.remittanceId ?? r.requestId}{r.rejectionReason ? ` · ${r.rejectionReason}` : ''}</p></article>) : <p className="text-sm text-slate-400">No transfer requests yet.</p>}</section>
  </div></main>;
}

export function CustomerRequestInbox({ onAccepted }: { onAccepted: (id: string) => void }) {
  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [message, setMessage] = useState('');
  const refresh = () => api.getCustomerRequests().then((x) => setRequests(x.requests as CustomerRequest[]));
  useEffect(() => { refresh().catch((e) => setMessage(e.message)); }, []);
  const decide = async (id: string, decision: 'accept' | 'reject') => {
    try { const result = await api.decideCustomerRequest(id, decision) as { remittance?: { remittanceId: string } }; await refresh(); if (result.remittance) onAccepted(result.remittance.remittanceId); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Action failed'); }
  };
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"><h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Incoming Customer Requests ({requests.filter((r) => r.status === 'PENDING_REVIEW').length} pending)</h3>{requests.length ? requests.map((r) => <article key={r.requestId} className="mb-2 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-700"><div className="flex justify-between font-semibold"><span>{r.requestId} · {aed(r.amountFils)}</span><span>{r.status}</span></div><p className="mt-1 text-slate-500">Customer-confirmed quote {r.quote.quoteId} · ₹{r.quote.fxRateDisplay} · payout {inr(r.quote.payoutPaise)}</p>{r.status === 'PENDING_REVIEW' && <div className="mt-2 flex gap-2"><button onClick={() => decide(r.requestId, 'accept')} className="rounded bg-emerald-700 px-3 py-1.5 text-white">Accept and create remittance</button><button onClick={() => decide(r.requestId, 'reject')} className="rounded bg-rose-800 px-3 py-1.5 text-white">Reject</button></div>}</article>) : <p className="text-xs text-slate-500">No customer requests yet.</p>}{message && <p className="text-xs text-rose-400">{message}</p>}</section>;
}

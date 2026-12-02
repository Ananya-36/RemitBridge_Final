import { ComplianceAdapter, FxAdapter, NpciAdapter } from '../backend/src/adapters/externalAdapters.js';
import { createLedgerAdapter } from '../backend/src/adapters/ledgerAdapter.js';
import { seedDemoLedger } from '../backend/src/seed.js';

const apiUrl = process.env.REMITBRIDGE_API_URL ?? 'http://localhost:4000';

async function main() {
  try {
    const res = await fetch(`${apiUrl}/api/demo/reset`, { method: 'POST' });
    if (res.ok) {
      const json = await res.json();
      console.log(`[RemitBridge] Reset live server at ${apiUrl}:`, json);
      return;
    }
  } catch {
    // Fallback to standalone seed verification when server is not running
  }

  const ledger = createLedgerAdapter();
  const seeded = await seedDemoLedger(ledger, new FxAdapter(), new NpciAdapter(), new ComplianceAdapter());
  console.log('[RemitBridge] Verified standalone seed reset (start `npm run demo` to reset live server):', seeded);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

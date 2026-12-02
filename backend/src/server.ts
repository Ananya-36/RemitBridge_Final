import { createRemitBridgeApp } from './app.js';

const PORT = Number(process.env.PORT ?? 4000);
const { app, ready, ledger } = createRemitBridgeApp();

ready
  .then(() => {
    app.listen(PORT, () => {
      console.log(
        `[RemitBridge Backend] listening on http://localhost:${PORT} (LEDGER_MODE=${ledger.mode})`,
      );
    });
  })
  .catch((err) => {
    console.error('[RemitBridge Backend] failed to initialize:', err);
    process.exit(1);
  });

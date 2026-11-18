/** Local transport for the demo API (see handler.ts for the logic and the planted conditions). */
import express from 'express';
import { createDemoApi } from './handler';

const PORT = Number(process.env.PORT ?? 8787);
const api = createDemoApi({ payLatencyMs: Number(process.env.PAY_LATENCY_MS ?? 400) });

const app = express();
app.use(express.json());
app.all(/^\/api\/.*/, async (req, res) => {
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(',') : v;
  const r = await api.handle({ method: req.method, path: req.path, headers, body: req.body });
  res.status(r.status).json(r.body);
});

app.listen(PORT, () => {
  console.log(`demo-api listening on http://localhost:${PORT}`);
});

import http from 'http';
import { verifyWebhookSignature } from '../utils/crypto';

const PORT = Number(process.env.MOCK_RECEIVER_PORT || 4001);
const SIGNING_SECRET = process.env.MOCK_WEBHOOK_SECRET || '';

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const signatureHeader = req.headers['x-hookflow-signature'];
    const eventId = req.headers['x-hookflow-event-id'];
    const eventType = req.headers['x-hookflow-event-type'];

    let signatureValid: boolean | 'skipped' = 'skipped';
    if (SIGNING_SECRET && typeof signatureHeader === 'string') {
      signatureValid = verifyWebhookSignature(SIGNING_SECRET, rawBody, signatureHeader);
      if (!signatureValid) {
        console.warn(`[MockReceiver] Rejected invalid signature for event ${eventId}`);
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: false, error: 'Invalid HMAC signature' }));
        return;
      }
    }

    console.log(
      `[MockReceiver] ${req.method} ${req.url} | event=${eventId} type=${eventType} sig=${signatureValid}`,
    );
    console.log(rawBody);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ received: true, event_id: eventId, signature_valid: signatureValid }));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`HookFlow mock webhook receiver listening on http://127.0.0.1:${PORT}/webhooks/hookflow`);
  if (!SIGNING_SECRET) {
    console.log('Tip: set MOCK_WEBHOOK_SECRET=whsec_... to enforce HMAC-SHA256 verification.');
  }
});

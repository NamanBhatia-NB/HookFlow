import http from 'http';
import { AddressInfo } from 'net';

export interface ReceivedWebhookRequest {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
  body: unknown;
  receivedAt: Date;
}

export interface MockResponseSpec {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  delayMs?: number;
}

export class MockWebhookReceiver {
  private server: http.Server | null = null;
  private requests: ReceivedWebhookRequest[] = [];
  private responseQueueByPath = new Map<string, MockResponseSpec[]>();
  private defaultResponse: MockResponseSpec = { status: 200, body: { received: true } };
  public baseUrl = '';

  async start(): Promise<string> {
    if (this.server) {
      return this.baseUrl;
    }

    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        let parsedBody: unknown = rawBody;
        try {
          parsedBody = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          // keep rawBody
        }

        const path = (req.url || '/').split('?')[0] || '/';
        this.requests.push({
          method: req.method || 'POST',
          path,
          headers: req.headers,
          rawBody,
          body: parsedBody,
          receivedAt: new Date(),
        });

        const pathQueue = this.responseQueueByPath.get(path);
        const spec =
          pathQueue && pathQueue.length > 0 ? pathQueue.shift()! : this.defaultResponse;

        const sendResponse = () => {
          if (res.destroyed || res.writableEnded) return;
          const responseHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            ...(spec.headers ?? {}),
          };
          res.writeHead(spec.status, responseHeaders);
          if (spec.body !== undefined) {
            res.end(typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body));
          } else {
            res.end();
          }
        };

        if (spec.delayMs && spec.delayMs > 0) {
          const timer = setTimeout(sendResponse, spec.delayMs);
          res.on('close', () => {
            if (!res.writableEnded) {
              clearTimeout(timer);
            }
          });
        } else {
          sendResponse();
        }
      });
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => resolve());
    });

    const address = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${address.port}`;
    return this.baseUrl;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    srv.closeAllConnections?.();
    await new Promise<void>((resolve, reject) => {
      srv.close((err) => (err ? reject(err) : resolve()));
    });
  }

  reset(): void {
    this.requests = [];
    this.responseQueueByPath.clear();
    this.defaultResponse = { status: 200, body: { received: true } };
  }

  setDefaultResponse(spec: MockResponseSpec): void {
    this.defaultResponse = spec;
  }

  enqueueResponses(path: string, specs: MockResponseSpec[]): void {
    const existing = this.responseQueueByPath.get(path) ?? [];
    existing.push(...specs);
    this.responseQueueByPath.set(path, existing);
  }

  getRequests(path?: string): ReceivedWebhookRequest[] {
    if (!path) return [...this.requests];
    return this.requests.filter((r) => r.path === path);
  }

  urlFor(path = '/webhook'): string {
    return `${this.baseUrl}${path}`;
  }
}

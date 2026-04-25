import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

type Key = `${string}::${string}`;

function key(employeeId: string, locationId: string): Key {
  return `${employeeId}::${locationId}`;
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  const raw = Buffer.concat(chunks).toString('utf8') || '{}';
  return JSON.parse(raw);
}

export class MockHcmServer {
  private readonly balances = new Map<Key, number>();
  private server: Server | null = null;
  baseUrl!: string;

  private failNext: Record<string, number> = {
    validate: 0,
    file: 0,
    balance: 0,
  };

  failNextValidate(count = 1) {
    this.failNext.validate += count;
  }

  failNextFile(count = 1) {
    this.failNext.file += count;
  }

  failNextBalance(count = 1) {
    this.failNext.balance += count;
  }

  setBalance(employeeId: string, locationId: string, balanceDays: number) {
    this.balances.set(key(employeeId, locationId), balanceDays);
  }

  async start(): Promise<void> {
    if (this.server) return;

    this.server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', `http://${req.headers.host}`);

        if (req.method === 'GET' && url.pathname === '/hcm/realtime/balance') {
          if (this.failNext.balance > 0) {
            this.failNext.balance -= 1;
            res.writeHead(500);
            res.end('transient');
            return;
          }
          const employeeId = url.searchParams.get('employeeId') ?? '';
          const locationId = url.searchParams.get('locationId') ?? '';
          const bal = this.balances.get(key(employeeId, locationId)) ?? 0;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ balanceDays: bal }));
          return;
        }

        if (req.method === 'POST' && url.pathname === '/hcm/realtime/validate') {
          if (this.failNext.validate > 0) {
            this.failNext.validate -= 1;
            res.writeHead(500);
            res.end('transient');
            return;
          }
          const body = (await readJson(req)) as { employeeId: string; locationId: string; days: number };
          const bal = this.balances.get(key(body.employeeId, body.locationId)) ?? 0;
          if (!body.employeeId || !body.locationId) {
            res.writeHead(422);
            res.end('invalid-dimensions');
            return;
          }
          if (body.days <= 0) {
            res.writeHead(422);
            res.end('invalid-days');
            return;
          }
          if (bal < body.days) {
            res.writeHead(422);
            res.end('insufficient-balance');
            return;
          }
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === 'POST' && url.pathname === '/hcm/realtime/file') {
          if (this.failNext.file > 0) {
            this.failNext.file -= 1;
            res.writeHead(500);
            res.end('transient');
            return;
          }
          const body = (await readJson(req)) as { employeeId: string; locationId: string; days: number };
          const k = key(body.employeeId, body.locationId);
          const bal = this.balances.get(k) ?? 0;
          if (bal < body.days) {
            res.writeHead(422);
            res.end('insufficient-balance');
            return;
          }
          this.balances.set(k, bal - body.days);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ referenceId: `hcm-${Date.now()}` }));
          return;
        }

        res.writeHead(404);
        res.end('not-found');
      } catch (e) {
        res.writeHead(500);
        res.end((e as Error).message);
      }
    });

    await new Promise<void>((resolve) => this.server!.listen(0, resolve));
    const addr = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) =>
      this.server!.close((err) => (err ? reject(err) : resolve())),
    );
    this.server = null;
  }
}


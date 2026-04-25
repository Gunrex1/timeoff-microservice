import { Injectable } from '@nestjs/common';

export type HcmBalanceKey = { employeeId: string; locationId: string };

@Injectable()
export class HcmClient {
  private readonly baseUrl: string;
  private readonly maxRetries: number;

  constructor() {
    this.baseUrl = process.env.HCM_BASE_URL ?? 'http://localhost:4001';
    this.maxRetries = Number(process.env.HCM_RETRY_MAX ?? 2);
  }

  private async sleep(ms: number) {
    await new Promise((r) => setTimeout(r, ms));
  }

  private isRetryableStatus(status: number) {
    return status >= 500 || status === 429;
  }

  private async fetchWithRetry(input: URL, init?: RequestInit): Promise<Response> {
    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      try {
        const res = await fetch(input, init);
        if (res.ok) return res;
        if (attempt < this.maxRetries && this.isRetryableStatus(res.status)) {
          attempt += 1;
          await this.sleep(25 * attempt);
          continue;
        }
        return res;
      } catch (e) {
        if (attempt < this.maxRetries) {
          attempt += 1;
          await this.sleep(25 * attempt);
          continue;
        }
        throw e;
      }
    }
  }

  async getBalanceDays(key: HcmBalanceKey): Promise<number> {
    const url = new URL('/hcm/realtime/balance', this.baseUrl);
    url.searchParams.set('employeeId', key.employeeId);
    url.searchParams.set('locationId', key.locationId);

    const res = await this.fetchWithRetry(url);
    if (!res.ok) throw new Error(`HCM getBalanceDays failed: ${res.status}`);
    const body = (await res.json()) as { balanceDays: number };
    return body.balanceDays;
  }

  async validateCanRequest(key: HcmBalanceKey, days: number): Promise<void> {
    const res = await this.fetchWithRetry(new URL('/hcm/realtime/validate', this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...key, days }),
    });
    if (res.ok) return;
    const msg = await res.text().catch(() => '');
    throw new Error(`HCM validate failed: ${res.status} ${msg}`.trim());
  }

  async fileTimeOff(key: HcmBalanceKey, days: number): Promise<{ referenceId: string }> {
    const res = await this.fetchWithRetry(new URL('/hcm/realtime/file', this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...key, days }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new Error(`HCM fileTimeOff failed: ${res.status} ${msg}`.trim());
    }
    return (await res.json()) as { referenceId: string };
  }
}


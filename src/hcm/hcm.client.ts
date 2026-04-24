import { Injectable } from '@nestjs/common';

export type HcmBalanceKey = { employeeId: string; locationId: string };

@Injectable()
export class HcmClient {
  private readonly baseUrl: string;

  constructor() {
    this.baseUrl = process.env.HCM_BASE_URL ?? 'http://localhost:4001';
  }

  async getBalanceDays(key: HcmBalanceKey): Promise<number> {
    const url = new URL('/hcm/realtime/balance', this.baseUrl);
    url.searchParams.set('employeeId', key.employeeId);
    url.searchParams.set('locationId', key.locationId);

    const res = await fetch(url);
    if (!res.ok) throw new Error(`HCM getBalanceDays failed: ${res.status}`);
    const body = (await res.json()) as { balanceDays: number };
    return body.balanceDays;
  }

  async validateCanRequest(key: HcmBalanceKey, days: number): Promise<void> {
    const res = await fetch(new URL('/hcm/realtime/validate', this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...key, days }),
    });
    if (res.ok) return;
    const msg = await res.text().catch(() => '');
    throw new Error(`HCM validate failed: ${res.status} ${msg}`.trim());
  }

  async fileTimeOff(key: HcmBalanceKey, days: number): Promise<{ referenceId: string }> {
    const res = await fetch(new URL('/hcm/realtime/file', this.baseUrl), {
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


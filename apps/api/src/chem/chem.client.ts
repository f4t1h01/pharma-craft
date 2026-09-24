import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { HealthResponse, MoleculeProperties } from '@pharma/contracts';

/** Thin HTTP client for apps/chem-engine. All chemistry lives there, never here. */
@Injectable()
export class ChemClient {
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.baseUrl = config.get<string>('CHEM_ENGINE_URL', 'http://localhost:8000');
  }

  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/health');
  }

  properties(smiles: string): Promise<MoleculeProperties> {
    return this.request<MoleculeProperties>('/properties', {
      method: 'POST',
      body: JSON.stringify({ smiles }),
    });
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new ServiceUnavailableException('chem-engine is unreachable');
    }
    const body = await res.json();
    if (!res.ok) {
      // pass chem-engine errors (e.g. invalid_smiles) through unchanged
      throw new HttpException(body.detail ?? body, res.status);
    }
    return body as T;
  }
}

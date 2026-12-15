import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { HealthResponse, MoleculeProperties } from '../contracts';

/** Thin HTTP client for apps/chem-engine. All chemistry lives there, never here. */
@Injectable()
export class ChemClient {
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.baseUrl = config.get<string>('CHEM_ENGINE_URL', 'http://127.0.0.1:8765');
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

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', ...init.headers },
        signal: init.signal ?? AbortSignal.timeout(30000),
      });
    } catch {
      throw new ServiceUnavailableException('chem-engine is unreachable');
    }
    const body = await res.json();
    if (!res.ok) {
      const detail = body.detail ?? body;
      throw new HttpException(
        typeof detail === 'string' ? { statusCode: res.status, detail, message: detail } : detail,
        res.status,
      );
    }
    return body as T;
  }
}

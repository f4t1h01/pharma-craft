import { Controller, Get } from '@nestjs/common';
import type { SystemHealthResponse } from '@pharma/contracts';
import { ChemClient } from '../chem/chem.client';

@Controller('health')
export class HealthController {
  constructor(private readonly chem: ChemClient) {}

  @Get()
  async check(): Promise<SystemHealthResponse> {
    const chemEngine = await this.chem
      .health()
      .catch(() => ({ status: 'down' as const, service: 'chem-engine' as const }));
    return { api: { status: 'ok', service: 'api' }, chemEngine };
  }
}

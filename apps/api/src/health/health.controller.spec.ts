import { Test } from '@nestjs/testing';
import { ChemClient } from '../chem/chem.client';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  async function build(chemHealth: () => Promise<unknown>) {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: ChemClient, useValue: { health: chemHealth } }],
    }).compile();
    return moduleRef.get(HealthController);
  }

  it('reports chem-engine as ok when it responds', async () => {
    const controller = await build(async () => ({ status: 'ok', service: 'chem-engine' }));
    await expect(controller.check()).resolves.toEqual({
      api: { status: 'ok', service: 'api' },
      chemEngine: { status: 'ok', service: 'chem-engine' },
    });
  });

  it('reports chem-engine as down instead of failing', async () => {
    const controller = await build(async () => {
      throw new Error('ECONNREFUSED');
    });
    const res = await controller.check();
    expect(res.chemEngine.status).toBe('down');
  });
});

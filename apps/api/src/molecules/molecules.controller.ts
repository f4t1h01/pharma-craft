import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import type { MoleculeProperties } from '@pharma/contracts';
import { ChemClient } from '../chem/chem.client';

@Controller('molecules')
export class MoleculesController {
  constructor(private readonly chem: ChemClient) {}

  @Post('properties')
  properties(@Body() body: { smiles?: unknown }): Promise<MoleculeProperties> {
    if (typeof body?.smiles !== 'string' || body.smiles.trim() === '') {
      throw new BadRequestException('smiles must be a non-empty string');
    }
    return this.chem.properties(body.smiles.trim());
  }
}

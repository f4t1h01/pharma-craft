import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ChemClient } from './chem.client';

function smiles(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000)
    throw new BadRequestException('Enter a SMILES string of up to 2,000 characters.');
  return value.trim();
}

@Controller()
export class WorkbenchController {
  constructor(private readonly chem: ChemClient) {}

  @Get(['drugs', 'library']) library() {
    return this.chem.request('/api/library');
  }
  @Post(['analyze', 'molecules/analyze']) @HttpCode(200) analyze(@Body() body: { smiles?: unknown }) {
    return this.chem.request('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ smiles: smiles(body?.smiles) }),
    });
  }
  @Post(['compare', 'molecules/compare']) @HttpCode(200) compare(
    @Body() body: { original?: unknown; modified?: unknown },
  ) {
    return this.chem.request('/api/compare', {
      method: 'POST',
      body: JSON.stringify({ original: smiles(body?.original), modified: smiles(body?.modified) }),
    });
  }
}

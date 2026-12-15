import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Post, Query } from '@nestjs/common';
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
  @Get('recognize/status') recognizeStatus() {
    return this.chem.request('/api/recognize/status');
  }
  /** The photo arrives as the raw request body (see the raw parser in main.ts). */
  @Post('recognize') @HttpCode(200) recognize(
    @Body() photo: unknown,
    @Headers('content-type') type: string,
    @Query('compare') compare?: string,
    @Query('pencil') pencil?: string,
  ) {
    if (!Buffer.isBuffer(photo) || !photo.length) throw new BadRequestException('Upload a JPEG or PNG image.');
    return this.chem.request(`/api/recognize?compare=${compare === 'true'}&pencil=${pencil === 'true'}`, {
      method: 'POST',
      headers: { 'content-type': type },
      body: new Uint8Array(photo),
      // CPU inference plus a short queue; stays under the proxy's 100 s limit.
      signal: AbortSignal.timeout(90000),
    });
  }
}

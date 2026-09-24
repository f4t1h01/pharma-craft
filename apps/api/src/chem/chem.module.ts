import { Module } from '@nestjs/common';
import { ChemClient } from './chem.client';

@Module({
  providers: [ChemClient],
  exports: [ChemClient],
})
export class ChemModule {}

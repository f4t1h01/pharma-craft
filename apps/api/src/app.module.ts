import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ChemModule } from './chem/chem.module';
import { HealthController } from './health/health.controller';
import { MoleculesController } from './molecules/molecules.controller';

@Module({
  imports: [
    // apps/api/.env wins over the repo-root .env
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    ChemModule,
  ],
  controllers: [HealthController, MoleculesController],
})
export class AppModule {}

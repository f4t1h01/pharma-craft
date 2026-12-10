import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ChemModule } from './chem/chem.module';
import { WorkbenchController } from './chem/workbench.controller';
import { HealthController } from './health/health.controller';
import { TelemetryController } from './health/telemetry';
import { MoleculesController } from './molecules/molecules.controller';
import { AuthController, AuthService } from './workspace/auth';
import { CampaignsController } from './workspace/campaigns';
import { ProjectsController } from './workspace/projects';
import { Storage } from './workspace/storage';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), ChemModule],
  controllers: [
    HealthController,
    TelemetryController,
    MoleculesController,
    WorkbenchController,
    AuthController,
    ProjectsController,
    CampaignsController,
  ],
  providers: [Storage, AuthService],
})
export class AppModule {}

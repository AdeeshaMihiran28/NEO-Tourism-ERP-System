import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AmadeusPnrParser } from './amadeus-pnr.parser';
import { PnrController } from './pnr.controller';
import { PnrService } from './pnr.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule],
  controllers: [PnrController],
  providers: [AmadeusPnrParser, PnrService],
  exports: [AmadeusPnrParser, PnrService],
})
export class PnrModule {}

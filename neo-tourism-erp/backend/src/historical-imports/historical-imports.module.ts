import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { AuthModule } from '../auth/auth.module';
import { BranchesModule } from '../branches/branches.module';
import { PrismaModule } from '../prisma/prisma.module';
import { HistoricalFileParser } from './historical-file.parser';
import { HistoricalNormalizer } from './historical-normalizer';
import { HistoricalImportsController } from './historical-imports.controller';
import { HistoricalImportsService } from './historical-imports.service';

@Module({
  imports: [PrismaModule, AuthModule, AccountsModule, BranchesModule],
  controllers: [HistoricalImportsController],
  providers: [
    HistoricalImportsService,
    HistoricalFileParser,
    HistoricalNormalizer,
  ],
})
export class HistoricalImportsModule {}

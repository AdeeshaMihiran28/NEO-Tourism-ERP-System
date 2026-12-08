import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BookingsModule } from '../bookings/bookings.module';
import { PnrModule } from '../pnr/pnr.module';
import { PrismaModule } from '../prisma/prisma.module';
import { BrightsunParser } from './brightsun.parser';
import { EmlParser } from './eml.parser';
import { SupplierImportsController } from './supplier-imports.controller';
import { SupplierImportsService } from './supplier-imports.service';

@Module({
  imports: [PrismaModule, AuthModule, BookingsModule, PnrModule],
  controllers: [SupplierImportsController],
  providers: [SupplierImportsService, BrightsunParser, EmlParser],
  exports: [SupplierImportsService],
})
export class SupplierImportsModule {}

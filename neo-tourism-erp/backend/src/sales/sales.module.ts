import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { DepositRequestsController } from './deposit-requests.controller';
import { DepositRequestsService } from './deposit-requests.service';
import { PassportOcrService } from './passport-ocr.service';
import { SalePassengersController } from './sale-passengers.controller';
import { SalePassengersService } from './sale-passengers.service';
import {
  AdminSalesController,
  SalesSubmissionsController,
} from './sales-submissions.controller';
import { SalesService } from './sales.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, NotificationsModule],
  controllers: [
    SalesSubmissionsController,
    SalePassengersController,
    AdminSalesController,
    DepositRequestsController,
  ],
  providers: [
    SalesService,
    SalePassengersService,
    PassportOcrService,
    DepositRequestsService,
  ],
  exports: [SalesService],
})
export class SalesModule {}

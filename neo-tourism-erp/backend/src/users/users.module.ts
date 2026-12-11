import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccountProvisioningModule } from '../account-provisioning/account-provisioning.module';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../prisma/prisma.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, AccountProvisioningModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}

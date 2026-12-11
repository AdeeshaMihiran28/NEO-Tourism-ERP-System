import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { NeoMailController } from './neo-mail.controller';
import { NeoMailService } from './neo-mail.service';
import { NeoMailMockProvider } from './neo-mail.mock-provider';

@Module({
  imports: [AuthModule, NotificationsModule, PrismaModule],
  controllers: [NeoMailController],
  providers: [NeoMailService, NeoMailMockProvider],
})
export class NeoMailModule {}

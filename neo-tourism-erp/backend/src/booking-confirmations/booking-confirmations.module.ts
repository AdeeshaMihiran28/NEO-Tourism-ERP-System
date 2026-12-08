import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { BookingConfirmationsController } from './booking-confirmations.controller';
import { BookingConfirmationsService } from './booking-confirmations.service';
import { ConfirmationRendererService } from './confirmation-renderer.service';
import { MockEmailProvider } from './mock-email.provider';

@Module({
  imports: [PrismaModule, AuthModule, NotificationsModule],
  controllers: [BookingConfirmationsController],
  providers: [
    BookingConfirmationsService,
    ConfirmationRendererService,
    MockEmailProvider,
  ],
  exports: [BookingConfirmationsService],
})
export class BookingConfirmationsModule {}

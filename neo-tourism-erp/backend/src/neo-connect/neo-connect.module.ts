import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NeoConnectController } from './neo-connect.controller';
import { NeoConnectService } from './neo-connect.service';

@Module({
  imports: [PrismaModule],
  controllers: [NeoConnectController],
  providers: [NeoConnectService],
})
export class NeoConnectModule {}

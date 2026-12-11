import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  MailContentDto,
  MailListDto,
  MockIncomingDto,
  MoveMailDto,
} from './neo-mail.dto';
import { NeoMailService } from './neo-mail.service';

@Controller('neo-mail')
@UseGuards(JwtAuthGuard)
export class NeoMailController {
  constructor(private readonly mail: NeoMailService) {}

  @Get('status')
  status() {
    return this.mail.status();
  }

  @Get('account')
  account(@CurrentUser() user: AuthenticatedUser) {
    return this.mail.account(user.id);
  }

  @Get('messages')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: MailListDto) {
    return this.mail.list(user.id, query);
  }

  @Get('messages/:id')
  one(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.mail.one(user.id, id);
  }

  @Get('threads/:id')
  thread(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.mail.thread(user.id, id);
  }

  @Post('drafts')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  draft(@CurrentUser() user: AuthenticatedUser, @Body() dto: MailContentDto) {
    return this.mail.draft(user.id, dto);
  }

  @Post('messages/send')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  send(@CurrentUser() user: AuthenticatedUser, @Body() dto: MailContentDto) {
    return this.mail.send(user.id, dto);
  }

  @Post('mock/incoming')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  incoming(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MockIncomingDto,
  ) {
    return this.mail.mockIncoming(user.id, dto);
  }

  @Patch('messages/:id/read')
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.mail.markRead(user.id, id);
  }

  @Patch('messages/:id/move')
  move(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveMailDto,
  ) {
    return this.mail.move(user.id, id, dto.folder);
  }
}

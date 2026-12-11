import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  DirectReactionDto,
  DirectoryQueryDto,
  MessagePageDto,
  MessageSearchDto,
  SendDirectMessageDto,
  StartDirectConversationDto,
} from './neo-connect.dto';
import { NeoConnectService } from './neo-connect.service';

@Controller('neo-connect')
@UseGuards(JwtAuthGuard)
export class NeoConnectController {
  constructor(private readonly service: NeoConnectService) {}

  @Get('directory')
  directory(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DirectoryQueryDto,
  ) {
    return this.service.directory(user.id, query.search);
  }

  @Get('conversations')
  conversations(@CurrentUser() user: AuthenticatedUser) {
    return this.service.conversations(user.id);
  }

  @Get('messages/search')
  search(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MessageSearchDto,
  ) {
    return this.service.search(user.id, query.q);
  }

  @Get('saved')
  saved(@CurrentUser() user: AuthenticatedUser) {
    return this.service.saved(user.id);
  }

  @Post('conversations')
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: StartDirectConversationDto,
  ) {
    return this.service.start(user.id, dto.recipientId);
  }

  @Get('conversations/:id/messages')
  messages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() page: MessagePageDto,
  ) {
    return this.service.messages(user.id, id, page.before);
  }

  @Get('conversations/:id/messages/:messageId/replies')
  replies(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Query() page: MessagePageDto,
  ) {
    return this.service.replies(user.id, id, messageId, page.before);
  }

  @Post('conversations/:id/messages')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendDirectMessageDto,
  ) {
    return this.service.send(user.id, id, dto);
  }

  @Put('conversations/:id/messages/:messageId/reactions')
  react(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() dto: DirectReactionDto,
  ) {
    return this.service.react(user.id, id, messageId, dto.emoji);
  }

  @Delete('conversations/:id/messages/:messageId/reactions')
  unreact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() dto: DirectReactionDto,
  ) {
    return this.service.unreact(user.id, id, messageId, dto.emoji);
  }

  @Put('conversations/:id/messages/:messageId/saved')
  save(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    return this.service.save(user.id, id, messageId);
  }

  @Delete('conversations/:id/messages/:messageId/saved')
  unsave(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    return this.service.unsave(user.id, id, messageId);
  }

  @Post('conversations/:id/read')
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.read(user.id, id);
  }
}

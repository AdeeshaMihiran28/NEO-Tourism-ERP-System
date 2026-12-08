import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { getRequestMetadata } from '../../common/request-metadata';
import { SendMetaMessageDto } from './dto/send-meta-message.dto';
import { MetaInboxService } from './meta-inbox.service';

@Controller('leads/:leadId/meta-conversations')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class MetaInboxController {
  constructor(private readonly inbox: MetaInboxService) {}

  @Get()
  @Permissions('lead.view')
  findForLead(
    @Param('leadId', new ParseUUIDPipe()) leadId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.inbox.findForLead(leadId, user);
  }

  @Post(':conversationId/replies')
  @Permissions('meta.message.reply')
  reply(
    @Param('leadId', new ParseUUIDPipe()) leadId: string,
    @Param('conversationId', new ParseUUIDPipe()) conversationId: string,
    @Body() dto: SendMetaMessageDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.inbox.reply(
      leadId,
      conversationId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }
}

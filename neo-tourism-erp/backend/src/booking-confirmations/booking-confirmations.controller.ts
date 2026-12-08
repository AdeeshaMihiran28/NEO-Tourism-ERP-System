import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { BookingChecklistItemType } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { getRequestMetadata } from '../common/request-metadata';
import { BookingConfirmationsService } from './booking-confirmations.service';
import {
  AddChecklistEvidenceDto,
  CreateBookingTemplateDto,
  CreateBookingTemplateVersionDto,
  GenerateBookingConfirmationDto,
  LinkBookingReplyDto,
  MockIncomingReplyDto,
  RecordCustomerApprovalDto,
  SendBookingCommunicationDto,
  TemplateQueryDto,
  UpdateBookingProtectionDto,
  UpdateBookingTemplateDto,
} from './dto/booking-confirmation.dto';

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class BookingConfirmationsController {
  constructor(private readonly service: BookingConfirmationsService) {}

  @Get('booking-confirmations/provider-status')
  @Permissions('booking_confirmation.view')
  providerStatus() {
    return this.service.providerStatus();
  }

  @Get('booking-confirmations/templates')
  @Permissions('booking_confirmation.view')
  templates(
    @Query() query: TemplateQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.listTemplates(query, user);
  }

  @Post('booking-confirmations/templates')
  @Permissions('booking_template.manage')
  createTemplate(
    @Body() dto: CreateBookingTemplateDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.createTemplate(dto, user, getRequestMetadata(request));
  }

  @Post('booking-confirmations/templates/:templateId/versions')
  @Permissions('booking_template.manage')
  createVersion(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() dto: CreateBookingTemplateVersionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.createTemplateVersion(
      templateId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(
    'booking-confirmations/templates/:templateId/versions/:versionId/approve',
  )
  @Permissions('booking_template.approve')
  approveVersion(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.approveTemplateVersion(
      templateId,
      versionId,
      user,
      getRequestMetadata(request),
    );
  }

  @Patch('booking-confirmations/templates/:templateId')
  @Permissions('booking_template.manage')
  updateTemplate(
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body() dto: UpdateBookingTemplateDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.updateTemplate(
      templateId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Get('bookings/:bookingId/communications')
  @Permissions('booking_confirmation.view')
  workspace(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.workspace(bookingId, user);
  }

  @Post('bookings/:bookingId/communications/generate')
  @Permissions('booking_confirmation.generate')
  generate(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: GenerateBookingConfirmationDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.generate(
      bookingId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post('bookings/:bookingId/communications/:communicationId/send')
  @Permissions('booking_confirmation.send')
  send(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Param('communicationId', ParseUUIDPipe) communicationId: string,
    @Body() dto: SendBookingCommunicationDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.send(
      bookingId,
      communicationId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post('booking-confirmations/mock-replies')
  @Permissions('booking_communication.reply_link')
  mockReply(
    @Body() dto: MockIncomingReplyDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.receiveMockReply(
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post('booking-confirmations/replies/:communicationId/link')
  @Permissions('booking_communication.reply_link')
  linkReply(
    @Param('communicationId', ParseUUIDPipe) communicationId: string,
    @Body() dto: LinkBookingReplyDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.linkReply(
      communicationId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post('bookings/:bookingId/customer-approvals')
  @Permissions('customer_approval.review')
  approval(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RecordCustomerApprovalDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.recordApproval(
      bookingId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post('bookings/:bookingId/checklist/:itemType/evidence')
  @Permissions('booking.checklist.evidence')
  evidence(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Param('itemType', new ParseEnumPipe(BookingChecklistItemType))
    itemType: BookingChecklistItemType,
    @Body() dto: AddChecklistEvidenceDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.addChecklistEvidence(
      bookingId,
      itemType,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Patch('bookings/:bookingId/protection')
  @Permissions('booking.protection.manage')
  protection(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: UpdateBookingProtectionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.service.updateProtection(
      bookingId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }
}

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
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { getRequestMetadata } from '../common/request-metadata';
import {
  ApplyPnrDto,
  PreviewBookingPnrDto,
  PreviewPnrDto,
} from './dto/pnr.dto';
import { PnrService } from './pnr.service';

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PnrController {
  constructor(private readonly pnr: PnrService) {}

  @Post('sale-submissions/:saleId/products/:productId/pnr/preview')
  previewSale(
    @Param('saleId', new ParseUUIDPipe()) saleId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() dto: PreviewPnrDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pnr.previewSale(saleId, productId, dto, user);
  }

  @Post('sale-submissions/:saleId/products/:productId/pnr/apply')
  applySale(
    @Param('saleId', new ParseUUIDPipe()) saleId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() dto: ApplyPnrDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.pnr.applySale(
      saleId,
      productId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Get('sale-submissions/:saleId/products/:productId/pnr/imports')
  listSale(
    @Param('saleId', new ParseUUIDPipe()) saleId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pnr.listSale(saleId, productId, user);
  }

  @Get('sale-submissions/:saleId/products/:productId/pnr/imports/:importId')
  getSale(
    @Param('saleId', new ParseUUIDPipe()) saleId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Param('importId', new ParseUUIDPipe()) importId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pnr.getSaleImport(saleId, productId, importId, user);
  }

  @Post('bookings/:bookingId/pnr/preview')
  previewBooking(
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: PreviewBookingPnrDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pnr.previewBooking(bookingId, dto, user);
  }

  @Post('bookings/:bookingId/pnr/apply')
  applyBooking(
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: ApplyPnrDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.pnr.applyBooking(
      bookingId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Get('bookings/:bookingId/pnr/imports')
  listBooking(
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pnr.listBooking(bookingId, user);
  }

  @Get('bookings/:bookingId/pnr/imports/:importId')
  getBooking(
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Param('importId', new ParseUUIDPipe()) importId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pnr.getBookingImport(bookingId, importId, user);
  }
}

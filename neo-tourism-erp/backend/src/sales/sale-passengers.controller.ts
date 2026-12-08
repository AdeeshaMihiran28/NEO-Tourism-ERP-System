import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { getRequestMetadata } from '../common/request-metadata';
import {
  SaveSalePassengerDto,
  VerifySalePassengerDto,
} from './dto/sale-passenger.dto';
import { SalePassengersService } from './sale-passengers.service';
import type { UploadedSaleProductFile } from './sales.service';

const passportUpload = FileInterceptor('file', {
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!['image/jpeg', 'image/png'].includes(file.mimetype)) {
      callback(
        new BadRequestException(
          'Only JPEG and PNG passport images are allowed.',
        ),
        false,
      );
      return;
    }
    callback(null, true);
  },
});

@Controller('sale-submissions')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SalePassengersController {
  constructor(private readonly passengers: SalePassengersService) {}

  @Get(':id/passengers/available')
  @Permissions('sale.view_own')
  available(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.passengers.listAvailable(id, user);
  }

  @Post(':id/passengers')
  @Permissions('sale.edit_own')
  create(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SaveSalePassengerDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.passengers.create(id, dto, user, getRequestMetadata(request));
  }

  @Patch(':id/passengers/:passengerId')
  @Permissions('sale.edit_own')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('passengerId', new ParseUUIDPipe()) passengerId: string,
    @Body() dto: SaveSalePassengerDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.passengers.update(
      id,
      passengerId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Delete(':id/passengers/:passengerId')
  @Permissions('sale.edit_own')
  remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('passengerId', new ParseUUIDPipe()) passengerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.passengers.remove(
      id,
      passengerId,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/passengers/:passengerId/passport')
  @Permissions('sale.edit_own')
  @UseInterceptors(passportUpload)
  extractPassport(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('passengerId', new ParseUUIDPipe()) passengerId: string,
    @UploadedFile() file: UploadedSaleProductFile,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.passengers.extractPassport(
      id,
      passengerId,
      file,
      user,
      getRequestMetadata(request),
    );
  }

  @Patch(':id/passengers/:passengerId/verify')
  @Permissions('sale.edit_own')
  verify(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('passengerId', new ParseUUIDPipe()) passengerId: string,
    @Body() dto: VerifySalePassengerDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.passengers.verify(
      id,
      passengerId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Get(':id/passengers/:passengerId/passport/:documentId')
  async passport(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('passengerId', new ParseUUIDPipe()) passengerId: string,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const document = await this.passengers.getPassport(
      id,
      passengerId,
      documentId,
      user,
    );
    response.setHeader('Content-Type', document.fileType);
    response.setHeader('Content-Length', document.fileSize);
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(document.content));
  }
}

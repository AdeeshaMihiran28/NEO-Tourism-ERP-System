import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ArchiveMediaDto, UploadMediaDto } from './media.dto';
import { MediaService } from './media.service';
import type { MarketingUpload } from './media-validation';

const limit = { limits: { fileSize: 10 * 1024 * 1024, files: 1 } };

@Controller('marketing/assets')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get()
  @Permissions('marketing.content.view')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('archived') archived?: string,
  ) {
    return this.media.list(user.id, archived === 'true');
  }

  @Post()
  @Permissions('marketing.content.create')
  @UseInterceptors(FileInterceptor('file', limit))
  upload(
    @UploadedFile() file: MarketingUpload | undefined,
    @Body() dto: UploadMediaDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.media.upload(file, dto, user.id);
  }

  @Post('batch')
  @Permissions('marketing.content.create')
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: { fileSize: 10 * 1024 * 1024, files: 10 },
    }),
  )
  async uploadMany(
    @UploadedFiles() files: MarketingUpload[],
    @Body() dto: UploadMediaDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!files?.length) return [];
    return Promise.all(
      files.map((file) => this.media.upload(file, dto, user.id)),
    );
  }

  @Get(':id/file')
  @Permissions('marketing.content.view')
  async file(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() response: Response,
  ) {
    const file = await this.media.file(id, user.id);
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(Buffer.from(file.content));
  }

  @Patch(':id/archive')
  @Permissions('marketing.content.edit')
  archive(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ArchiveMediaDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.media.archive(id, user.id, dto.archived);
  }
}

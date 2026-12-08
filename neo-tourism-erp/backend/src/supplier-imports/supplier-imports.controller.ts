import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { getRequestMetadata } from '../common/request-metadata';
import {
  ApproveSupplierImportDto,
  CreateSupplierFileImportDto,
  CreateSupplierTextImportDto,
  MatchSupplierImportDto,
  RejectSupplierImportDto,
  SupplierImportQueryDto,
} from './dto/supplier-import.dto';
import type { UploadedSupplierFile } from './supplier-import.types';
import { SupplierImportsService } from './supplier-imports.service';

const supplierFiles = FilesInterceptor('files', 6, {
  limits: { files: 6, fileSize: 10 * 1024 * 1024 },
});

@Controller('supplier-imports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SupplierImportsController {
  constructor(private readonly imports: SupplierImportsService) {}

  @Get('suppliers')
  @Permissions('supplier_import.view')
  suppliers() {
    return this.imports.suppliers();
  }

  @Get()
  @Permissions('supplier_import.view')
  list(@Query() query: SupplierImportQueryDto) {
    return this.imports.list(query);
  }

  @Get(':id')
  @Permissions('supplier_import.view')
  detail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.imports.detail(id);
  }

  @Post('text')
  @Permissions('supplier_import.create')
  createText(
    @Body() dto: CreateSupplierTextImportDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.createText(dto, user, getRequestMetadata(request));
  }

  @Post('files')
  @Permissions('supplier_import.create')
  @UseInterceptors(supplierFiles)
  createFiles(
    @Body() dto: CreateSupplierFileImportDto,
    @UploadedFiles() files: UploadedSupplierFile[] | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.createFiles(
      dto,
      files ?? [],
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/match')
  @Permissions('supplier_import.approve')
  match(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MatchSupplierImportDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.match(id, dto, user, getRequestMetadata(request));
  }

  @Post(':id/approve')
  @Permissions('supplier_import.approve')
  approve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApproveSupplierImportDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.approve(id, dto, user, getRequestMetadata(request));
  }

  @Post(':id/reject')
  @Permissions('supplier_import.approve')
  reject(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectSupplierImportDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.reject(id, dto, user, getRequestMetadata(request));
  }

  @Get(':id/attachments/:attachmentId')
  @Permissions('supplier_import.view')
  async attachment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('attachmentId', new ParseUUIDPipe()) attachmentId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const attachment = await this.imports.attachment(id, attachmentId);
    response.setHeader('Content-Type', attachment.fileType);
    response.setHeader('Content-Length', attachment.fileSize);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(attachment.content));
  }
}

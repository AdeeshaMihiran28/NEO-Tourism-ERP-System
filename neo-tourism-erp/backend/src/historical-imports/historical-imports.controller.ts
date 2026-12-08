import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
  ConfigureHistoricalImportDto,
  HistoricalColumnsQueryDto,
  HistoricalImportQueryDto,
  ResolveHistoricalImportRowDto,
  UploadHistoricalImportDto,
} from './dto/historical-import.dto';
import type { UploadedHistoricalFile } from './historical-import.types';
import { HistoricalImportsService } from './historical-imports.service';

const historicalUpload = FileInterceptor('file', {
  limits: { files: 1, fileSize: 10 * 1024 * 1024 },
});

@Controller('historical-imports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class HistoricalImportsController {
  constructor(private readonly imports: HistoricalImportsService) {}

  @Get()
  @Permissions('historical_import.view')
  list(
    @Query() query: HistoricalImportQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.imports.list(query, user);
  }

  @Post()
  @Permissions('historical_import.create')
  @UseInterceptors(historicalUpload)
  upload(
    @Body() dto: UploadHistoricalImportDto,
    @UploadedFile() file: UploadedHistoricalFile | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.upload(dto, file, user, getRequestMetadata(request));
  }

  @Get(':id')
  @Permissions('historical_import.view')
  detail(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.imports.detail(id, user);
  }

  @Patch(':id/configuration')
  @Permissions('historical_import.create')
  configure(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ConfigureHistoricalImportDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.configure(id, dto, user, getRequestMetadata(request));
  }

  @Get(':id/columns')
  @Permissions('historical_import.view')
  columns(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: HistoricalColumnsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.imports.columns(id, query, user);
  }

  @Post(':id/request-approval')
  @Permissions('historical_import.create')
  requestApproval(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.requestApproval(id, user, getRequestMetadata(request));
  }

  @Post(':id/rows/:rowId/resolve')
  @Permissions('historical_import.approve')
  resolveRow(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('rowId', new ParseUUIDPipe()) rowId: string,
    @Body() dto: ResolveHistoricalImportRowDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.resolveRow(
      id,
      rowId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/approve')
  @Permissions('historical_import.approve')
  approve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.approve(id, user, getRequestMetadata(request));
  }

  @Post(':id/execute')
  @Permissions('historical_import.execute')
  execute(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.imports.execute(id, user, getRequestMetadata(request));
  }

  @Get(':id/source')
  @Permissions('historical_import.source.download')
  async source(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const source = await this.imports.source(id, user);
    response.setHeader('Content-Type', source.fileType);
    response.setHeader('Content-Length', source.fileSize);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(source.fileName)}`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(source.content));
  }

  @Get(':id/validation.csv')
  @Permissions('historical_import.view')
  async validationCsv(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const content = await this.imports.validationCsv(id, user);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="historical-import-${id}-validation.csv"`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(content);
  }
}

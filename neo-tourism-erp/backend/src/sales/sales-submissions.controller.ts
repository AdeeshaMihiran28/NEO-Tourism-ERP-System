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
import { SaleSubmissionQueryDto } from './dto/sale-submission-query.dto';
import { ReassignAdminSaleDto } from './dto/admin-sale-assignment.dto';
import {
  SaveSaleInstallmentDto,
  SaveSalePaymentEntryDto,
} from './dto/sale-payment.dto';
import { SaveSaleProductDto } from './dto/sale-product.dto';
import { UpdateSaleSubmissionDto } from './dto/update-sale-submission.dto';
import { SalesService, type UploadedSaleProductFile } from './sales.service';

const screenshotUpload = FileInterceptor('file', {
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      callback(
        new BadRequestException(
          'Only JPEG, PNG and WebP screenshots are allowed.',
        ),
        false,
      );
      return;
    }
    callback(null, true);
  },
});

const paymentEvidenceUpload = FileInterceptor('file', {
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (
      !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(
        file.mimetype,
      )
    ) {
      callback(
        new BadRequestException(
          'Only JPEG, PNG, WebP and PDF payment evidence is allowed.',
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
export class SalesSubmissionsController {
  constructor(private readonly salesService: SalesService) {}

  @Get('my')
  @Permissions('sale.view_own')
  findMine(
    @Query() query: SaleSubmissionQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.salesService.findMine(user.id, query);
  }

  @Get('suppliers')
  @Permissions('sale.view_own')
  listSuppliers() {
    return this.salesService.listSuppliers();
  }

  @Get(':id')
  findOne(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.salesService.findOne(id, user);
  }

  @Patch(':id')
  @Permissions('sale.edit_own')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSaleSubmissionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.update(id, dto, user, getRequestMetadata(request));
  }

  @Post(':id/products')
  @Permissions('sale.edit_own')
  createProduct(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SaveSaleProductDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.createProduct(
      id,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Patch(':id/products/:productId')
  @Permissions('sale.edit_own')
  updateProduct(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() dto: SaveSaleProductDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.updateProduct(
      id,
      productId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Delete(':id/products/:productId')
  @Permissions('sale.edit_own')
  deleteProduct(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.deleteProduct(
      id,
      productId,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/products/:productId/attachments')
  @Permissions('sale.edit_own')
  @UseInterceptors(screenshotUpload)
  addProductAttachment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @UploadedFile() file: UploadedSaleProductFile | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.addProductAttachment(
      id,
      productId,
      file,
      user,
      getRequestMetadata(request),
    );
  }

  @Get(':id/products/:productId/attachments/:attachmentId')
  async getProductAttachment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Param('attachmentId', new ParseUUIDPipe()) attachmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const attachment = await this.salesService.getProductAttachment(
      id,
      productId,
      attachmentId,
      user,
    );
    response.setHeader('Content-Type', attachment.fileType);
    response.setHeader('Content-Length', attachment.fileSize);
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(attachment.content));
  }

  @Delete(':id/products/:productId/attachments/:attachmentId')
  @Permissions('sale.edit_own')
  deleteProductAttachment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Param('attachmentId', new ParseUUIDPipe()) attachmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.deleteProductAttachment(
      id,
      productId,
      attachmentId,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/payments')
  @Permissions('sale.edit_own')
  createPaymentEntry(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SaveSalePaymentEntryDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.createPaymentEntry(
      id,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Patch(':id/payments/:paymentEntryId')
  @Permissions('sale.edit_own')
  updatePaymentEntry(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('paymentEntryId', new ParseUUIDPipe()) paymentEntryId: string,
    @Body() dto: SaveSalePaymentEntryDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.updatePaymentEntry(
      id,
      paymentEntryId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Delete(':id/payments/:paymentEntryId')
  @Permissions('sale.edit_own')
  deletePaymentEntry(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('paymentEntryId', new ParseUUIDPipe()) paymentEntryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.deletePaymentEntry(
      id,
      paymentEntryId,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/installments')
  @Permissions('sale.edit_own')
  createInstallment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SaveSaleInstallmentDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.createInstallment(
      id,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Patch(':id/installments/:installmentId')
  @Permissions('sale.edit_own')
  updateInstallment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('installmentId', new ParseUUIDPipe()) installmentId: string,
    @Body() dto: SaveSaleInstallmentDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.updateInstallment(
      id,
      installmentId,
      dto,
      user,
      getRequestMetadata(request),
    );
  }

  @Delete(':id/installments/:installmentId')
  @Permissions('sale.edit_own')
  deleteInstallment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('installmentId', new ParseUUIDPipe()) installmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.deleteInstallment(
      id,
      installmentId,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/payments/:paymentEntryId/evidence')
  @Permissions('sale.edit_own')
  @UseInterceptors(paymentEvidenceUpload)
  addPaymentEvidence(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('paymentEntryId', new ParseUUIDPipe()) paymentEntryId: string,
    @UploadedFile() file: UploadedSaleProductFile | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.addPaymentEvidence(
      id,
      paymentEntryId,
      file,
      user,
      getRequestMetadata(request),
    );
  }

  @Get(':id/payments/:paymentEntryId/evidence/:evidenceId')
  async getPaymentEvidence(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('paymentEntryId', new ParseUUIDPipe()) paymentEntryId: string,
    @Param('evidenceId', new ParseUUIDPipe()) evidenceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const evidence = await this.salesService.getPaymentEvidence(
      id,
      paymentEntryId,
      evidenceId,
      user,
    );
    response.setHeader('Content-Type', evidence.fileType);
    response.setHeader('Content-Length', evidence.fileSize);
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(evidence.fileName)}`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(evidence.content));
  }

  @Delete(':id/payments/:paymentEntryId/evidence/:evidenceId')
  @Permissions('sale.edit_own')
  deletePaymentEvidence(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('paymentEntryId', new ParseUUIDPipe()) paymentEntryId: string,
    @Param('evidenceId', new ParseUUIDPipe()) evidenceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.deletePaymentEvidence(
      id,
      paymentEntryId,
      evidenceId,
      user,
      getRequestMetadata(request),
    );
  }

  @Post(':id/submit')
  @Permissions('sale.submit')
  submit(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.submit(id, user, getRequestMetadata(request));
  }

  @Post(':id/accept')
  @Permissions('admin.sale.accept')
  accept(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.accept(id, user, getRequestMetadata(request));
  }
}

@Controller('admin')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminSalesController {
  constructor(private readonly salesService: SalesService) {}

  @Get('sales-queue')
  @Permissions('admin.sale_queue.view')
  findQueue(@Query() query: SaleSubmissionQueryDto) {
    return this.salesService.findAdminQueue(query);
  }

  @Get('sales-queue/assignees')
  @Permissions('admin.sale.reassign')
  assignees() {
    return this.salesService.listAdminAssignees();
  }

  @Post('sales-queue/:id/claim')
  @Permissions('admin.sale.claim')
  claim(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.claimForAdmin(
      id,
      user,
      getRequestMetadata(request),
    );
  }

  @Post('sales-queue/:id/reassign')
  @Permissions('admin.sale.reassign')
  reassign(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReassignAdminSaleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.salesService.reassignAdmin(
      id,
      dto,
      user,
      getRequestMetadata(request),
    );
  }
}

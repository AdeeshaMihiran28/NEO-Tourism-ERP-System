import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type SaleSubmission } from '../../generated/prisma/client';
import {
  LeadActivityType,
  LeadStatus,
  NotificationType,
  SalePaymentEntryStatus,
  SaleSubmissionStatus,
} from '../../generated/prisma/enums';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { isUniqueConstraintError } from '../common/prisma-errors';
import type { RequestMetadata } from '../common/request-metadata';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { SaleSubmissionQueryDto } from './dto/sale-submission-query.dto';
import type {
  SaveSaleInstallmentDto,
  SaveSalePaymentEntryDto,
} from './dto/sale-payment.dto';
import type { SaveSaleProductDto } from './dto/sale-product.dto';
import type { UpdateSaleSubmissionDto } from './dto/update-sale-submission.dto';
import type { ReassignAdminSaleDto } from './dto/admin-sale-assignment.dto';

const ACTIVE_SALE_LEAD_STATUSES: LeadStatus[] = [
  LeadStatus.HANDLING,
  LeadStatus.QUOTING,
  LeadStatus.FOLLOW_UP,
  LeadStatus.CALLBACK,
  LeadStatus.GOING_TO_BOOK,
];

const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

const personSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  department: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

const customerSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  secondaryEmail: true,
  phone: true,
  secondaryPhone: true,
  customerType: true,
} satisfies Prisma.CustomerSelect;

const submissionInclude = {
  customer: { select: customerSelect },
  submittedBy: { select: personSelect },
  adminOwner: { select: personSelect },
  lead: {
    select: {
      id: true,
      status: true,
      destination: true,
      travelDate: true,
      summary: true,
      salesNotes: true,
      source: true,
      assignedUserId: true,
    },
  },
  booking: { select: { id: true, folderNumber: true } },
  products: {
    include: {
      supplier: {
        select: { id: true, name: true, supplierType: true },
      },
      references: { orderBy: { createdAt: 'asc' as const } },
      attachments: {
        select: {
          id: true,
          fileName: true,
          fileType: true,
          fileSize: true,
          createdAt: true,
          uploadedBy: { select: personSelect },
        },
        orderBy: { createdAt: 'asc' as const },
      },
      passengers: {
        include: {
          passenger: {
            select: {
              id: true,
              firstName: true,
              middleName: true,
              lastName: true,
              passengerType: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'asc' as const },
  },
  paymentEntries: {
    include: {
      evidence: {
        select: {
          id: true,
          fileName: true,
          fileType: true,
          fileSize: true,
          createdAt: true,
          uploadedBy: { select: personSelect },
        },
        orderBy: { createdAt: 'asc' as const },
      },
    },
    orderBy: [{ paymentDate: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  installments: {
    orderBy: [{ dueDate: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  passengers: {
    include: {
      passportDocument: {
        select: {
          id: true,
          fileName: true,
          fileType: true,
          fileSize: true,
          extraction: true,
          ocrConfidence: true,
          mrzChecksumValid: true,
          status: true,
          createdAt: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.SaleSubmissionInclude;

const productInclude = {
  supplier: { select: { id: true, name: true, supplierType: true } },
  references: { orderBy: { createdAt: 'asc' as const } },
  attachments: {
    select: {
      id: true,
      fileName: true,
      fileType: true,
      fileSize: true,
      createdAt: true,
      uploadedBy: { select: personSelect },
    },
    orderBy: { createdAt: 'asc' as const },
  },
  passengers: {
    include: {
      passenger: {
        select: {
          id: true,
          firstName: true,
          middleName: true,
          lastName: true,
          passengerType: true,
        },
      },
    },
  },
} satisfies Prisma.SaleSubmissionProductInclude;

const paymentEntryInclude = {
  evidence: {
    select: {
      id: true,
      fileName: true,
      fileType: true,
      fileSize: true,
      createdAt: true,
      uploadedBy: { select: personSelect },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.SalePaymentEntryInclude;

export interface UploadedSaleProductFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async startSaleMade(
    leadId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const lead = await transaction.lead.findUnique({
          where: { id: leadId },
          include: {
            customer: { select: customerSelect },
            saleSubmission: { select: { id: true, status: true } },
            activities: {
              where: { type: LeadActivityType.NOTE_ADDED },
              orderBy: { createdAt: 'desc' },
              take: 20,
              select: { metadata: true },
            },
          },
        });
        if (!lead) throw new NotFoundException('Lead not found.');
        this.assertCanManageLead(lead.assignedUserId, user);
        if (!ACTIVE_SALE_LEAD_STATUSES.includes(lead.status)) {
          throw new ConflictException(
            'The Sale Done workflow can only be started from an active sales stage.',
          );
        }
        if (lead.saleSubmission) {
          throw new ConflictException(
            'A Sale Submission already exists for this lead.',
          );
        }

        const quotation = lead.activities
          .map((activity) => activity.metadata)
          .find(
            (metadata) =>
              metadata &&
              typeof metadata === 'object' &&
              !Array.isArray(metadata) &&
              metadata.kind === 'QUOTATION',
          ) as Prisma.JsonObject | undefined;
        const sellingPrice = this.quotationAmount(quotation?.quotedSellingFare);
        const estimatedCostOfSale = this.quotationAmount(quotation?.netFare);
        const submission = await transaction.saleSubmission.create({
          data: {
            leadId: lead.id,
            customerId: lead.customerId,
            submittedByUserId: user.id,
            destination: lead.destination,
            travelStartDate: lead.travelDate,
            sellingPrice,
            estimatedCostOfSale,
            salesNotes: lead.salesNotes,
          },
          include: submissionInclude,
        });
        await transaction.marketingAttribution.updateMany({
          where: { leadId: lead.id, isActive: true },
          data: { saleSubmissionId: submission.id },
        });
        await transaction.leadActivity.create({
          data: {
            leadId,
            userId: user.id,
            type: LeadActivityType.SALE_MADE_STARTED,
            description: 'Sale Done workflow started and Payment Card created.',
            metadata: { saleSubmissionId: submission.id },
          },
        });
        await this.auditService.log(
          {
            actorUserId: user.id,
            entityType: 'SaleSubmission',
            entityId: submission.id,
            action: 'SALE_MADE_STARTED',
            newValues: this.snapshot(submission),
            metadata: { leadId, customerId: lead.customerId },
            requestMetadata,
          },
          transaction,
        );
        return submission;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A Sale Submission already exists for this lead.',
        );
      }
      throw error;
    }
  }

  async findOne(id: string, user: AuthenticatedUser) {
    const submission = await this.prisma.saleSubmission.findUnique({
      where: { id },
      include: submissionInclude,
    });
    if (!submission) throw new NotFoundException('Sale Submission not found.');
    this.assertCanView(submission.submittedByUserId, user);
    return submission;
  }

  async findMine(userId: string, query: SaleSubmissionQueryDto) {
    const where: Prisma.SaleSubmissionWhereInput = {
      submittedByUserId: userId,
      ...(query.status && { status: query.status }),
    };
    return this.findPage(where, query, [{ updatedAt: 'desc' }, { id: 'desc' }]);
  }

  findAdminQueue(query: SaleSubmissionQueryDto) {
    return this.findPage(
      { status: SaleSubmissionStatus.SUBMITTED_TO_ADMIN },
      query,
      [{ submittedAt: 'asc' }, { id: 'asc' }],
    );
  }

  listAdminAssignees() {
    return this.prisma.user.findMany({
      where: {
        isActive: true,
        roles: {
          some: {
            role: {
              permissions: {
                some: { permission: { code: 'admin.sale.claim' } },
              },
            },
          },
        },
      },
      select: personSelect,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
    });
  }

  async claimForAdmin(
    id: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.saleSubmission.findUnique({
        where: { id },
        include: submissionInclude,
      });
      if (!existing) throw new NotFoundException('Sale Submission not found.');
      if (existing.status !== SaleSubmissionStatus.SUBMITTED_TO_ADMIN) {
        throw new ConflictException('Only submitted sales can be claimed.');
      }
      if (existing.adminOwnerId === user.id) return existing;
      const now = new Date();
      const claimed = await transaction.saleSubmission.updateMany({
        where: {
          id,
          status: SaleSubmissionStatus.SUBMITTED_TO_ADMIN,
          adminOwnerId: null,
        },
        data: { adminOwnerId: user.id, adminClaimedAt: now },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'This Payment Card has already been claimed by another Admin.',
        );
      }
      await transaction.leadActivity.create({
        data: {
          leadId: existing.leadId,
          userId: user.id,
          type: LeadActivityType.SALE_CLAIMED_BY_ADMIN,
          description: 'Sale Payment Card claimed for Admin processing.',
          metadata: { saleSubmissionId: id, adminOwnerId: user.id },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmission',
          entityId: id,
          action: 'SALE_CLAIMED_BY_ADMIN',
          oldValues: { adminOwnerId: null, adminClaimedAt: null },
          newValues: {
            adminOwnerId: user.id,
            adminClaimedAt: now.toISOString(),
          },
          metadata: { leadId: existing.leadId },
          requestMetadata,
        },
        transaction,
      );
      return transaction.saleSubmission.findUniqueOrThrow({
        where: { id },
        include: submissionInclude,
      });
    });
  }

  async reassignAdmin(
    id: string,
    dto: ReassignAdminSaleDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.saleSubmission.findUnique({
        where: { id },
        include: submissionInclude,
      });
      if (!existing) throw new NotFoundException('Sale Submission not found.');
      if (existing.status !== SaleSubmissionStatus.SUBMITTED_TO_ADMIN) {
        throw new ConflictException(
          'Only submitted sales can be reassigned before acceptance.',
        );
      }
      if (!existing.adminOwnerId) {
        throw new ConflictException(
          'Claim this Payment Card before reassigning it.',
        );
      }
      if (existing.adminOwnerId === dto.newAdminOwnerId) {
        throw new ConflictException(
          'The selected Admin already owns this Payment Card.',
        );
      }
      const target = await transaction.user.findFirst({
        where: {
          id: dto.newAdminOwnerId,
          isActive: true,
          roles: {
            some: {
              role: {
                permissions: {
                  some: { permission: { code: 'admin.sale.claim' } },
                },
              },
            },
          },
        },
        select: personSelect,
      });
      if (!target) {
        throw new BadRequestException(
          'The selected user is not an active Admin sale assignee.',
        );
      }
      const previousAdminOwnerId = existing.adminOwnerId;
      const now = new Date();
      const changed = await transaction.saleSubmission.updateMany({
        where: { id, adminOwnerId: previousAdminOwnerId },
        data: { adminOwnerId: target.id, adminClaimedAt: now },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'The Payment Card assignment changed. Refresh and try again.',
        );
      }
      await transaction.leadActivity.create({
        data: {
          leadId: existing.leadId,
          userId: user.id,
          type: LeadActivityType.SALE_REASSIGNED_BY_ADMIN,
          description: 'Sale Payment Card reassigned to another Admin.',
          metadata: {
            saleSubmissionId: id,
            previousAdminOwnerId,
            newAdminOwnerId: target.id,
            reason: dto.reason.trim(),
          },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmission',
          entityId: id,
          action: 'SALE_REASSIGNED_BY_ADMIN',
          oldValues: { adminOwnerId: previousAdminOwnerId },
          newValues: {
            adminOwnerId: target.id,
            adminClaimedAt: now.toISOString(),
          },
          metadata: { leadId: existing.leadId, reason: dto.reason.trim() },
          requestMetadata,
        },
        transaction,
      );
      await this.notificationsService.create(
        {
          userId: target.id,
          type: NotificationType.SALE_REASSIGNED,
          title: 'Admin Payment Card Assigned',
          message: `A Payment Card for ${existing.customer.firstName} ${existing.customer.lastName} was assigned to you.`,
          entityType: 'SaleSubmission',
          entityId: id,
          metadata: { leadId: existing.leadId },
        },
        transaction,
      );
      return transaction.saleSubmission.findUniqueOrThrow({
        where: { id },
        include: submissionInclude,
      });
    });
  }

  async update(
    id: string,
    dto: UpdateSaleSubmissionDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!Object.keys(dto).length) {
      throw new BadRequestException(
        'At least one Payment Card field is required.',
      );
    }
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.saleSubmission.findUnique({
        where: { id },
      });
      if (!existing) throw new NotFoundException('Sale Submission not found.');
      this.assertOwner(existing.submittedByUserId, user);
      if (existing.status !== SaleSubmissionStatus.DRAFT) {
        throw new ConflictException(
          'Only draft Sale Submissions can be edited.',
        );
      }

      const travelStartDate = dto.travelStartDate
        ? this.parseDate(dto.travelStartDate)
        : existing.travelStartDate;
      const travelEndDate = dto.travelEndDate
        ? this.parseDate(dto.travelEndDate)
        : existing.travelEndDate;
      this.assertTravelDates(travelStartDate, travelEndDate);
      const submission = await transaction.saleSubmission.update({
        where: { id },
        data: {
          ...(dto.destination !== undefined && {
            destination: dto.destination.trim(),
          }),
          ...(dto.travelStartDate !== undefined && { travelStartDate }),
          ...(dto.travelEndDate !== undefined && { travelEndDate }),
          ...(dto.sellingPrice !== undefined && {
            sellingPrice: dto.sellingPrice,
          }),
          ...(dto.estimatedCostOfSale !== undefined && {
            estimatedCostOfSale: dto.estimatedCostOfSale,
          }),
          ...(dto.depositAmount !== undefined && {
            depositAmount: dto.depositAmount,
          }),
          ...(dto.paymentType !== undefined && {
            paymentType: dto.paymentType,
          }),
          ...(dto.initialPaymentAmount !== undefined && {
            initialPaymentAmount: dto.initialPaymentAmount,
          }),
          ...(dto.finalBalancePaymentDate !== undefined && {
            finalBalancePaymentDate: this.parseDate(
              dto.finalBalancePaymentDate,
            ),
          }),
          ...(dto.paymentArrangementNotes !== undefined && {
            paymentArrangementNotes: dto.paymentArrangementNotes.trim() || null,
          }),
          ...(dto.currency !== undefined && {
            currency: dto.currency.toUpperCase(),
          }),
          ...(dto.paymentMethod !== undefined && {
            paymentMethod: dto.paymentMethod,
          }),
          ...(dto.paymentReference !== undefined && {
            paymentReference: dto.paymentReference.trim() || null,
          }),
          ...(dto.salesNotes !== undefined && {
            salesNotes: dto.salesNotes.trim() || null,
          }),
          ...(dto.passengerInformation !== undefined && {
            passengerInformation: dto.passengerInformation.trim() || null,
          }),
        },
        include: submissionInclude,
      });
      this.assertDeposit(
        submission.sellingPrice?.toString(),
        submission.depositAmount?.toString(),
      );
      await transaction.leadActivity.create({
        data: {
          leadId: existing.leadId,
          userId: user.id,
          type: LeadActivityType.SALE_SUBMISSION_UPDATED,
          description: 'Sale Payment Card draft updated.',
          metadata: { saleSubmissionId: id },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmission',
          entityId: id,
          action: 'SALE_SUBMISSION_UPDATED',
          oldValues: this.snapshot(existing),
          newValues: this.snapshot(submission),
          metadata: { leadId: existing.leadId },
          requestMetadata,
        },
        transaction,
      );
      return submission;
    });
  }

  async submit(
    id: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.saleSubmission.findUnique({
        where: { id },
        include: submissionInclude,
      });
      if (!existing) throw new NotFoundException('Sale Submission not found.');
      this.assertOwner(existing.submittedByUserId, user);
      if (existing.status !== SaleSubmissionStatus.DRAFT) {
        throw new ConflictException(
          'Only draft Sale Submissions can be submitted.',
        );
      }
      this.assertComplete(existing);

      const now = new Date();
      const changed = await transaction.saleSubmission.updateMany({
        where: { id, status: SaleSubmissionStatus.DRAFT },
        data: {
          status: SaleSubmissionStatus.SUBMITTED_TO_ADMIN,
          submittedAt: now,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          'Sale Submission has already been submitted.',
        );
      await transaction.lead.update({
        where: { id: existing.leadId },
        data: {
          status: LeadStatus.SALE_MADE,
          lastMeaningfulActivityAt: now,
          isAttentionRequired: false,
          attentionReason: null,
          attentionSince: null,
        },
      });
      await transaction.leadActivity.create({
        data: {
          leadId: existing.leadId,
          userId: user.id,
          type: LeadActivityType.SALE_SUBMITTED_TO_ADMIN,
          description: 'Sale Payment Card submitted to Admin.',
          metadata: {
            saleSubmissionId: id,
            oldStatus: existing.status,
            newStatus: SaleSubmissionStatus.SUBMITTED_TO_ADMIN,
          },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmission',
          entityId: id,
          action: 'SALE_SUBMITTED_TO_ADMIN',
          oldValues: { status: existing.status, submittedAt: null },
          newValues: {
            status: SaleSubmissionStatus.SUBMITTED_TO_ADMIN,
            submittedAt: now.toISOString(),
          },
          metadata: {
            leadId: existing.leadId,
            customerId: existing.customerId,
          },
          requestMetadata,
        },
        transaction,
      );

      const recipients = await transaction.user.findMany({
        where: {
          isActive: true,
          roles: {
            some: {
              role: {
                permissions: {
                  some: { permission: { code: 'admin.sale_queue.view' } },
                },
              },
            },
          },
        },
        select: { id: true },
      });
      const customerName = `${existing.customer.firstName} ${existing.customer.lastName}`;
      for (const recipient of recipients) {
        await this.notificationsService.create(
          {
            userId: recipient.id,
            type: NotificationType.NEW_SALE,
            title: 'New Sale / Payment Card',
            message: `A new sale for ${customerName} has been submitted by ${existing.submittedBy.firstName} ${existing.submittedBy.lastName}.`,
            entityType: 'SaleSubmission',
            entityId: id,
            metadata: { leadId: existing.leadId },
          },
          transaction,
        );
      }
      return transaction.saleSubmission.findUniqueOrThrow({
        where: { id },
        include: submissionInclude,
      });
    });
  }

  async accept(
    id: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.saleSubmission.findUnique({
        where: { id },
        include: submissionInclude,
      });
      if (!existing) throw new NotFoundException('Sale Submission not found.');
      if (existing.status !== SaleSubmissionStatus.SUBMITTED_TO_ADMIN) {
        throw new ConflictException('Only submitted sales can be accepted.');
      }
      if (!existing.adminOwnerId) {
        throw new ConflictException(
          'This Payment Card must be claimed before it can be accepted.',
        );
      }
      if (existing.adminOwnerId !== user.id) {
        throw new ForbiddenException(
          'Only the assigned Admin can accept this Payment Card.',
        );
      }
      const now = new Date();
      const changed = await transaction.saleSubmission.updateMany({
        where: {
          id,
          status: SaleSubmissionStatus.SUBMITTED_TO_ADMIN,
          adminOwnerId: user.id,
        },
        data: {
          status: SaleSubmissionStatus.ADMIN_ACCEPTED,
          adminAcceptedAt: now,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          'Sale Submission has already been reviewed.',
        );
      await transaction.leadActivity.create({
        data: {
          leadId: existing.leadId,
          userId: user.id,
          type: LeadActivityType.SALE_ACCEPTED_BY_ADMIN,
          description:
            'Sale accepted by Admin and ready for Folder / Booking Creation.',
          metadata: { saleSubmissionId: id },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmission',
          entityId: id,
          action: 'SALE_ACCEPTED_BY_ADMIN',
          oldValues: { status: existing.status },
          newValues: {
            status: SaleSubmissionStatus.ADMIN_ACCEPTED,
            adminOwnerId: user.id,
            adminAcceptedAt: now.toISOString(),
          },
          metadata: {
            leadId: existing.leadId,
            customerId: existing.customerId,
          },
          requestMetadata,
        },
        transaction,
      );
      await this.notificationsService.create(
        {
          userId: existing.submittedByUserId,
          type: NotificationType.SALE_ACCEPTED,
          title: 'Sale Accepted',
          message: `Your sale for ${existing.customer.firstName} ${existing.customer.lastName} has been accepted by Admin.`,
          entityType: 'SaleSubmission',
          entityId: id,
          metadata: { leadId: existing.leadId },
        },
        transaction,
      );
      return transaction.saleSubmission.findUniqueOrThrow({
        where: { id },
        include: submissionInclude,
      });
    });
  }

  listSuppliers() {
    return this.prisma.supplier.findMany({
      where: { isActive: true },
      select: { id: true, name: true, supplierType: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async createProduct(
    saleSubmissionId: string,
    dto: SaveSaleProductDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const category = dto.category;
    const description = dto.description?.trim();
    if (!category || !description) {
      throw new BadRequestException(
        'Product category and description are required.',
      );
    }
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      await this.assertSupplierExists(transaction, dto.supplierId);
      const passengerIds = await this.assertPassengersBelong(
        transaction,
        saleSubmissionId,
        dto.passengerIds,
      );
      const product = await transaction.saleSubmissionProduct.create({
        data: {
          saleSubmissionId,
          category,
          description,
          supplierId: dto.supplierId || null,
          sellingPrice: dto.sellingPrice || null,
          estimatedSupplierCost: dto.estimatedSupplierCost || null,
          currency: dto.currency?.toUpperCase() || null,
          status: dto.status,
          deadline: dto.deadline ? this.parseDate(dto.deadline) : null,
          pnrText: dto.pnrText?.trim() || null,
          notes: dto.notes?.trim() || null,
          references: {
            create: this.referenceData(dto.references),
          },
          passengers: {
            create: passengerIds.map((passengerId) => ({ passengerId })),
          },
        },
        include: productInclude,
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmissionProduct',
          entityId: product.id,
          action: 'SALE_PRODUCT_CREATED',
          newValues: this.productSnapshot(product),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return product;
    });
  }

  async updateProduct(
    saleSubmissionId: string,
    productId: string,
    dto: SaveSaleProductDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!Object.keys(dto).length) {
      throw new BadRequestException('At least one product field is required.');
    }
    if (dto.description !== undefined && !dto.description.trim()) {
      throw new BadRequestException('Product description cannot be empty.');
    }
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const existing = await this.productForSubmission(
        transaction,
        saleSubmissionId,
        productId,
      );
      await this.assertSupplierExists(transaction, dto.supplierId);
      const passengerIds = await this.assertPassengersBelong(
        transaction,
        saleSubmissionId,
        dto.passengerIds,
      );
      if (dto.references) {
        await transaction.saleProductReference.deleteMany({
          where: { productId },
        });
      }
      if (dto.passengerIds !== undefined) {
        await transaction.saleProductPassenger.deleteMany({
          where: { productId },
        });
      }
      const product = await transaction.saleSubmissionProduct.update({
        where: { id: productId },
        data: {
          ...(dto.category !== undefined && { category: dto.category }),
          ...(dto.description !== undefined && {
            description: dto.description.trim(),
          }),
          ...(dto.supplierId !== undefined && {
            supplierId: dto.supplierId || null,
          }),
          ...(dto.estimatedSupplierCost !== undefined && {
            estimatedSupplierCost: dto.estimatedSupplierCost || null,
          }),
          ...(dto.sellingPrice !== undefined && {
            sellingPrice: dto.sellingPrice || null,
          }),
          ...(dto.currency !== undefined && {
            currency: dto.currency?.toUpperCase() || null,
          }),
          ...(dto.status !== undefined && { status: dto.status }),
          ...(dto.deadline !== undefined && {
            deadline: dto.deadline ? this.parseDate(dto.deadline) : null,
          }),
          ...(dto.pnrText !== undefined && {
            pnrText: dto.pnrText?.trim() || null,
          }),
          ...(dto.notes !== undefined && {
            notes: dto.notes?.trim() || null,
          }),
          ...(dto.references && {
            references: { create: this.referenceData(dto.references) },
          }),
          ...(dto.passengerIds !== undefined && {
            passengers: {
              create: passengerIds.map((passengerId) => ({ passengerId })),
            },
          }),
        },
        include: productInclude,
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmissionProduct',
          entityId: productId,
          action: 'SALE_PRODUCT_UPDATED',
          oldValues: this.productSnapshot(existing),
          newValues: this.productSnapshot(product),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return product;
    });
  }

  async deleteProduct(
    saleSubmissionId: string,
    productId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const product = await this.productForSubmission(
        transaction,
        saleSubmissionId,
        productId,
      );
      await transaction.saleSubmissionProduct.delete({
        where: { id: productId },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmissionProduct',
          entityId: productId,
          action: 'SALE_PRODUCT_DELETED',
          oldValues: this.productSnapshot(product),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return { deleted: true };
    });
  }

  async addProductAttachment(
    saleSubmissionId: string,
    productId: string,
    file: UploadedSaleProductFile | undefined,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!file) throw new BadRequestException('Screenshot file is required.');
    this.assertSecureUpload(file);
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      await this.productForSubmission(transaction, saleSubmissionId, productId);
      const attachment = await transaction.saleProductAttachment.create({
        data: {
          productId,
          fileName: file.originalname.slice(0, 255),
          fileType: file.mimetype,
          fileSize: file.size,
          content: Uint8Array.from(file.buffer),
          uploadedById: user.id,
        },
        select: {
          id: true,
          fileName: true,
          fileType: true,
          fileSize: true,
          createdAt: true,
          uploadedBy: { select: personSelect },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleProductAttachment',
          entityId: attachment.id,
          action: 'SALE_PRODUCT_ATTACHMENT_ADDED',
          newValues: {
            productId,
            fileName: attachment.fileName,
            fileType: attachment.fileType,
            fileSize: attachment.fileSize,
          },
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return attachment;
    });
  }

  async getProductAttachment(
    saleSubmissionId: string,
    productId: string,
    attachmentId: string,
    user: AuthenticatedUser,
  ) {
    const submission = await this.prisma.saleSubmission.findUnique({
      where: { id: saleSubmissionId },
      select: { submittedByUserId: true },
    });
    if (!submission) throw new NotFoundException('Sale Submission not found.');
    this.assertCanView(submission.submittedByUserId, user);
    const attachment = await this.prisma.saleProductAttachment.findFirst({
      where: { id: attachmentId, productId, product: { saleSubmissionId } },
    });
    if (!attachment) throw new NotFoundException('Attachment not found.');
    return attachment;
  }

  async deleteProductAttachment(
    saleSubmissionId: string,
    productId: string,
    attachmentId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const attachment = await transaction.saleProductAttachment.findFirst({
        where: { id: attachmentId, productId, product: { saleSubmissionId } },
      });
      if (!attachment) throw new NotFoundException('Attachment not found.');
      await transaction.saleProductAttachment.delete({
        where: { id: attachmentId },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleProductAttachment',
          entityId: attachmentId,
          action: 'SALE_PRODUCT_ATTACHMENT_DELETED',
          oldValues: {
            productId,
            fileName: attachment.fileName,
            fileType: attachment.fileType,
            fileSize: attachment.fileSize,
          },
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return { deleted: true };
    });
  }

  async createPaymentEntry(
    saleSubmissionId: string,
    dto: SaveSalePaymentEntryDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!dto.method || !dto.amount || !dto.paymentDate) {
      throw new BadRequestException(
        'Payment method, amount and payment date are required.',
      );
    }
    this.assertSalesPaymentStatus(dto.status);
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const entry = await transaction.salePaymentEntry.create({
        data: {
          saleSubmissionId,
          method: dto.method!,
          amount: dto.amount!,
          paymentDate: this.parseDate(dto.paymentDate!),
          transactionReference: dto.transactionReference?.trim() || null,
          notes: dto.notes?.trim() || null,
          status: dto.status ?? SalePaymentEntryStatus.RECORDED,
        },
        include: paymentEntryInclude,
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SalePaymentEntry',
          entityId: entry.id,
          action: 'SALE_PAYMENT_RECORDED',
          newValues: this.paymentSnapshot(entry),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return entry;
    });
  }

  async updatePaymentEntry(
    saleSubmissionId: string,
    paymentEntryId: string,
    dto: SaveSalePaymentEntryDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!Object.keys(dto).length)
      throw new BadRequestException('At least one payment field is required.');
    this.assertSalesPaymentStatus(dto.status);
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const existing = await this.paymentForSubmission(
        transaction,
        saleSubmissionId,
        paymentEntryId,
      );
      const entry = await transaction.salePaymentEntry.update({
        where: { id: paymentEntryId },
        data: {
          ...(dto.method !== undefined && { method: dto.method }),
          ...(dto.amount !== undefined && { amount: dto.amount }),
          ...(dto.paymentDate !== undefined && {
            paymentDate: this.parseDate(dto.paymentDate),
          }),
          ...(dto.transactionReference !== undefined && {
            transactionReference: dto.transactionReference?.trim() || null,
          }),
          ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
          ...(dto.status !== undefined && { status: dto.status }),
        },
        include: paymentEntryInclude,
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SalePaymentEntry',
          entityId: paymentEntryId,
          action: 'SALE_PAYMENT_UPDATED',
          oldValues: this.paymentSnapshot(existing),
          newValues: this.paymentSnapshot(entry),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return entry;
    });
  }

  async deletePaymentEntry(
    saleSubmissionId: string,
    paymentEntryId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const existing = await this.paymentForSubmission(
        transaction,
        saleSubmissionId,
        paymentEntryId,
      );
      await transaction.salePaymentEntry.delete({
        where: { id: paymentEntryId },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SalePaymentEntry',
          entityId: paymentEntryId,
          action: 'SALE_PAYMENT_DELETED',
          oldValues: this.paymentSnapshot(existing),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return { deleted: true };
    });
  }

  async createInstallment(
    saleSubmissionId: string,
    dto: SaveSaleInstallmentDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!dto.amount || !dto.dueDate)
      throw new BadRequestException(
        'Installment amount and due date are required.',
      );
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const installment = await transaction.saleInstallment.create({
        data: {
          saleSubmissionId,
          amount: dto.amount!,
          dueDate: this.parseDate(dto.dueDate!),
          notes: dto.notes?.trim() || null,
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleInstallment',
          entityId: installment.id,
          action: 'SALE_INSTALLMENT_CREATED',
          newValues: this.installmentSnapshot(installment),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return installment;
    });
  }

  async updateInstallment(
    saleSubmissionId: string,
    installmentId: string,
    dto: SaveSaleInstallmentDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!Object.keys(dto).length)
      throw new BadRequestException(
        'At least one installment field is required.',
      );
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const existing = await this.installmentForSubmission(
        transaction,
        saleSubmissionId,
        installmentId,
      );
      const installment = await transaction.saleInstallment.update({
        where: { id: installmentId },
        data: {
          ...(dto.amount !== undefined && { amount: dto.amount }),
          ...(dto.dueDate !== undefined && {
            dueDate: this.parseDate(dto.dueDate),
          }),
          ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleInstallment',
          entityId: installmentId,
          action: 'SALE_INSTALLMENT_UPDATED',
          oldValues: this.installmentSnapshot(existing),
          newValues: this.installmentSnapshot(installment),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return installment;
    });
  }

  async deleteInstallment(
    saleSubmissionId: string,
    installmentId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const installment = await this.installmentForSubmission(
        transaction,
        saleSubmissionId,
        installmentId,
      );
      await transaction.saleInstallment.delete({
        where: { id: installmentId },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SaleInstallment',
          entityId: installmentId,
          action: 'SALE_INSTALLMENT_DELETED',
          oldValues: this.installmentSnapshot(installment),
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return { deleted: true };
    });
  }

  async addPaymentEvidence(
    saleSubmissionId: string,
    paymentEntryId: string,
    file: UploadedSaleProductFile | undefined,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!file)
      throw new BadRequestException('Payment evidence file is required.');
    this.assertSecureUpload(file, true);
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      await this.paymentForSubmission(
        transaction,
        saleSubmissionId,
        paymentEntryId,
      );
      const evidence = await transaction.salePaymentEvidence.create({
        data: {
          paymentEntryId,
          fileName: file.originalname.slice(0, 255),
          fileType: file.mimetype,
          fileSize: file.size,
          content: Uint8Array.from(file.buffer),
          uploadedById: user.id,
        },
        select: {
          id: true,
          fileName: true,
          fileType: true,
          fileSize: true,
          createdAt: true,
          uploadedBy: { select: personSelect },
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SalePaymentEvidence',
          entityId: evidence.id,
          action: 'SALE_PAYMENT_EVIDENCE_ADDED',
          newValues: {
            paymentEntryId,
            fileName: evidence.fileName,
            fileType: evidence.fileType,
            fileSize: evidence.fileSize,
          },
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return evidence;
    });
  }

  async getPaymentEvidence(
    saleSubmissionId: string,
    paymentEntryId: string,
    evidenceId: string,
    user: AuthenticatedUser,
  ) {
    const submission = await this.prisma.saleSubmission.findUnique({
      where: { id: saleSubmissionId },
      select: { submittedByUserId: true },
    });
    if (!submission) throw new NotFoundException('Sale Submission not found.');
    this.assertCanView(submission.submittedByUserId, user);
    const evidence = await this.prisma.salePaymentEvidence.findFirst({
      where: {
        id: evidenceId,
        paymentEntryId,
        paymentEntry: { saleSubmissionId },
      },
    });
    if (!evidence) throw new NotFoundException('Payment evidence not found.');
    return evidence;
  }

  async deletePaymentEvidence(
    saleSubmissionId: string,
    paymentEntryId: string,
    evidenceId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const submission = await this.editableSubmission(
        transaction,
        saleSubmissionId,
        user,
      );
      const evidence = await transaction.salePaymentEvidence.findFirst({
        where: {
          id: evidenceId,
          paymentEntryId,
          paymentEntry: { saleSubmissionId },
        },
      });
      if (!evidence) throw new NotFoundException('Payment evidence not found.');
      await transaction.salePaymentEvidence.delete({
        where: { id: evidenceId },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'SalePaymentEvidence',
          entityId: evidenceId,
          action: 'SALE_PAYMENT_EVIDENCE_DELETED',
          oldValues: {
            paymentEntryId,
            fileName: evidence.fileName,
            fileType: evidence.fileType,
            fileSize: evidence.fileSize,
          },
          metadata: { saleSubmissionId, leadId: submission.leadId },
          requestMetadata,
        },
        transaction,
      );
      return { deleted: true };
    });
  }

  private async findPage(
    where: Prisma.SaleSubmissionWhereInput,
    query: SaleSubmissionQueryDto,
    orderBy: Prisma.SaleSubmissionOrderByWithRelationInput[],
  ) {
    const skip = (query.page - 1) * query.limit;
    const [total, data] = await this.prisma.$transaction([
      this.prisma.saleSubmission.count({ where }),
      this.prisma.saleSubmission.findMany({
        where,
        include: submissionInclude,
        orderBy,
        skip,
        take: query.limit,
      }),
    ]);
    return {
      data,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  private assertCanManageLead(
    assignedUserId: string | null,
    user: AuthenticatedUser,
  ) {
    if (
      assignedUserId === user.id ||
      user.permissions.includes('lead.view_all')
    )
      return;
    throw new ForbiddenException('You cannot start a sale for this lead.');
  }

  private assertOwner(ownerId: string, user: AuthenticatedUser) {
    if (ownerId === user.id) return;
    throw new ForbiddenException(
      "You cannot change another user's Sale Submission.",
    );
  }

  private assertCanView(ownerId: string, user: AuthenticatedUser) {
    if (ownerId === user.id && user.permissions.includes('sale.view_own'))
      return;
    if (
      user.permissions.includes('admin.sale_queue.view') ||
      user.permissions.includes('admin.sale.accept') ||
      user.permissions.includes('deposit.approval.view')
    )
      return;
    throw new ForbiddenException('You cannot view this Sale Submission.');
  }

  private assertComplete(
    submission: SaleSubmission & {
      products: Array<{
        supplierId: string | null;
        estimatedSupplierCost: Prisma.Decimal | null;
      }>;
      paymentEntries: Array<{ id: string }>;
      installments: Array<{ amount: Prisma.Decimal }>;
      passengers: Array<{ id: string }>;
    },
  ) {
    const missing: string[] = [];
    if (!submission.customerId) missing.push('customer');
    if (!submission.leadId) missing.push('lead');
    if (!submission.destination?.trim()) missing.push('destination');
    if (!submission.travelStartDate) missing.push('travelStartDate');
    if (!submission.sellingPrice) missing.push('sellingPrice');
    if (!submission.estimatedCostOfSale) missing.push('estimatedCostOfSale');
    if (!submission.currency?.trim()) missing.push('currency');
    if (!submission.paymentType) missing.push('paymentType');
    if (!submission.passengers.length) missing.push('passengers');
    if (!submission.products.length) missing.push('products');
    if (submission.products.some((product) => !product.supplierId))
      missing.push('product supplier');
    if (submission.products.some((product) => !product.estimatedSupplierCost))
      missing.push('product estimated supplier cost');
    if (!submission.paymentEntries.length && !submission.installments.length)
      missing.push('payment entries or installment schedule');
    if (submission.installments.length && !submission.initialPaymentAmount)
      missing.push('initialPaymentAmount');
    if (submission.installments.length && !submission.finalBalancePaymentDate)
      missing.push('finalBalancePaymentDate');
    if (missing.length)
      throw new BadRequestException(
        `Payment Card is incomplete. Missing: ${missing.join(', ')}.`,
      );
    this.assertTravelDates(
      submission.travelStartDate,
      submission.travelEndDate,
    );
    this.assertDeposit(
      submission.sellingPrice?.toString(),
      submission.depositAmount?.toString(),
    );
    this.assertDeposit(
      submission.sellingPrice?.toString(),
      submission.initialPaymentAmount?.toString(),
    );
    if (submission.installments.length) {
      const scheduled = submission.installments.reduce(
        (total, installment) => total.plus(installment.amount),
        submission.initialPaymentAmount ?? new Prisma.Decimal(0),
      );
      if (!scheduled.equals(submission.sellingPrice!)) {
        throw new BadRequestException(
          `Payment schedule discrepancy: scheduled ${scheduled.toFixed(2)} does not equal agreed total ${submission.sellingPrice!.toFixed(2)}.`,
        );
      }
    }
  }

  private assertTravelDates(start: Date | null, end: Date | null) {
    if (start && end && end < start)
      throw new BadRequestException(
        'Travel end date cannot be before the start date.',
      );
  }

  private assertDeposit(sellingPrice?: string, depositAmount?: string) {
    if (
      sellingPrice &&
      depositAmount &&
      new Prisma.Decimal(depositAmount).greaterThan(sellingPrice)
    ) {
      throw new BadRequestException(
        'Deposit amount cannot exceed the selling price.',
      );
    }
  }

  private parseDate(value: string) {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private async editableSubmission(
    transaction: Prisma.TransactionClient,
    id: string,
    user: AuthenticatedUser,
  ) {
    const submission = await transaction.saleSubmission.findUnique({
      where: { id },
      select: { id: true, leadId: true, submittedByUserId: true, status: true },
    });
    if (!submission) throw new NotFoundException('Sale Submission not found.');
    this.assertOwner(submission.submittedByUserId, user);
    if (submission.status !== SaleSubmissionStatus.DRAFT) {
      throw new ConflictException('Only draft Payment Cards can be edited.');
    }
    return submission;
  }

  private async productForSubmission(
    transaction: Prisma.TransactionClient,
    saleSubmissionId: string,
    productId: string,
  ) {
    const product = await transaction.saleSubmissionProduct.findFirst({
      where: { id: productId, saleSubmissionId },
      include: productInclude,
    });
    if (!product)
      throw new NotFoundException('Payment Card product not found.');
    return product;
  }

  private async paymentForSubmission(
    transaction: Prisma.TransactionClient,
    saleSubmissionId: string,
    paymentEntryId: string,
  ) {
    const payment = await transaction.salePaymentEntry.findFirst({
      where: { id: paymentEntryId, saleSubmissionId },
      include: paymentEntryInclude,
    });
    if (!payment) throw new NotFoundException('Payment entry not found.');
    return payment;
  }

  private async installmentForSubmission(
    transaction: Prisma.TransactionClient,
    saleSubmissionId: string,
    installmentId: string,
  ) {
    const installment = await transaction.saleInstallment.findFirst({
      where: { id: installmentId, saleSubmissionId },
    });
    if (!installment) throw new NotFoundException('Installment not found.');
    return installment;
  }

  private async assertSupplierExists(
    transaction: Prisma.TransactionClient,
    supplierId: string | null | undefined,
  ) {
    if (!supplierId) return;
    const supplier = await transaction.supplier.findFirst({
      where: { id: supplierId, isActive: true },
      select: { id: true },
    });
    if (!supplier) throw new BadRequestException('Supplier is not available.');
  }

  private async assertPassengersBelong(
    transaction: Prisma.TransactionClient,
    saleSubmissionId: string,
    passengerIds: string[] | undefined,
  ) {
    const ids = [...new Set(passengerIds ?? [])];
    if (!ids.length) return ids;
    const count = await transaction.saleSubmissionPassenger.count({
      where: { saleSubmissionId, id: { in: ids } },
    });
    if (count !== ids.length)
      throw new BadRequestException(
        'One or more selected passengers do not belong to this Payment Card.',
      );
    return ids;
  }

  private quotationAmount(value: Prisma.JsonValue | undefined) {
    return typeof value === 'string' &&
      /^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)
      ? value
      : undefined;
  }

  private referenceData(references: SaveSaleProductDto['references']) {
    return (references ?? [])
      .map((reference) => ({
        type: reference.type,
        value: reference.value.trim(),
      }))
      .filter((reference) => reference.value);
  }

  private assertSecureUpload(file: UploadedSaleProductFile, allowPdf = false) {
    const bytes = file.buffer;
    const validSignature =
      (file.mimetype === 'image/jpeg' &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff) ||
      (file.mimetype === 'image/png' &&
        bytes
          .subarray(0, 8)
          .equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          )) ||
      (file.mimetype === 'image/webp' &&
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP') ||
      (allowPdf &&
        file.mimetype === 'application/pdf' &&
        bytes.subarray(0, 5).toString('ascii') === '%PDF-');
    if (
      !file.size ||
      file.size !== bytes.length ||
      file.size > MAX_SCREENSHOT_BYTES ||
      !validSignature
    ) {
      throw new BadRequestException(
        `File must be a valid JPEG, PNG, WebP${allowPdf ? ' or PDF' : ''} up to 5 MB.`,
      );
    }
  }

  private assertSalesPaymentStatus(status?: SalePaymentEntryStatus) {
    if (status === SalePaymentEntryStatus.VERIFIED) {
      throw new ForbiddenException(
        'Sales users cannot mark payment evidence as verified.',
      );
    }
  }

  private paymentSnapshot(payment: {
    id: string;
    method: string;
    amount: Prisma.Decimal;
    paymentDate: Date;
    status: string;
  }): Prisma.InputJsonObject {
    return {
      id: payment.id,
      method: payment.method,
      amount: payment.amount.toString(),
      paymentDate: payment.paymentDate.toISOString(),
      status: payment.status,
    };
  }

  private installmentSnapshot(installment: {
    id: string;
    amount: Prisma.Decimal;
    dueDate: Date;
  }): Prisma.InputJsonObject {
    return {
      id: installment.id,
      amount: installment.amount.toString(),
      dueDate: installment.dueDate.toISOString(),
    };
  }

  private productSnapshot(product: {
    id: string;
    category: string;
    description: string;
    supplierId: string | null;
    estimatedSupplierCost: Prisma.Decimal | null;
    sellingPrice?: Prisma.Decimal | null;
    currency?: string | null;
    status?: string;
    deadline?: Date | null;
  }): Prisma.InputJsonObject {
    return {
      id: product.id,
      category: product.category,
      description: product.description,
      supplierId: product.supplierId,
      estimatedSupplierCost: product.estimatedSupplierCost?.toString() ?? null,
      sellingPrice: product.sellingPrice?.toString() ?? null,
      currency: product.currency ?? null,
      status: product.status ?? null,
      deadline: product.deadline?.toISOString() ?? null,
    };
  }

  private snapshot(
    submission: Pick<
      SaleSubmission,
      | 'id'
      | 'leadId'
      | 'customerId'
      | 'submittedByUserId'
      | 'destination'
      | 'travelStartDate'
      | 'travelEndDate'
      | 'sellingPrice'
      | 'estimatedCostOfSale'
      | 'depositAmount'
      | 'paymentType'
      | 'initialPaymentAmount'
      | 'finalBalancePaymentDate'
      | 'currency'
      | 'paymentMethod'
      | 'status'
      | 'submittedAt'
    >,
  ): Prisma.InputJsonObject {
    return {
      id: submission.id,
      leadId: submission.leadId,
      customerId: submission.customerId,
      submittedByUserId: submission.submittedByUserId,
      destination: submission.destination,
      travelStartDate: submission.travelStartDate?.toISOString() ?? null,
      travelEndDate: submission.travelEndDate?.toISOString() ?? null,
      sellingPrice: submission.sellingPrice?.toString() ?? null,
      estimatedCostOfSale: submission.estimatedCostOfSale?.toString() ?? null,
      depositAmount: submission.depositAmount?.toString() ?? null,
      paymentType: submission.paymentType,
      initialPaymentAmount: submission.initialPaymentAmount?.toString() ?? null,
      finalBalancePaymentDate:
        submission.finalBalancePaymentDate?.toISOString() ?? null,
      currency: submission.currency,
      paymentMethod: submission.paymentMethod,
      status: submission.status,
      submittedAt: submission.submittedAt?.toISOString() ?? null,
    };
  }
}

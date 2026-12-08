import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  AdminPcReplyStatus,
  BookingChecklistItemType,
  BookingChecklistState,
  LeadActivityType,
  NotificationType,
  PassengerPaymentStatus,
  SupplierPaymentStatus,
} from '../../../generated/prisma/enums';
import { AuditService } from '../../audit/audit.service';
import type { AuthenticatedUser } from '../../auth/auth.types';
import type { RequestMetadata } from '../../common/request-metadata';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { OperationalProfitService } from '../../accounts/services/operational-profit.service';
import type {
  ReviseAdminPcReplyDto,
  SaveAdminPcReplyDto,
} from '../dto/admin-pc-reply.dto';

const OFFICIAL_CHECKLIST_ITEMS = [
  BookingChecklistItemType.PAX_NAMES,
  BookingChecklistItemType.FLIGHT_DETAILS,
  BookingChecklistItemType.CANCELLATION_COST,
  BookingChecklistItemType.BAGGAGE_ALLOWANCE,
  BookingChecklistItemType.SPECIAL_REQUESTS_FLIGHT,
  BookingChecklistItemType.HOTELS,
  BookingChecklistItemType.SPECIAL_REQUESTS_HOTEL,
  BookingChecklistItemType.TRANSFERS,
  BookingChecklistItemType.TOURS,
  BookingChecklistItemType.SNIPS,
  BookingChecklistItemType.CALCULATIONS,
] as const;

const personSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  department: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

const replyInclude = {
  preparedBy: { select: personSelect },
  finalizedBy: { select: personSelect },
} satisfies Prisma.AdminPcReplyInclude;

@Injectable()
export class AdminPcRepliesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly operationalProfit: OperationalProfitService,
  ) {}

  async refreshDraftFromBooking(bookingId: string) {
    return this.prisma.$transaction(async (tx) => {
      const draft = await tx.adminPcReply.findFirst({
        where: { bookingId, status: AdminPcReplyStatus.DRAFT },
        orderBy: { version: 'desc' },
      });
      if (!draft) return null;
      return tx.adminPcReply.update({
        where: { id: draft.id },
        data: { snapshot: await this.buildSnapshot(tx, bookingId) },
        include: replyInclude,
      });
    });
  }

  async list(bookingId: string, user: AuthenticatedUser) {
    await this.requireBookingAccess(this.prisma, bookingId, user);
    const canEdit = this.canEdit(user);
    return this.prisma.adminPcReply.findMany({
      where: {
        bookingId,
        ...(!canEdit && {
          status: {
            in: [AdminPcReplyStatus.FINALIZED, AdminPcReplyStatus.SUPERSEDED],
          },
        }),
      },
      include: replyInclude,
      orderBy: { version: 'desc' },
    });
  }

  async createDraft(
    bookingId: string,
    dto: SaveAdminPcReplyDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    this.requireEditPermission(user);
    return this.prisma.$transaction(async (tx) => {
      await this.lockBooking(tx, bookingId);
      await this.requireBookingAccess(tx, bookingId, user);
      const open = await tx.adminPcReply.findFirst({
        where: {
          bookingId,
          status: {
            in: [AdminPcReplyStatus.DRAFT, AdminPcReplyStatus.IN_REVIEW],
          },
        },
      });
      if (open) {
        throw new ConflictException(
          'An Admin PC Reply draft or review already exists for this booking.',
        );
      }
      const latest = await tx.adminPcReply.aggregate({
        where: { bookingId },
        _max: { version: true },
      });
      const reply = await tx.adminPcReply.create({
        data: {
          bookingId,
          version: (latest._max.version ?? 0) + 1,
          status: AdminPcReplyStatus.DRAFT,
          snapshot: await this.buildSnapshot(tx, bookingId),
          preparedById: user.id,
          notes: dto.notes?.trim() || null,
        },
        include: replyInclude,
      });
      await this.log(
        tx,
        user.id,
        reply.id,
        'ADMIN_PC_REPLY_DRAFT_CREATED',
        { bookingId, version: reply.version },
        metadata,
      );
      return reply;
    });
  }

  async saveDraft(
    bookingId: string,
    replyId: string,
    dto: SaveAdminPcReplyDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    this.requireEditPermission(user);
    if (dto.notes === undefined) {
      throw new BadRequestException('Reply notes are required.');
    }
    const notes = dto.notes.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      await this.requireBookingAccess(tx, bookingId, user);
      const existing = await this.requireReply(tx, bookingId, replyId);
      if (existing.status !== AdminPcReplyStatus.DRAFT) {
        throw new ConflictException('Only draft replies can be edited.');
      }
      const reply = await tx.adminPcReply.update({
        where: { id: replyId },
        data: { notes },
        include: replyInclude,
      });
      await this.log(
        tx,
        user.id,
        reply.id,
        'ADMIN_PC_REPLY_DRAFT_UPDATED',
        { bookingId, version: reply.version },
        metadata,
      );
      return reply;
    });
  }

  async submitForReview(
    bookingId: string,
    replyId: string,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    this.requireEditPermission(user);
    return this.prisma.$transaction(async (tx) => {
      await this.requireBookingAccess(tx, bookingId, user);
      const existing = await this.requireReply(tx, bookingId, replyId);
      if (existing.status !== AdminPcReplyStatus.DRAFT) {
        throw new ConflictException('Only a draft reply can enter review.');
      }
      const changed = await tx.adminPcReply.updateMany({
        where: { id: replyId, status: AdminPcReplyStatus.DRAFT },
        data: {
          status: AdminPcReplyStatus.IN_REVIEW,
          snapshot: await this.buildSnapshot(tx, bookingId),
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'The reply state changed. Refresh and retry.',
        );
      }
      await this.log(
        tx,
        user.id,
        replyId,
        'ADMIN_PC_REPLY_SUBMITTED_FOR_REVIEW',
        { bookingId, version: existing.version },
        metadata,
      );
      return tx.adminPcReply.findUniqueOrThrow({
        where: { id: replyId },
        include: replyInclude,
      });
    });
  }

  async finalize(
    bookingId: string,
    replyId: string,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    if (!user.permissions.includes('admin.pc_reply.finalize')) {
      throw new ForbiddenException(
        'Admin PC Reply finalization is not allowed.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await this.lockBooking(tx, bookingId);
      const booking = await this.requireBookingAccess(tx, bookingId, user);
      const existing = await this.requireReply(tx, bookingId, replyId);
      if (existing.status !== AdminPcReplyStatus.IN_REVIEW) {
        throw new ConflictException('Only a reply in review can be finalized.');
      }
      await this.assertChecklistComplete(tx, bookingId);
      const now = new Date();
      const changed = await tx.adminPcReply.updateMany({
        where: { id: replyId, status: AdminPcReplyStatus.IN_REVIEW },
        data: {
          status: AdminPcReplyStatus.FINALIZED,
          snapshot: await this.buildSnapshot(tx, bookingId),
          finalizedById: user.id,
          finalizedAt: now,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException('This reply has already been finalized.');
      }
      await tx.adminPcReply.updateMany({
        where: {
          bookingId,
          id: { not: replyId },
          status: AdminPcReplyStatus.FINALIZED,
        },
        data: {
          status: AdminPcReplyStatus.SUPERSEDED,
          supersededAt: now,
        },
      });
      if (booking.leadId) {
        await tx.leadActivity.create({
          data: {
            leadId: booking.leadId,
            userId: user.id,
            type: LeadActivityType.ADMIN_PC_REPLY_FINALIZED,
            description: `Admin PC Reply v${existing.version} finalized and returned to Sales.`,
            metadata: { bookingId, adminPcReplyId: replyId },
          },
        });
      }
      await this.notifications.create(
        {
          userId: booking.salesAdvisorId,
          type: NotificationType.ADMIN_PC_REPLY_FINALIZED,
          title: 'Admin Payment Card Reply Ready',
          message: `Admin reply v${existing.version} for folder ${booking.folderNumber} is ready.`,
          entityType: 'Booking',
          entityId: bookingId,
          metadata: { adminPcReplyId: replyId, version: existing.version },
        },
        tx,
      );
      await this.log(
        tx,
        user.id,
        replyId,
        'ADMIN_PC_REPLY_FINALIZED',
        {
          bookingId,
          version: existing.version,
          finalizedAt: now.toISOString(),
        },
        metadata,
      );
      return tx.adminPcReply.findUniqueOrThrow({
        where: { id: replyId },
        include: replyInclude,
      });
    });
  }

  async revise(
    bookingId: string,
    replyId: string,
    dto: ReviseAdminPcReplyDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    this.requireEditPermission(user);
    return this.prisma.$transaction(async (tx) => {
      await this.lockBooking(tx, bookingId);
      await this.requireBookingAccess(tx, bookingId, user);
      const existing = await this.requireReply(tx, bookingId, replyId);
      if (
        existing.status !== AdminPcReplyStatus.FINALIZED &&
        existing.status !== AdminPcReplyStatus.SUPERSEDED
      ) {
        throw new ConflictException(
          'Only a finalized reply can start a revision.',
        );
      }
      const open = await tx.adminPcReply.findFirst({
        where: {
          bookingId,
          status: {
            in: [AdminPcReplyStatus.DRAFT, AdminPcReplyStatus.IN_REVIEW],
          },
        },
      });
      if (open) {
        throw new ConflictException('An open reply revision already exists.');
      }
      const latest = await tx.adminPcReply.aggregate({
        where: { bookingId },
        _max: { version: true },
      });
      const reply = await tx.adminPcReply.create({
        data: {
          bookingId,
          version: (latest._max.version ?? existing.version) + 1,
          status: AdminPcReplyStatus.DRAFT,
          snapshot: await this.buildSnapshot(tx, bookingId),
          preparedById: user.id,
          notes: `Revision reason: ${dto.reason.trim()}`,
        },
        include: replyInclude,
      });
      await this.log(
        tx,
        user.id,
        reply.id,
        'ADMIN_PC_REPLY_REVISION_CREATED',
        {
          bookingId,
          version: reply.version,
          previousReplyId: replyId,
          reason: dto.reason.trim(),
        },
        metadata,
      );
      return reply;
    });
  }

  private async buildSnapshot(
    tx: Prisma.TransactionClient,
    bookingId: string,
  ): Promise<Prisma.InputJsonObject> {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      include: {
        customer: {
          select: { id: true, firstName: true, lastName: true },
        },
        salesAdvisor: { select: personSelect },
        operationsOwner: { select: personSelect },
        lead: { select: { id: true, source: true } },
        saleSubmission: {
          select: {
            paymentType: true,
            products: { select: { category: true } },
          },
        },
        finance: true,
        passengerPayments: {
          include: {
            evidence: {
              where: { deletedAt: null },
              select: {
                id: true,
                fileName: true,
                category: true,
                revisionNumber: true,
              },
            },
          },
          orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
        },
        supplierPayments: {
          include: {
            bookingSupplier: {
              include: { supplier: { select: { id: true, name: true } } },
            },
            evidence: {
              where: { deletedAt: null },
              select: {
                id: true,
                fileName: true,
                category: true,
                revisionNumber: true,
              },
            },
          },
          orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }],
        },
        suppliers: {
          include: {
            supplier: { select: { id: true, name: true } },
            references: {
              select: { id: true, type: true, reference: true },
            },
            supplierImports: {
              where: { status: 'IMPORTED' },
              orderBy: { appliedAt: 'desc' },
              take: 1,
              select: {
                id: true,
                reportedAmount: true,
                reportedCurrency: true,
                amountProvisional: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        checklistItems: {
          include: {
            checkedBy: { select: personSelect },
            evidence: {
              include: {
                document: {
                  select: { id: true, fileName: true, category: true },
                },
                communication: {
                  select: { id: true, subject: true, status: true },
                },
                addedBy: { select: personSelect },
              },
            },
          },
          orderBy: { itemType: 'asc' },
        },
        customerApprovals: {
          include: {
            reviewedBy: { select: personSelect },
            evidenceDocument: {
              select: { id: true, fileName: true, category: true },
            },
          },
          orderBy: { reviewedAt: 'asc' },
        },
        communications: {
          select: {
            id: true,
            direction: true,
            status: true,
            deliveryStatus: true,
            isMock: true,
            subject: true,
            sentAt: true,
            receivedAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        protection: {
          include: {
            certificateDocument: {
              select: { id: true, fileName: true, category: true },
            },
            updatedBy: { select: personSelect },
          },
        },
        etickets: {
          select: {
            id: true,
            bookingSupplierId: true,
            ticketNumber: true,
            status: true,
            documentId: true,
            issuedAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        documents: {
          where: { deletedAt: null },
          select: {
            id: true,
            fileName: true,
            category: true,
            revisionNumber: true,
            bookingSupplierId: true,
            passengerPaymentId: true,
            supplierPaymentId: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');

    const revenue = booking.finance?.expectedRevenue ?? booking.sellingPrice;
    const supplierCost =
      booking.finance?.supplierCost ??
      booking.suppliers.reduce(
        (sum, item) =>
          sum.plus(item.supplierCost ?? item.estimatedSupplierCost ?? 0),
        new Prisma.Decimal(0),
      );
    const calculatedProfit = this.operationalProfit.calculate({
      revenue,
      costOfSale: supplierCost,
      cardProcessingSurcharge:
        booking.finance?.surcharge ?? new Prisma.Decimal(0),
    }).totalProfit;
    const receivedPayments = booking.passengerPayments.filter(
      (payment) =>
        payment.status === PassengerPaymentStatus.RECEIVED ||
        payment.status === PassengerPaymentStatus.VERIFIED,
    );
    const amountReceived = receivedPayments.reduce(
      (sum, payment) => sum.plus(payment.amount),
      new Prisma.Decimal(0),
    );
    const balance = revenue.minus(amountReceived);
    const paidSupplierPayments = booking.supplierPayments.filter(
      (payment) =>
        payment.status === SupplierPaymentStatus.PAID ||
        payment.status === SupplierPaymentStatus.VERIFIED,
    );
    const lastPayment = receivedPayments.at(-1);

    return {
      generatedAt: new Date().toISOString(),
      sectionA: {
        folderNumber: booking.folderNumber,
        customer: `${booking.customer.firstName} ${booking.customer.lastName}`,
        agent: this.personName(booking.salesAdvisor),
        team: booking.salesAdvisor.department?.name ?? null,
        processingAdmin: booking.operationsOwner
          ? this.personName(booking.operationsOwner)
          : null,
        bookingType: [
          ...new Set(
            booking.saleSubmission?.products.map(
              (product) => product.category,
            ) ?? [],
          ),
        ],
        paymentType: booking.saleSubmission?.paymentType ?? null,
        paymentInMode: [
          ...new Set(
            booking.passengerPayments.map((payment) => payment.paymentMethod),
          ),
        ],
        paymentOutMode: [
          ...new Set(
            booking.supplierPayments.map((payment) => payment.paymentMethod),
          ),
        ],
        marketingMedium: booking.lead?.source ?? null,
      },
      sectionB: {
        currency: booking.currency,
        revenue: this.money(revenue),
        surcharge: this.money(booking.finance?.surcharge ?? 0),
        costOfSale: this.money(supplierCost),
        totalProfit: this.money(
          booking.finance?.totalProfit ?? calculatedProfit,
        ),
        adminProfit: booking.finance?.adminProfit
          ? this.money(booking.finance.adminProfit)
          : null,
        adminProfitStatus: booking.finance?.adminProfit
          ? 'MANUAL_RECORDED'
          : 'PENDING_CONFIRMED_RULE',
      },
      sectionC: {
        amountReceived: this.money(amountReceived),
        balance: this.money(balance),
        outstandingBalance: this.money(
          balance.isNegative() ? new Prisma.Decimal(0) : balance,
        ),
        creditBalance: this.money(
          balance.isNegative() ? balance.abs() : new Prisma.Decimal(0),
        ),
        lastPaymentDate: lastPayment?.paymentDate.toISOString() ?? null,
        payments: booking.passengerPayments.map((payment) => ({
          id: payment.id,
          amount: this.money(payment.amount),
          currency: payment.currency,
          status: payment.status,
          method: payment.paymentMethod,
          paymentDate: payment.paymentDate.toISOString(),
          transactionReference: payment.paymentReference,
          evidence: payment.evidence,
        })),
      },
      sectionD: booking.suppliers.map((item) => {
        const payments = booking.supplierPayments.filter(
          (payment) => payment.bookingSupplierId === item.id,
        );
        const paid = payments
          .filter(
            (payment) =>
              payment.status === SupplierPaymentStatus.PAID ||
              payment.status === SupplierPaymentStatus.VERIFIED,
          )
          .reduce(
            (sum, payment) => sum.plus(payment.amount),
            new Prisma.Decimal(0),
          );
        const surcharges = payments.reduce(
          (sum, payment) => sum.plus(payment.transactionFee ?? 0),
          new Prisma.Decimal(0),
        );
        return {
          bookingSupplierId: item.id,
          supplierName: item.supplier.name,
          supplierReference: item.supplierReference,
          amountPaid: this.money(paid),
          applicableSurcharges: this.money(surcharges),
          payments: payments.map((payment) => ({
            id: payment.id,
            amount: this.money(payment.amount),
            currency: payment.currency,
            status: payment.status,
            method: payment.paymentMethod,
            transactionReference: payment.paymentReference,
            paymentDate: payment.paymentDate.toISOString(),
            surcharge: this.money(payment.transactionFee ?? 0),
            evidence: payment.evidence,
          })),
        };
      }),
      sectionE: booking.suppliers.map((item) => {
        const latestPayment = paidSupplierPayments
          .filter((payment) => payment.bookingSupplierId === item.id)
          .at(-1);
        return {
          bookingSupplierId: item.id,
          product: item.description ?? item.serviceType,
          category: item.category,
          supplier: item.supplier.name,
          cost: this.money(
            item.supplierCost ?? item.estimatedSupplierCost ?? 0,
          ),
          currency: item.currency ?? booking.currency,
          status: item.status,
          lastPaymentDate: latestPayment?.paymentDate.toISOString() ?? null,
          freeCancellationDate:
            item.freeCancellationDate?.toISOString() ?? null,
          reference:
            item.supplierReference ?? item.references[0]?.reference ?? null,
          supplierImportId: item.supplierImports[0]?.id ?? null,
          supplierReportedAmount: item.supplierImports[0]?.reportedAmount
            ? this.money(item.supplierImports[0].reportedAmount)
            : null,
          supplierReportedCurrency:
            item.supplierImports[0]?.reportedCurrency ?? null,
          supplierAmountProvisional:
            item.supplierImports[0]?.amountProvisional ?? false,
        };
      }),
      sectionF: OFFICIAL_CHECKLIST_ITEMS.map((itemType) => {
        const item = booking.checklistItems.find(
          (candidate) => candidate.itemType === itemType,
        );
        return {
          itemType,
          state: item?.state ?? BookingChecklistState.PENDING,
          isRequired: item?.isRequired ?? true,
          notes: item?.verificationNotes ?? null,
          reviewer: item?.checkedBy ? this.personName(item.checkedBy) : null,
          reviewedAt: item?.verifiedAt?.toISOString() ?? null,
          evidence:
            item?.evidence.map((record) => ({
              id: record.id,
              document: record.document,
              communication: record.communication,
              notes: record.notes,
              addedBy: this.personName(record.addedBy),
              addedAt: record.createdAt.toISOString(),
            })) ?? [],
        };
      }),
      customerApprovalHistory: booking.customerApprovals.map((approval) => ({
        id: approval.id,
        status: approval.status,
        confirmationCommunicationId: approval.confirmationCommunicationId,
        evidenceCommunicationId: approval.evidenceCommunicationId,
        evidenceDocument: approval.evidenceDocument,
        notes: approval.notes,
        requestedCorrections: approval.requestedCorrections,
        reviewedBy: this.personName(approval.reviewedBy),
        reviewedAt: approval.reviewedAt.toISOString(),
      })),
      customerCommunicationReferences: booking.communications,
      protection: booking.protection
        ? {
            applicability: booking.protection.applicability,
            certificateStatus: booking.protection.certificateStatus,
            certificateReference: booking.protection.certificateReference,
            certificateIssueDate:
              booking.protection.certificateIssueDate?.toISOString() ?? null,
            certificateDocument: booking.protection.certificateDocument,
            applicableComponents: booking.protection.applicableComponents,
            relatedPaymentIds: booking.protection.relatedPaymentIds,
            notes: booking.protection.notes,
            reviewedBy: this.personName(booking.protection.updatedBy),
            reviewedAt: booking.protection.updatedAt.toISOString(),
          }
        : null,
      ticketReferences: booking.etickets,
      documentReferences: booking.documents.map((document) => ({
        id: document.id,
        fileName: document.fileName,
        category: document.category,
        revisionNumber: document.revisionNumber,
        bookingSupplierId: document.bookingSupplierId,
        passengerPaymentId: document.passengerPaymentId,
        supplierPaymentId: document.supplierPaymentId,
      })),
    };
  }

  private async assertChecklistComplete(
    tx: Prisma.TransactionClient,
    bookingId: string,
  ) {
    const items = await tx.bookingChecklistItem.findMany({
      where: { bookingId },
    });
    const incomplete = OFFICIAL_CHECKLIST_ITEMS.filter((itemType) => {
      const item = items.find((candidate) => candidate.itemType === itemType);
      if (!item) return true;
      if (item.isRequired) return item.state !== BookingChecklistState.CHECKED;
      return (
        item.state !== BookingChecklistState.NOT_APPLICABLE ||
        !item.verificationNotes?.trim()
      );
    });
    if (incomplete.length) {
      throw new ConflictException(
        `Complete all applicable Admin checklist items before finalization: ${incomplete.join(', ')}.`,
      );
    }
  }

  private async requireBookingAccess(
    tx: Prisma.TransactionClient | PrismaService,
    bookingId: string,
    user: AuthenticatedUser,
  ) {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        leadId: true,
        folderNumber: true,
        salesAdvisorId: true,
        operationsOwnerId: true,
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    if (
      !user.permissions.includes('booking.view_all') &&
      booking.salesAdvisorId !== user.id &&
      booking.operationsOwnerId !== user.id
    ) {
      throw new ForbiddenException('You cannot access this booking reply.');
    }
    return booking;
  }

  private async requireReply(
    tx: Prisma.TransactionClient,
    bookingId: string,
    replyId: string,
  ) {
    const reply = await tx.adminPcReply.findFirst({
      where: { id: replyId, bookingId },
    });
    if (!reply) throw new NotFoundException('Admin PC Reply not found.');
    return reply;
  }

  private requireEditPermission(user: AuthenticatedUser) {
    if (!user.permissions.includes('admin.pc_reply.edit')) {
      throw new ForbiddenException('Admin PC Reply editing is not allowed.');
    }
  }

  private canEdit(user: AuthenticatedUser) {
    return (
      user.permissions.includes('admin.pc_reply.edit') ||
      user.permissions.includes('admin.pc_reply.finalize')
    );
  }

  private async lockBooking(tx: Prisma.TransactionClient, bookingId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${bookingId}))`;
  }

  private async log(
    tx: Prisma.TransactionClient,
    actorUserId: string,
    entityId: string,
    action: string,
    newValues: Prisma.InputJsonObject,
    requestMetadata?: RequestMetadata,
  ) {
    await this.audit.log(
      {
        actorUserId,
        entityType: 'AdminPcReply',
        entityId,
        action,
        newValues,
        requestMetadata,
      },
      tx,
    );
  }

  private personName(person: { firstName: string; lastName: string }) {
    return `${person.firstName} ${person.lastName}`.trim();
  }

  private money(value: Prisma.Decimal | number | string) {
    return new Prisma.Decimal(value).toFixed(2);
  }
}

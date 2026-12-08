import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  BookingChecklistItemType,
  BookingCommunicationDirection,
  BookingCommunicationProvider,
  BookingCommunicationStatus,
  BookingConfirmationTemplateType,
  BookingDeliveryStatus,
  BookingProtectionApplicability,
  BookingTemplateVersionStatus,
  CustomerApprovalStatus,
  PassengerPaymentStatus,
  Prisma,
} from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuditService } from '../audit/audit.service';
import type { RequestMetadata } from '../common/request-metadata';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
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
import {
  ConfirmationRendererService,
  escapeHtml,
} from './confirmation-renderer.service';
import { MockEmailProvider } from './mock-email.provider';

const personSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
} satisfies Prisma.UserSelect;

const timelineInclude = {
  templateVersion: {
    include: { template: { select: { id: true, name: true, type: true } } },
  },
  createdBy: { select: personSelect },
  attachments: {
    include: {
      document: {
        select: {
          id: true,
          fileName: true,
          fileType: true,
          category: true,
          revisionNumber: true,
        },
      },
    },
  },
} satisfies Prisma.BookingCommunicationInclude;

@Injectable()
export class BookingConfirmationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly renderer: ConfirmationRendererService,
    private readonly provider: MockEmailProvider,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  providerStatus() {
    return this.provider.status();
  }

  listTemplates(query: TemplateQueryDto, user: AuthenticatedUser) {
    const canManage = user.permissions.includes('booking_template.manage');
    return this.prisma.bookingEmailTemplate.findMany({
      where: {
        ...(query.type && { type: query.type }),
        ...((query.activeOnly ?? !canManage) && { isActive: true }),
      },
      include: {
        versions: {
          where: canManage
            ? undefined
            : { status: BookingTemplateVersionStatus.APPROVED },
          orderBy: { version: 'desc' },
          include: {
            createdBy: { select: personSelect },
            approvedBy: { select: personSelect },
          },
        },
        createdBy: { select: personSelect },
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  async createTemplate(
    dto: CreateBookingTemplateDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const content = this.cleanTemplate(dto);
    const template = await this.prisma.$transaction(async (tx) => {
      const created = await tx.bookingEmailTemplate.create({
        data: {
          name: dto.name.trim(),
          type: dto.type,
          createdById: user.id,
          versions: {
            create: {
              version: 1,
              ...content,
              createdById: user.id,
            },
          },
        },
        include: { versions: true },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'BookingEmailTemplate',
          entityId: created.id,
          action: 'BOOKING_EMAIL_TEMPLATE_CREATED',
          newValues: { name: created.name, type: created.type, version: 1 },
          requestMetadata: metadata,
        },
        tx,
      );
      return created;
    });
    return template;
  }

  async createTemplateVersion(
    templateId: string,
    dto: CreateBookingTemplateVersionDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const content = this.cleanTemplate(dto);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${templateId}))`;
      const template = await tx.bookingEmailTemplate.findUnique({
        where: { id: templateId },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
      if (!template) throw new NotFoundException('Template not found.');
      const version = await tx.bookingEmailTemplateVersion.create({
        data: {
          templateId,
          version: (template.versions[0]?.version ?? 0) + 1,
          ...content,
          createdById: user.id,
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'BookingEmailTemplate',
          entityId: templateId,
          action: 'BOOKING_EMAIL_TEMPLATE_VERSION_CREATED',
          newValues: { version: version.version },
          requestMetadata: metadata,
        },
        tx,
      );
      return version;
    });
  }

  async approveTemplateVersion(
    templateId: string,
    versionId: string,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const version = await tx.bookingEmailTemplateVersion.findFirst({
        where: { id: versionId, templateId },
        include: { template: true },
      });
      if (!version) throw new NotFoundException('Template version not found.');
      if (version.status !== BookingTemplateVersionStatus.DRAFT)
        throw new ConflictException('Only a draft template can be approved.');
      if (
        version.template.type === BookingConfirmationTemplateType.DEPOSIT &&
        process.env.DEPOSIT_CONFIRMATION_APPROVAL_ENABLED !== 'true'
      )
        throw new ConflictException(
          'Deposit template approval is disabled until company wording is confirmed.',
        );
      const approved = await tx.bookingEmailTemplateVersion.update({
        where: { id: versionId },
        data: {
          status: BookingTemplateVersionStatus.APPROVED,
          approvedById: user.id,
          approvedAt: new Date(),
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'BookingEmailTemplate',
          entityId: templateId,
          action: 'BOOKING_EMAIL_TEMPLATE_VERSION_APPROVED',
          newValues: { versionId, version: approved.version },
          requestMetadata: metadata,
        },
        tx,
      );
      return approved;
    });
  }

  async updateTemplate(
    templateId: string,
    dto: UpdateBookingTemplateDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const updated = await this.prisma.bookingEmailTemplate.update({
      where: { id: templateId },
      data: { isActive: dto.isActive },
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'BookingEmailTemplate',
      entityId: templateId,
      action: 'BOOKING_EMAIL_TEMPLATE_STATUS_CHANGED',
      newValues: { isActive: updated.isActive },
      requestMetadata: metadata,
    });
    return updated;
  }

  async workspace(bookingId: string, user: AuthenticatedUser) {
    await this.requireBookingAccess(bookingId, user);
    const [communications, approvals, protection, checklistEvidence] =
      await Promise.all([
        this.prisma.bookingCommunication.findMany({
          where: { bookingId },
          include: timelineInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
        this.prisma.customerApproval.findMany({
          where: { bookingId },
          include: {
            reviewedBy: { select: personSelect },
            evidenceDocument: {
              select: { id: true, fileName: true, category: true },
            },
          },
          orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
        }),
        this.prisma.bookingProtection.findUnique({
          where: { bookingId },
          include: {
            certificateDocument: {
              select: { id: true, fileName: true, category: true },
            },
            updatedBy: { select: personSelect },
          },
        }),
        this.prisma.bookingChecklistEvidence.findMany({
          where: { checklistItem: { bookingId } },
          include: {
            checklistItem: { select: { itemType: true } },
            document: {
              select: { id: true, fileName: true, category: true },
            },
            communication: {
              select: { id: true, subject: true, status: true },
            },
            addedBy: { select: personSelect },
          },
          orderBy: { createdAt: 'desc' },
        }),
      ]);
    return {
      provider: this.provider.status(),
      communications,
      approvals,
      protection,
      checklistEvidence,
    };
  }

  async generate(
    bookingId: string,
    dto: GenerateBookingConfirmationDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const booking = await this.bookingForConfirmation(bookingId, user);
    const version = await this.prisma.bookingEmailTemplateVersion.findUnique({
      where: { id: dto.templateVersionId },
      include: { template: true },
    });
    if (!version || !version.template.isActive)
      throw new NotFoundException('Active template version not found.');
    if (
      version.template.type === BookingConfirmationTemplateType.FULL_PAYMENT &&
      version.status !== BookingTemplateVersionStatus.APPROVED
    )
      throw new ConflictException(
        'Full Payment confirmations require an approved template version.',
      );
    this.assertRecipient(booking.customer, dto.recipient);
    const documents = await this.requireDocuments(
      bookingId,
      dto.documentIds ?? [],
    );
    const context = this.renderContext(
      booking,
      dto.customerAction,
      dto.additionalNotes,
    );
    if (version.template.type === BookingConfirmationTemplateType.DEPOSIT)
      context.warnings.push(
        'Deposit confirmation is an internal draft; customer sending is disabled.',
      );
    const rendered = this.renderer.render(
      version.subjectTemplate,
      version.htmlTemplate,
      version.textTemplate,
      context.values,
    );
    const previousConfirmation = await this.prisma.customerApproval.findFirst({
      where: { bookingId, status: CustomerApprovalStatus.CONFIRMED },
      include: { confirmationCommunication: true },
      orderBy: { reviewedAt: 'desc' },
    });
    const requiresRenewedApproval = Boolean(
      previousConfirmation?.confirmationCommunication?.materialFingerprint &&
      previousConfirmation.confirmationCommunication.materialFingerprint !==
        context.materialFingerprint,
    );
    if (requiresRenewedApproval)
      context.warnings.push(
        'Material booking details changed after the latest recorded customer confirmation.',
      );
    const providerStatus = this.provider.status();
    const communication = await this.prisma.$transaction(async (tx) => {
      const created = await tx.bookingCommunication.create({
        data: {
          bookingId,
          customerId: booking.customerId,
          templateVersionId: version.id,
          direction: BookingCommunicationDirection.OUTBOUND,
          status: BookingCommunicationStatus.DRAFT,
          provider:
            providerStatus.provider ?? BookingCommunicationProvider.MANUAL,
          isMock: providerStatus.provider === BookingCommunicationProvider.MOCK,
          recipient: dto.recipient.trim().toLowerCase(),
          subject: rendered.subject,
          htmlContent: rendered.html,
          textContent: rendered.text,
          renderWarnings: context.warnings,
          materialFingerprint: context.materialFingerprint,
          requiresRenewedApproval,
          synchronizationStatus: providerStatus.state,
          createdById: user.id,
          attachments: {
            create: documents.map((document) => ({ documentId: document.id })),
          },
        },
        include: timelineInclude,
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'BookingCommunication',
          entityId: created.id,
          action: 'BOOKING_CONFIRMATION_DRAFT_GENERATED',
          newValues: {
            bookingId,
            templateVersionId: version.id,
            templateVersion: version.version,
            recipient: created.recipient,
            attachmentCount: documents.length,
            warningCount: context.warnings.length,
          },
          requestMetadata: metadata,
        },
        tx,
      );
      return created;
    });
    return communication;
  }

  async send(
    bookingId: string,
    communicationId: string,
    dto: SendBookingCommunicationDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    if (!dto.confirm)
      throw new BadRequestException(
        'Explicit sending confirmation is required.',
      );
    const item = await this.prisma.bookingCommunication.findFirst({
      where: { id: communicationId, bookingId },
      include: {
        templateVersion: { include: { template: true } },
        booking: { include: { customer: true } },
      },
    });
    if (!item || !item.booking)
      throw new NotFoundException('Booking communication not found.');
    await this.requireBookingAccess(bookingId, user);
    if (item.status === BookingCommunicationStatus.SENT) return item;
    if (item.status !== BookingCommunicationStatus.DRAFT)
      throw new ConflictException('Only a draft communication can be sent.');
    if (
      !item.templateVersion ||
      item.templateVersion.status !== BookingTemplateVersionStatus.APPROVED
    )
      throw new ConflictException('Only an approved template can be sent.');
    if (
      item.templateVersion.template.type ===
      BookingConfirmationTemplateType.DEPOSIT
    )
      throw new ConflictException(
        'Deposit confirmation sending is disabled until company wording is approved.',
      );
    if (!item.recipient)
      throw new BadRequestException('A recipient email is required.');
    this.assertRecipient(item.booking.customer, item.recipient);
    if (dto.mockOutcome && process.env.NODE_ENV === 'production')
      throw new BadRequestException(
        'Mock outcomes are not allowed in production.',
      );

    const claimed = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`booking-email:${communicationId}`}))`;
      const duplicate = await tx.bookingCommunication.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
      });
      if (duplicate && duplicate.id !== communicationId)
        throw new ConflictException('This send key was already used.');
      const changed = await tx.bookingCommunication.updateMany({
        where: {
          id: communicationId,
          status: BookingCommunicationStatus.DRAFT,
        },
        data: {
          status: BookingCommunicationStatus.QUEUED,
          idempotencyKey: dto.idempotencyKey,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          'This communication is already being sent.',
        );
      return true;
    });
    if (!claimed) throw new ConflictException('Unable to claim communication.');
    try {
      const sent = this.provider.send({
        recipient: item.recipient,
        outcome: dto.mockOutcome,
        conversationId: item.conversationId,
      });
      const updated = await this.prisma.bookingCommunication.update({
        where: { id: communicationId },
        data: {
          status: BookingCommunicationStatus.SENT,
          deliveryStatus: BookingDeliveryStatus.ACCEPTED,
          isMock: true,
          provider: BookingCommunicationProvider.MOCK,
          providerMessageId: sent.providerMessageId,
          conversationId: sent.conversationId,
          sentAt: sent.acceptedAt,
          synchronizationStatus: 'MOCK_ACCEPTED_NOT_DELIVERED',
        },
        include: timelineInclude,
      });
      await this.audit.log({
        actorUserId: user.id,
        entityType: 'BookingCommunication',
        entityId: communicationId,
        action: 'BOOKING_CONFIRMATION_MOCK_SENT',
        newValues: {
          bookingId,
          isMock: true,
          deliveryStatus: updated.deliveryStatus,
        },
        requestMetadata: metadata,
      });
      return updated;
    } catch (error) {
      await this.prisma.bookingCommunication.update({
        where: { id: communicationId },
        data: {
          status: BookingCommunicationStatus.FAILED,
          deliveryStatus: BookingDeliveryStatus.FAILED,
          errorCode:
            error instanceof ServiceUnavailableException
              ? 'PROVIDER_UNAVAILABLE'
              : 'SEND_FAILED',
          synchronizationStatus: 'MOCK_FAILED',
        },
      });
      throw error;
    }
  }

  async receiveMockReply(
    dto: MockIncomingReplyDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    if (this.provider.status().provider !== BookingCommunicationProvider.MOCK)
      throw new ServiceUnavailableException('Mock email mode is not enabled.');
    if (dto.providerMessageId) {
      const existing = await this.prisma.bookingCommunication.findUnique({
        where: { providerMessageId: dto.providerMessageId },
        include: timelineInclude,
      });
      if (existing) return existing;
    }
    const referencedIds = [
      dto.inReplyTo,
      ...(dto.referenceMessageIds ?? []),
    ].filter((value): value is string => Boolean(value));
    const candidates = await this.prisma.bookingCommunication.findMany({
      where: {
        direction: BookingCommunicationDirection.OUTBOUND,
        status: BookingCommunicationStatus.SENT,
        OR: [
          ...(dto.conversationId
            ? [{ conversationId: dto.conversationId }]
            : []),
          ...(referencedIds.length
            ? [{ providerMessageId: { in: referencedIds } }]
            : []),
        ],
      },
      include: { booking: { include: { customer: true } } },
      take: 20,
    });
    const sender = dto.sender.trim().toLowerCase();
    const valid = candidates.filter(
      (candidate) =>
        candidate.booking &&
        this.customerEmails(candidate.booking.customer).includes(sender),
    );
    const bookingIds = [...new Set(valid.map((item) => item.bookingId))];
    const match = bookingIds.length === 1 ? valid[0] : null;
    const status = match
      ? BookingCommunicationStatus.RECEIVED
      : bookingIds.length > 1
        ? BookingCommunicationStatus.AMBIGUOUS
        : BookingCommunicationStatus.UNMATCHED;
    const communication = await this.prisma.bookingCommunication.create({
      data: {
        bookingId: match?.bookingId,
        customerId: match?.customerId,
        direction: BookingCommunicationDirection.INBOUND,
        status,
        provider: BookingCommunicationProvider.MOCK,
        deliveryStatus: BookingDeliveryStatus.DELIVERED,
        isMock: true,
        sender,
        recipient: process.env.MICROSOFT_MAILBOX_ADDRESS?.trim().toLowerCase(),
        subject: dto.subject.trim(),
        textContent: dto.textContent.trim(),
        renderWarnings: [],
        providerMessageId:
          dto.providerMessageId ?? `mock-reply-${randomUUID()}`,
        conversationId: dto.conversationId ?? match?.conversationId,
        inReplyTo: dto.inReplyTo,
        referenceMessageIds: dto.referenceMessageIds ?? [],
        synchronizationStatus: `MOCK_${status}`,
        createdById: user.id,
        receivedAt: new Date(),
      },
      include: timelineInclude,
    });
    if (match?.booking)
      await this.notifications.create({
        userId: match.booking.salesAdvisorId,
        type: 'GENERAL',
        title: 'Customer booking reply received',
        message: `A mock customer reply for folder ${match.booking.folderNumber} requires review.`,
        entityType: 'Booking',
        entityId: match.bookingId ?? undefined,
        metadata: { communicationId: communication.id, isMock: true },
      });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'BookingCommunication',
      entityId: communication.id,
      action: 'MOCK_CUSTOMER_REPLY_RECEIVED',
      newValues: {
        status,
        bookingId: communication.bookingId,
        isMock: true,
      },
      requestMetadata: metadata,
    });
    return communication;
  }

  async linkReply(
    communicationId: string,
    dto: LinkBookingReplyDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const booking = await this.requireBookingAccess(dto.bookingId, user);
    const communication = await this.prisma.bookingCommunication.findUnique({
      where: { id: communicationId },
    });
    if (!communication || communication.direction !== 'INBOUND')
      throw new NotFoundException('Incoming communication not found.');
    if (!communication.sender)
      throw new ConflictException('Incoming communication has no sender.');
    const customer = await this.prisma.customer.findUniqueOrThrow({
      where: { id: booking.customerId },
    });
    if (
      !this.customerEmails(customer).includes(
        communication.sender.toLowerCase(),
      )
    )
      throw new ConflictException(
        'Reply sender is not a known email for the selected customer.',
      );
    const updated = await this.prisma.bookingCommunication.update({
      where: { id: communicationId },
      data: {
        bookingId: booking.id,
        customerId: booking.customerId,
        status: BookingCommunicationStatus.RECEIVED,
        synchronizationStatus: 'MANUALLY_LINKED',
      },
      include: timelineInclude,
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'BookingCommunication',
      entityId: communicationId,
      action: 'CUSTOMER_REPLY_MANUALLY_LINKED',
      newValues: { bookingId: booking.id },
      requestMetadata: metadata,
    });
    return updated;
  }

  async recordApproval(
    bookingId: string,
    dto: RecordCustomerApprovalDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    await this.requireBookingAccess(bookingId, user);
    const confirmation = await this.prisma.bookingCommunication.findFirst({
      where: {
        id: dto.confirmationCommunicationId,
        bookingId,
        direction: BookingCommunicationDirection.OUTBOUND,
      },
    });
    if (!confirmation)
      throw new BadRequestException(
        'Confirmation does not belong to this Booking.',
      );
    if (dto.evidenceCommunicationId) {
      const evidence = await this.prisma.bookingCommunication.findFirst({
        where: {
          id: dto.evidenceCommunicationId,
          bookingId,
          direction: BookingCommunicationDirection.INBOUND,
        },
      });
      if (!evidence)
        throw new BadRequestException(
          'Reply evidence does not belong to this Booking.',
        );
    }
    if (dto.evidenceDocumentId)
      await this.requireDocuments(bookingId, [dto.evidenceDocumentId]);
    if (
      dto.status === CustomerApprovalStatus.CONFIRMED &&
      !dto.evidenceCommunicationId &&
      !dto.evidenceDocumentId &&
      !dto.notes?.trim()
    )
      throw new BadRequestException(
        'Confirmed status requires reply evidence, a document or manual evidence notes.',
      );
    const approval = await this.prisma.customerApproval.create({
      data: {
        bookingId,
        confirmationCommunicationId: confirmation.id,
        evidenceCommunicationId: dto.evidenceCommunicationId,
        evidenceDocumentId: dto.evidenceDocumentId,
        status: dto.status,
        notes: dto.notes?.trim(),
        requestedCorrections: dto.requestedCorrections?.trim(),
        reviewedById: user.id,
      },
      include: { reviewedBy: { select: personSelect } },
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'CustomerApproval',
      entityId: approval.id,
      action: 'CUSTOMER_APPROVAL_REVIEWED',
      newValues: {
        bookingId,
        status: approval.status,
        confirmationCommunicationId: confirmation.id,
        hasReplyEvidence: Boolean(dto.evidenceCommunicationId),
        hasDocumentEvidence: Boolean(dto.evidenceDocumentId),
      },
      requestMetadata: metadata,
    });
    return approval;
  }

  async addChecklistEvidence(
    bookingId: string,
    itemType: BookingChecklistItemType,
    dto: AddChecklistEvidenceDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    await this.requireBookingAccess(bookingId, user);
    if (Boolean(dto.documentId) === Boolean(dto.communicationId))
      throw new BadRequestException(
        'Select exactly one document or communication as evidence.',
      );
    const item = await this.prisma.bookingChecklistItem.findFirst({
      where: { bookingId, itemType },
    });
    if (!item) throw new NotFoundException('Checklist item not found.');
    if (dto.documentId)
      await this.requireDocuments(bookingId, [dto.documentId]);
    if (dto.communicationId) {
      const communication = await this.prisma.bookingCommunication.findFirst({
        where: { id: dto.communicationId, bookingId },
      });
      if (!communication)
        throw new BadRequestException(
          'Communication does not belong to this Booking.',
        );
    }
    const evidence = await this.prisma.bookingChecklistEvidence.create({
      data: {
        checklistItemId: item.id,
        documentId: dto.documentId,
        communicationId: dto.communicationId,
        notes: dto.notes?.trim(),
        addedById: user.id,
      },
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'BookingChecklistItem',
      entityId: item.id,
      action: 'BOOKING_CHECKLIST_EVIDENCE_ADDED',
      newValues: {
        evidenceId: evidence.id,
        documentId: dto.documentId,
        communicationId: dto.communicationId,
      },
      requestMetadata: metadata,
    });
    return evidence;
  }

  async updateProtection(
    bookingId: string,
    dto: UpdateBookingProtectionDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    await this.requireBookingAccess(bookingId, user);
    if (
      dto.applicability === BookingProtectionApplicability.NOT_APPLICABLE &&
      !dto.notes?.trim()
    )
      throw new BadRequestException('Not Applicable requires review notes.');
    if (dto.certificateDocumentId)
      await this.requireDocuments(bookingId, [dto.certificateDocumentId]);
    if (dto.relatedPaymentIds?.length) {
      const count = await this.prisma.passengerPayment.count({
        where: { bookingId, id: { in: dto.relatedPaymentIds } },
      });
      if (count !== new Set(dto.relatedPaymentIds).size)
        throw new BadRequestException(
          'A related payment is outside this Booking.',
        );
    }
    if (
      dto.certificateStatus === 'ISSUED' &&
      (dto.applicability !== BookingProtectionApplicability.APPLICABLE ||
        !dto.certificateReference?.trim() ||
        !dto.certificateIssueDate ||
        !dto.certificateDocumentId)
    )
      throw new BadRequestException(
        'Issued status requires Applicable, certificate reference, issue date and certificate document.',
      );
    const previous = await this.prisma.bookingProtection.findUnique({
      where: { bookingId },
    });
    const protection = await this.prisma.bookingProtection.upsert({
      where: { bookingId },
      create: {
        bookingId,
        applicability: dto.applicability,
        certificateStatus: dto.certificateStatus,
        certificateReference: dto.certificateReference?.trim(),
        certificateIssueDate: dto.certificateIssueDate
          ? new Date(dto.certificateIssueDate)
          : null,
        certificateDocumentId: dto.certificateDocumentId,
        applicableComponents: dto.applicableComponents ?? [],
        relatedPaymentIds: dto.relatedPaymentIds ?? [],
        approvedWording: dto.approvedWording?.trim(),
        notes: dto.notes?.trim(),
        updatedById: user.id,
      },
      update: {
        applicability: dto.applicability,
        certificateStatus: dto.certificateStatus,
        certificateReference: dto.certificateReference?.trim() || null,
        certificateIssueDate: dto.certificateIssueDate
          ? new Date(dto.certificateIssueDate)
          : null,
        certificateDocumentId: dto.certificateDocumentId ?? null,
        applicableComponents: dto.applicableComponents ?? [],
        relatedPaymentIds: dto.relatedPaymentIds ?? [],
        approvedWording: dto.approvedWording?.trim() || null,
        notes: dto.notes?.trim() || null,
        updatedById: user.id,
      },
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'BookingProtection',
      entityId: protection.id,
      action: 'BOOKING_PROTECTION_REVIEWED',
      oldValues: previous
        ? {
            applicability: previous.applicability,
            certificateStatus: previous.certificateStatus,
          }
        : undefined,
      newValues: {
        bookingId,
        applicability: protection.applicability,
        certificateStatus: protection.certificateStatus,
        hasCertificateDocument: Boolean(protection.certificateDocumentId),
      },
      requestMetadata: metadata,
    });
    return protection;
  }

  private cleanTemplate(input: {
    subjectTemplate: string;
    htmlTemplate: string;
    textTemplate: string;
  }) {
    const value = {
      subjectTemplate: input.subjectTemplate.trim(),
      htmlTemplate: this.renderer.sanitizeHtml(input.htmlTemplate.trim()),
      textTemplate: input.textTemplate.trim(),
    };
    this.renderer.validate(
      value.subjectTemplate,
      value.htmlTemplate,
      value.textTemplate,
    );
    return value;
  }

  private async requireBookingAccess(
    bookingId: string,
    user: AuthenticatedUser,
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        customerId: true,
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
    )
      throw new ForbiddenException(
        'You cannot access this Booking communication.',
      );
    return booking;
  }

  private async requireDocuments(bookingId: string, ids: string[]) {
    if (!ids.length) return [];
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException(
        'Duplicate attachment selections are not allowed.',
      );
    const documents = await this.prisma.bookingDocument.findMany({
      where: { bookingId, id: { in: ids }, deletedAt: null },
      select: {
        id: true,
        fileName: true,
        fileType: true,
        category: true,
      },
    });
    if (documents.length !== ids.length)
      throw new BadRequestException('An attachment is outside this Booking.');
    return documents;
  }

  private async bookingForConfirmation(
    bookingId: string,
    user: AuthenticatedUser,
  ) {
    await this.requireBookingAccess(bookingId, user);
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        customer: true,
        passengers: { include: { customerPassenger: true } },
        salesAdvisor: {
          include: { department: { select: { name: true } } },
        },
        finance: true,
        passengerPayments: { orderBy: { paymentDate: 'asc' } },
        saleSubmission: { include: { installments: true } },
        suppliers: {
          include: {
            supplier: { select: { name: true } },
            pnrImports: {
              where: { isCurrent: true },
              include: { segments: { orderBy: { sequence: 'asc' } } },
              orderBy: { importedAt: 'desc' },
            },
            eTickets: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        specialRequests: {
          include: { passenger: true, bookingSupplier: true },
          orderBy: { createdAt: 'asc' },
        },
        protection: true,
        customerApprovals: {
          orderBy: { reviewedAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    return booking;
  }

  private renderContext(
    booking: Awaited<
      ReturnType<BookingConfirmationsService['bookingForConfirmation']>
    >,
    customerAction?: string,
    additionalNotes?: string,
  ) {
    const warnings: string[] = [];
    const passengers = booking.passengers;
    if (!passengers.length)
      warnings.push('No Booking passengers are recorded.');
    for (const passenger of passengers) {
      if (passenger.customerPassenger?.verificationStatus !== 'VERIFIED')
        warnings.push(
          `Passenger ${passenger.firstName} ${passenger.lastName} is not verified.`,
        );
    }
    const pnrImports = booking.suppliers.flatMap(
      (supplier) => supplier.pnrImports,
    );
    const segments = pnrImports.flatMap((pnr) => pnr.segments);
    if (
      booking.suppliers.some((supplier) =>
        ['INTERNATIONAL_FLIGHT', 'BUDGET_CARRIER'].includes(
          supplier.category ?? '',
        ),
      ) &&
      !segments.length
    )
      warnings.push('No reviewed flight itinerary is available.');
    const deadlines = booking.suppliers
      .map((supplier) => supplier.deadline)
      .filter((value): value is Date => Boolean(value));
    const earliestDeadline = deadlines.sort(
      (left, right) => left.getTime() - right.getTime(),
    )[0];
    if (earliestDeadline && earliestDeadline.getTime() < Date.now())
      warnings.push('The recorded fare or supplier deadline has expired.');

    const revenue = booking.finance?.expectedRevenue ?? booking.sellingPrice;
    const received = booking.passengerPayments
      .filter(
        (payment) =>
          payment.status === PassengerPaymentStatus.RECEIVED ||
          payment.status === PassengerPaymentStatus.VERIFIED,
      )
      .reduce(
        (sum, payment) => sum.plus(payment.amount),
        new Prisma.Decimal(0),
      );
    const calculatedOutstanding = revenue.minus(received);
    const outstanding = calculatedOutstanding.isNegative()
      ? new Prisma.Decimal(0)
      : calculatedOutstanding;
    const paymentStatus = outstanding.isZero()
      ? 'FULLY PAID'
      : received.isZero()
        ? 'UNPAID'
        : 'PARTIALLY PAID';
    const tickets = booking.suppliers.flatMap((supplier) => supplier.eTickets);
    const ticketStatus = tickets.length
      ? tickets.every((ticket) => ticket.status === 'ISSUED')
        ? 'ISSUED'
        : 'PARTIALLY ISSUED / REVIEW REQUIRED'
      : 'NOT ISSUED';
    const reservationStatus = [
      ...new Set(booking.suppliers.map((supplier) => supplier.status)),
    ].join(', ');
    const latestProtection = booking.protection;
    if (
      latestProtection?.applicability === 'APPLICABLE' &&
      !latestProtection.approvedWording?.trim()
    )
      warnings.push('Approved financial protection wording is missing.');

    const passengerRows = passengers
      .map(
        (passenger) =>
          `<tr><td>${escapeHtml(passenger.title)}</td><td>${escapeHtml(passenger.firstName)}</td><td>${escapeHtml(passenger.middleName)}</td><td>${escapeHtml(passenger.lastName)}</td><td>${escapeHtml(passenger.passengerType)}</td><td>${escapeHtml(this.date(passenger.dateOfBirth))}</td><td>${escapeHtml(passenger.nationality)}</td></tr>`,
      )
      .join('');
    const passengerTable = `<table><thead><tr><th>Title</th><th>First name</th><th>Middle name</th><th>Surname</th><th>Type</th><th>Date of birth</th><th>Nationality</th></tr></thead><tbody>${passengerRows}</tbody></table>`;
    const passengerText = passengers
      .map(
        (passenger) =>
          `${[passenger.title, passenger.firstName, passenger.middleName, passenger.lastName].filter(Boolean).join(' ')} | ${passenger.passengerType ?? 'Type not recorded'} | DOB ${this.date(passenger.dateOfBirth)} | ${passenger.nationality ?? 'Nationality not recorded'}`,
      )
      .join('\n');
    const itineraryHtml = segments
      .map(
        (segment) =>
          `<article><strong>${escapeHtml(segment.marketingAirlineName ?? segment.marketingAirlineCode)} ${escapeHtml(segment.flightNumber)}</strong><br>${escapeHtml(segment.departureAirportName ?? segment.departureAirportCode)} ${escapeHtml(segment.departureLocal)} → ${escapeHtml(segment.arrivalAirportName ?? segment.arrivalAirportCode)} ${escapeHtml(segment.arrivalLocal)}<br>Terminal ${escapeHtml(segment.departureTerminal ?? 'Not confirmed')} → ${escapeHtml(segment.arrivalTerminal ?? 'Not confirmed')} · Class ${escapeHtml(segment.reservationClass ?? 'Not confirmed')} · Cabin ${escapeHtml(segment.cabinClass ?? 'Not confirmed')} · Baggage ${escapeHtml(segment.baggageAllowance ?? 'Not confirmed')} · Hand baggage ${escapeHtml(segment.handBaggage ?? 'Not confirmed')}</article>`,
      )
      .join('<hr>');
    const itineraryText = segments
      .map(
        (segment) =>
          `${segment.marketingAirlineName ?? segment.marketingAirlineCode} ${segment.flightNumber}: ${segment.departureAirportCode} ${segment.departureLocal} -> ${segment.arrivalAirportCode} ${segment.arrivalLocal}; class ${segment.reservationClass ?? 'not confirmed'}; baggage ${segment.baggageAllowance ?? 'not confirmed'}`,
      )
      .join('\n');
    const serviceLines = booking.specialRequests.map((request) => {
      const scope = request.passenger
        ? `${request.passenger.firstName} ${request.passenger.lastName}`
        : (request.bookingSupplier?.description ?? 'Booking');
      return `${request.type}: ${request.details} (${request.status}; ${scope})`;
    });
    const priceRows: Array<[string, Prisma.Decimal | number]> = [
      ['Total price', revenue],
      ['Approved fees', booking.finance?.fees ?? 0],
      ['Approved discounts', booking.finance?.discounts ?? 0],
      ['Approved surcharge', booking.finance?.surcharge ?? 0],
      ['Amount received', received],
      ['Outstanding balance', outstanding],
    ];
    const priceSummaryHtml = `<table>${priceRows.map(([label, amount]) => `<tr><th>${label}</th><td>${escapeHtml(booking.currency)} ${new Prisma.Decimal(amount).toFixed(2)}</td></tr>`).join('')}</table>`;
    const priceSummaryText = priceRows
      .map(
        ([label, amount]) =>
          `${label}: ${booking.currency} ${new Prisma.Decimal(amount).toFixed(2)}`,
      )
      .join('\n');
    const values = {
      customerName: escapeHtml(
        `${booking.customer.firstName} ${booking.customer.lastName}`,
      ),
      bookingReference: escapeHtml(booking.folderNumber),
      agentName: escapeHtml(
        `${booking.salesAdvisor.firstName} ${booking.salesAdvisor.lastName}`,
      ),
      agentTeam: escapeHtml(booking.salesAdvisor.department?.name ?? ''),
      companyName: escapeHtml(
        process.env.COMPANY_DISPLAY_NAME?.trim() || 'Neo Tourism',
      ),
      passengerTable,
      passengerText,
      itineraryHtml,
      itineraryText,
      rawGdsText: pnrImports.map((pnr) => escapeHtml(pnr.rawText)).join('\n\n'),
      servicesHtml: serviceLines.length
        ? `<ul>${serviceLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`
        : 'No additional services are recorded.',
      servicesText:
        serviceLines.join('\n') || 'No additional services are recorded.',
      bookingStatus: escapeHtml(reservationStatus || booking.status),
      ticketStatus: escapeHtml(ticketStatus),
      paymentStatus: escapeHtml(paymentStatus),
      customerConfirmationStatus: escapeHtml(
        booking.customerApprovals?.[0]?.status ?? 'NOT REQUESTED',
      ),
      priceSummaryHtml,
      priceSummaryText,
      paymentInstructions: '',
      financialProtection: escapeHtml(
        latestProtection?.applicability === 'APPLICABLE'
          ? latestProtection.approvedWording ||
              'Protection wording pending approval.'
          : latestProtection?.applicability === 'NOT_APPLICABLE'
            ? 'Recorded as not applicable; see reviewed booking record.'
            : 'Financial protection status requires review.',
      ),
      travelRequirements: '',
      customerAction: escapeHtml(customerAction ?? ''),
      additionalNotes: escapeHtml(additionalNotes ?? ''),
      agentSignature: escapeHtml(
        `${booking.salesAdvisor.firstName} ${booking.salesAdvisor.lastName}${booking.salesAdvisor.department?.name ? ` · ${booking.salesAdvisor.department.name}` : ''}`,
      ),
    };
    const materialFingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          passengers: passengers.map((passenger) => ({
            id: passenger.id,
            title: passenger.title,
            firstName: passenger.firstName,
            middleName: passenger.middleName,
            lastName: passenger.lastName,
            passengerType: passenger.passengerType,
            dateOfBirth: passenger.dateOfBirth,
            nationality: passenger.nationality,
          })),
          segments: segments.map((segment) => ({
            id: segment.id,
            departureLocal: segment.departureLocal,
            arrivalLocal: segment.arrivalLocal,
            flightNumber: segment.flightNumber,
            status: segment.reservationStatus,
          })),
          revenue: revenue.toString(),
          received: received.toString(),
          ticketStatus,
        }),
      )
      .digest('hex');
    return { values, warnings, materialFingerprint };
  }

  private customerEmails(customer: {
    email: string | null;
    secondaryEmail: string | null;
  }) {
    return [customer.email, customer.secondaryEmail]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLowerCase());
  }

  private assertRecipient(
    customer: { email: string | null; secondaryEmail: string | null },
    recipient: string,
  ) {
    if (!this.customerEmails(customer).includes(recipient.trim().toLowerCase()))
      throw new BadRequestException(
        'Recipient must be an existing customer email address.',
      );
  }

  private date(value: Date | null) {
    return value ? value.toISOString().slice(0, 10) : 'Not recorded';
  }
}

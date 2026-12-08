import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuditService } from '../audit/audit.service';
import { AdminPcRepliesService } from '../bookings/services/admin-pc-replies.service';
import type { RequestMetadata } from '../common/request-metadata';
import { PnrService } from '../pnr/pnr.service';
import { PrismaService } from '../prisma/prisma.service';
import { BrightsunParser, BRIGHTSUN_PARSER_VERSION } from './brightsun.parser';
import type {
  ApproveSupplierImportDto,
  CreateSupplierFileImportDto,
  CreateSupplierTextImportDto,
  MatchSupplierImportDto,
  RejectSupplierImportDto,
  SupplierImportQueryDto,
} from './dto/supplier-import.dto';
import { EmlParser } from './eml.parser';
import type {
  ParsedEmailAttachment,
  SupplierExtraction,
  UploadedSupplierFile,
} from './supplier-import.types';

const importDetailInclude = {
  supplier: { select: { id: true, name: true } },
  booking: {
    select: {
      id: true,
      folderNumber: true,
      destination: true,
      travelStartDate: true,
      travelEndDate: true,
      customer: { select: { firstName: true, lastName: true } },
    },
  },
  bookingSupplier: {
    select: { id: true, description: true, supplierId: true },
  },
  importedBy: { select: { id: true, firstName: true, lastName: true } },
  reviewedBy: { select: { id: true, firstName: true, lastName: true } },
  attachments: {
    select: {
      id: true,
      kind: true,
      fileName: true,
      fileType: true,
      fileSize: true,
      fingerprint: true,
      bookingDocumentId: true,
      createdAt: true,
    },
  },
  tickets: {
    include: {
      passenger: {
        select: { id: true, title: true, firstName: true, lastName: true },
      },
    },
  },
} satisfies Prisma.SupplierImportInclude;

@Injectable()
export class SupplierImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brightSun: BrightsunParser,
    private readonly eml: EmlParser,
    private readonly pnr: PnrService,
    private readonly replies: AdminPcRepliesService,
    private readonly audit: AuditService,
  ) {}

  createText(
    dto: CreateSupplierTextImportDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const text = this.eml.normalizeText(dto.content);
    return this.create(
      {
        sourceType: 'PASTED_TEXT',
        rawContent: text,
        sourceBytes: Buffer.from(text),
        supplierId: dto.supplierId,
        referenceYear: dto.referenceYear,
        attachments: [],
      },
      user,
      metadata,
    );
  }

  async createFiles(
    dto: CreateSupplierFileImportDto,
    files: UploadedSupplierFile[],
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    if (!files.length)
      throw new BadRequestException('Select at least one file.');
    if (files.length > 6)
      throw new BadRequestException('A maximum of six files is allowed.');
    const emlFile = files.find(
      (file) => this.extension(file.originalname) === 'eml',
    );
    if (
      files.filter((file) => this.extension(file.originalname) === 'eml')
        .length > 1
    )
      throw new BadRequestException('Upload one EML source email per import.');
    const parsed = emlFile ? this.eml.parse(emlFile.buffer) : null;
    const uploaded = files
      .filter((file) => file !== emlFile)
      .map((file) => this.uploadedAttachment(file));
    const embedded = (parsed?.attachments ?? []).map((file) =>
      this.parsedAttachment(file),
    );
    const attachments = [...uploaded, ...embedded];
    if (!emlFile && !attachments.length)
      throw new BadRequestException(
        'No supported supplier document was found.',
      );
    const sourceBytes =
      emlFile?.buffer ?? Buffer.concat(attachments.map((item) => item.content));
    return this.create(
      {
        sourceType: emlFile ? 'EML' : 'FILE_UPLOAD',
        sourceFileName: emlFile
          ? this.safeFileName(emlFile.originalname)
          : files[0].originalname,
        sourceMimeType: emlFile?.mimetype ?? files[0].mimetype,
        rawContent: parsed?.normalizedText ?? '',
        messageId: parsed?.messageId,
        sourceBytes,
        supplierId: dto.supplierId,
        referenceYear: dto.referenceYear,
        warnings: [
          ...(parsed?.warnings ?? []),
          ...(!emlFile
            ? [
                'Document extraction is unavailable; files were preserved for manual review.',
              ]
            : []),
        ],
        attachments: [
          ...(emlFile
            ? [
                {
                  kind: 'ORIGINAL_EMAIL' as const,
                  fileName: this.safeFileName(emlFile.originalname),
                  fileType: 'message/rfc822',
                  content: emlFile.buffer,
                },
              ]
            : []),
          ...attachments,
        ],
      },
      user,
      metadata,
    );
  }

  async list(query: SupplierImportQueryDto) {
    return this.prisma.supplierImport.findMany({
      where: query.status ? { status: query.status as never } : undefined,
      select: {
        id: true,
        sourceType: true,
        sourceFileName: true,
        parserAdapter: true,
        parserVersion: true,
        status: true,
        supplierName: true,
        supplierBookingReference: true,
        ibeReference: true,
        airlinePnr: true,
        reportedAmount: true,
        reportedCurrency: true,
        amountProvisional: true,
        booking: { select: { id: true, folderNumber: true } },
        importedBy: { select: { id: true, firstName: true, lastName: true } },
        importedAt: true,
        reviewedAt: true,
        appliedAt: true,
        _count: { select: { attachments: true, tickets: true } },
      },
      orderBy: [{ importedAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
  }

  async detail(id: string) {
    const item = await this.prisma.supplierImport.findUnique({
      where: { id },
      include: importDetailInclude,
    });
    if (!item) throw new NotFoundException('Supplier import not found.');
    return {
      ...item,
      candidates: await this.matchCandidates(
        item.extraction as unknown as SupplierExtraction,
        item.supplierId,
      ),
    };
  }

  async match(
    id: string,
    dto: MatchSupplierImportDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const booking = await this.requireBooking(dto.bookingId, user, true);
    this.requireBookingSupplier(booking, dto.bookingSupplierId);
    const updated = await this.prisma.supplierImport.update({
      where: { id },
      data: {
        bookingId: dto.bookingId,
        bookingSupplierId: dto.bookingSupplierId ?? null,
        status: 'MATCHED',
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
      include: importDetailInclude,
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'SupplierImport',
      entityId: id,
      action: 'SUPPLIER_IMPORT_MATCHED',
      newValues: {
        bookingId: dto.bookingId,
        bookingSupplierId: dto.bookingSupplierId ?? null,
      },
      requestMetadata: metadata,
    });
    return updated;
  }

  async approve(
    id: string,
    dto: ApproveSupplierImportDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const item = await this.prisma.supplierImport.findUnique({
      where: { id },
      include: { attachments: true },
    });
    if (!item) throw new NotFoundException('Supplier import not found.');
    if (item.status === 'IMPORTED') return this.detail(id);
    if (item.status === 'REJECTED')
      throw new ConflictException('Rejected imports cannot be applied.');
    const booking = await this.requireBooking(dto.bookingId, user, true);
    const bookingSupplier = this.requireBookingSupplier(
      booking,
      dto.bookingSupplierId,
    );
    if (
      item.supplierId &&
      bookingSupplier &&
      item.supplierId !== bookingSupplier.supplierId
    )
      throw new ConflictException(
        'Selected product belongs to a different supplier.',
      );
    const extraction = item.extraction as unknown as SupplierExtraction;

    if (dto.acceptedFields.includes('ITINERARY')) {
      if (!extraction.itinerary?.segments.length || !item.rawContent)
        throw new BadRequestException('No reviewed itinerary is available.');
      await this.pnr.applyBooking(
        dto.bookingId,
        {
          rawText: item.rawContent,
          pnr: extraction.airlinePnr,
          bookingSupplierId: dto.bookingSupplierId ?? null,
          reviewNotes: `Supplier import ${item.id}`,
          passengers: extraction.itinerary.passengers.map((passenger) => ({
            sequence: passenger.sequence,
            title: passenger.title,
            firstName: passenger.firstName,
            middleName: passenger.middleName,
            lastName: passenger.lastName,
            passengerType: passenger.passengerType,
          })),
          segments: extraction.itinerary.segments.map((segment) => ({
            sequence: segment.sequence,
            marketingAirlineCode: segment.marketingAirlineCode,
            operatingCarrierCode: segment.operatingCarrierCode,
            flightNumber: segment.flightNumber,
            reservationClass: segment.reservationClass,
            cabinClass: segment.cabinClass,
            departureAirportCode: segment.departureAirportCode,
            departureLocal: segment.departureLocal,
            departureTerminal: segment.departureTerminal,
            arrivalAirportCode: segment.arrivalAirportCode,
            arrivalLocal: segment.arrivalLocal,
            arrivalTerminal: segment.arrivalTerminal,
            reservationStatus: segment.reservationStatus,
            bookedSeats: segment.bookedSeats,
            aircraft: segment.aircraft,
            baggageStatus: segment.baggageStatus,
            baggageAllowance: segment.baggageAllowance,
            handBaggage: segment.handBaggage,
            meal: segment.meal,
            additionalServices: segment.additionalServices,
          })),
        },
        user,
        metadata,
      );
    }

    const applied = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`supplier-import:${id}`}))`;
      const locked = await tx.supplierImport.findUniqueOrThrow({
        where: { id },
      });
      if (locked.status === 'IMPORTED') return locked;
      const changes: string[] = [];
      const documentIds = await this.applyDocuments(
        tx,
        item.attachments,
        dto,
        user.id,
        changes,
      );
      await this.applyReferences(
        tx,
        extraction,
        { supplierId: bookingSupplier?.supplierId ?? item.supplierId },
        dto,
        changes,
      );
      await this.applyReportedAmount(tx, extraction, dto, changes);
      await this.applyTickets(
        tx,
        extraction,
        item,
        dto,
        booking.passengers,
        booking.saleSubmissionId,
        bookingSupplier?.sourceSaleProductId ?? null,
        documentIds.eTicketDocumentId,
        changes,
      );
      const result = await tx.supplierImport.update({
        where: { id },
        data: {
          supplierId: bookingSupplier?.supplierId ?? item.supplierId,
          bookingId: dto.bookingId,
          bookingSupplierId: dto.bookingSupplierId ?? null,
          saleSubmissionProductId: bookingSupplier?.sourceSaleProductId ?? null,
          status: 'IMPORTED',
          reviewedById: user.id,
          reviewedAt: new Date(),
          appliedAt: new Date(),
          appliedChanges: changes,
          reviewNotes: dto.reviewNotes?.trim(),
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'SupplierImport',
          entityId: id,
          action: 'SUPPLIER_IMPORT_APPLIED',
          newValues: {
            bookingId: dto.bookingId,
            bookingSupplierId: dto.bookingSupplierId ?? null,
            acceptedFields: dto.acceptedFields,
            changes,
          },
          requestMetadata: metadata,
        },
        tx,
      );
      return result;
    });
    await this.replies.refreshDraftFromBooking(dto.bookingId);
    return { ...applied, detail: await this.detail(id) };
  }

  async reject(
    id: string,
    dto: RejectSupplierImportDto,
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    const updated = await this.prisma.supplierImport.update({
      where: { id },
      data: {
        status: 'REJECTED',
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewNotes: dto.reason.trim(),
      },
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'SupplierImport',
      entityId: id,
      action: 'SUPPLIER_IMPORT_REJECTED',
      newValues: { reason: dto.reason.trim() },
      requestMetadata: metadata,
    });
    return updated;
  }

  async attachment(id: string, attachmentId: string) {
    const attachment = await this.prisma.supplierImportAttachment.findFirst({
      where: { id: attachmentId, supplierImportId: id },
    });
    if (!attachment)
      throw new NotFoundException('Import attachment not found.');
    return attachment;
  }

  async suppliers() {
    return this.prisma.supplier.findMany({
      where: { isActive: true },
      select: { id: true, name: true, supplierType: true },
      orderBy: { name: 'asc' },
    });
  }

  private async create(
    input: {
      sourceType: 'PASTED_TEXT' | 'EML' | 'FILE_UPLOAD';
      sourceFileName?: string;
      sourceMimeType?: string;
      sourceBytes: Buffer;
      rawContent: string;
      messageId?: string | null;
      supplierId?: string;
      referenceYear?: number;
      warnings?: string[];
      attachments: Array<{
        kind:
          | 'ORIGINAL_EMAIL'
          | 'BOOKING_CONFIRMATION'
          | 'E_TICKET'
          | 'SUPPLIER_INVOICE'
          | 'OTHER';
        fileName: string;
        fileType: string;
        content: Buffer;
      }>;
    },
    user: AuthenticatedUser,
    metadata?: RequestMetadata,
  ) {
    if (input.supplierId)
      await this.prisma.supplier.findFirstOrThrow({
        where: { id: input.supplierId, isActive: true },
      });
    const sourceFingerprint = this.hash(input.sourceBytes);
    const dedupeKey = input.messageId
      ? `MESSAGE:${this.hash(Buffer.from(input.messageId.trim().toLowerCase()))}`
      : `SOURCE:${sourceFingerprint}`;
    const extraction = this.brightSun.parse(
      input.rawContent || 'Unsupported document import',
      input.referenceYear,
    );
    const supplier = input.supplierId
      ? await this.prisma.supplier.findUnique({
          where: { id: input.supplierId },
        })
      : extraction.supplierName
        ? await this.prisma.supplier.findFirst({
            where: {
              name: { equals: extraction.supplierName, mode: 'insensitive' },
              isActive: true,
            },
          })
        : null;
    const warnings = [
      ...(input.warnings ?? []),
      ...extraction.warnings,
      ...(!supplier ? ['Select an existing supplier before approval.'] : []),
    ];
    const attachmentHashes = new Set<string>();
    const attachments = input.attachments.filter((attachment) => {
      const fingerprint = this.hash(attachment.content);
      if (attachmentHashes.has(fingerprint)) return false;
      attachmentHashes.add(fingerprint);
      return true;
    });
    const candidates = await this.matchCandidates(
      extraction,
      supplier?.id ?? null,
    );
    const status = this.candidateStatus(candidates);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dedupeKey}, 0))`;
      const duplicate = await tx.supplierImport.findFirst({
        where: {
          OR: [
            { dedupeKey },
            ...(input.messageId ? [{ messageId: input.messageId }] : []),
          ],
        },
        select: { id: true },
      });
      if (duplicate) return { duplicate: true, id: duplicate.id };

      const item = await tx.supplierImport.create({
        data: {
          sourceType: input.sourceType,
          sourceFileName: input.sourceFileName,
          sourceMimeType: input.sourceMimeType,
          sourceFingerprint,
          dedupeKey,
          messageId: input.messageId,
          parserAdapter: this.brightSun.supports(input.rawContent)
            ? 'BRIGHTSUN'
            : 'MANUAL_REVIEW',
          parserVersion: BRIGHTSUN_PARSER_VERSION,
          rawContent: input.rawContent || null,
          extraction: extraction as unknown as Prisma.InputJsonValue,
          warnings,
          status,
          supplierName: extraction.supplierName,
          supplierAccountCode: extraction.supplierAccountCode,
          supplierBookingReference: extraction.supplierBookingReference,
          ibeReference: extraction.ibeReference,
          airlinePnr: extraction.airlinePnr,
          bookingDate: extraction.bookingDate
            ? new Date(extraction.bookingDate)
            : null,
          reportedAmount: extraction.reportedAmount,
          reportedCurrency: extraction.reportedCurrency,
          amountProvisional: extraction.amountProvisional,
          supplierId: supplier?.id,
          importedById: user.id,
          attachments: {
            create: attachments.map((attachment) => ({
              kind: attachment.kind,
              fileName: attachment.fileName,
              fileType: attachment.fileType,
              fileSize: attachment.content.length,
              fingerprint: this.hash(attachment.content),
              content: Uint8Array.from(attachment.content),
            })),
          },
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'SupplierImport',
          entityId: item.id,
          action: 'SUPPLIER_IMPORT_CREATED',
          newValues: {
            sourceType: input.sourceType,
            sourceFingerprint,
            parserAdapter: this.brightSun.supports(input.rawContent)
              ? 'BRIGHTSUN'
              : 'MANUAL_REVIEW',
            candidateCount: candidates.length,
            attachmentCount: attachments.length,
          },
          requestMetadata: metadata,
        },
        tx,
      );
      return { duplicate: false, id: item.id };
    });
    if (result.duplicate)
      return { duplicate: true, import: await this.detail(result.id) };
    return {
      duplicate: false,
      import: await this.detail(result.id),
      candidates,
    };
  }

  private async matchCandidates(
    extraction: SupplierExtraction,
    supplierId: string | null,
  ) {
    const references = [
      extraction.supplierBookingReference,
      extraction.ibeReference,
      extraction.airlinePnr,
    ].filter((value): value is string => Boolean(value));
    const passengerNames = extraction.passengers.map((passenger) => ({
      firstName: passenger.firstName,
      lastName: passenger.lastName,
    }));
    if (!references.length && !passengerNames.length && !supplierId) return [];
    const bookings = await this.prisma.booking.findMany({
      where: {
        OR: [
          ...(references.length
            ? [
                {
                  references: {
                    some: {
                      reference: {
                        in: references,
                        mode: 'insensitive' as const,
                      },
                    },
                  },
                },
                {
                  suppliers: {
                    some: {
                      supplierReference: {
                        in: references,
                        mode: 'insensitive' as const,
                      },
                    },
                  },
                },
                {
                  pnrImports: {
                    some: {
                      pnr: { in: references, mode: 'insensitive' as const },
                    },
                  },
                },
              ]
            : []),
          ...(supplierId ? [{ suppliers: { some: { supplierId } } }] : []),
          ...passengerNames.map((passenger) => ({
            passengers: {
              some: {
                firstName: {
                  equals: passenger.firstName,
                  mode: 'insensitive' as const,
                },
                lastName: {
                  equals: passenger.lastName,
                  mode: 'insensitive' as const,
                },
              },
            },
          })),
        ],
      },
      include: {
        customer: { select: { firstName: true, lastName: true } },
        passengers: { orderBy: { createdAt: 'asc' } },
        suppliers: {
          include: {
            supplier: { select: { id: true, name: true } },
            references: true,
          },
        },
        references: true,
        pnrImports: {
          where: { isCurrent: true },
          include: { segments: { orderBy: { sequence: 'asc' } } },
        },
      },
      take: 30,
    });
    return bookings
      .map((booking) => this.scoreCandidate(booking, extraction, supplierId))
      .filter((candidate) => candidate.score > 0)
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.folderNumber.localeCompare(right.folderNumber),
      );
  }

  private scoreCandidate(
    booking: {
      id: string;
      folderNumber: string;
      travelStartDate: Date;
      travelEndDate: Date | null;
      customer: { firstName: string; lastName: string };
      passengers: Array<{
        id: string;
        title: string | null;
        firstName: string;
        lastName: string;
      }>;
      references: Array<{ reference: string }>;
      suppliers: Array<{
        id: string;
        supplierId: string;
        supplierReference: string | null;
        description: string | null;
        supplier: { id: string; name: string };
        references: Array<{ reference: string }>;
      }>;
      pnrImports: Array<{
        pnr: string | null;
        segments: Array<{
          departureAirportCode: string;
          arrivalAirportCode: string;
        }>;
      }>;
    },
    extraction: SupplierExtraction,
    supplierId: string | null,
  ) {
    const values = new Set([
      ...booking.references.map((item) => item.reference.toUpperCase()),
      ...booking.suppliers.flatMap((item) => [
        item.supplierReference?.toUpperCase() ?? '',
        ...item.references.map((reference) =>
          reference.reference.toUpperCase(),
        ),
      ]),
      ...booking.pnrImports.map((item) => item.pnr?.toUpperCase() ?? ''),
    ]);
    const matches: string[] = [];
    const conflicts: string[] = [];
    let score = 0;
    const exact = (label: string, value: string | null, points: number) => {
      if (!value) return;
      if (values.has(value.toUpperCase())) {
        score += points;
        matches.push(`${label} matches`);
      }
    };
    exact('Supplier reference', extraction.supplierBookingReference, 120);
    exact('IBE reference', extraction.ibeReference, 120);
    exact('Airline PNR', extraction.airlinePnr, 90);
    if (
      supplierId &&
      booking.suppliers.some((item) => item.supplierId === supplierId)
    ) {
      score += 30;
      matches.push('Supplier matches');
    }
    for (const passenger of extraction.passengers) {
      const found = booking.passengers.some(
        (item) =>
          this.name(item.firstName, item.lastName) ===
          this.name(passenger.firstName, passenger.lastName),
      );
      if (found) {
        score += 20;
        matches.push(
          `Passenger ${passenger.firstName} ${passenger.lastName} matches`,
        );
      } else
        conflicts.push(
          `Passenger ${passenger.firstName} ${passenger.lastName} not found`,
        );
    }
    const importedRoutes = extraction.itinerary?.segments.map(
      (segment) =>
        `${segment.departureAirportCode}-${segment.arrivalAirportCode}`,
    );
    const currentRoutes = booking.pnrImports.flatMap((item) =>
      item.segments.map(
        (segment) =>
          `${segment.departureAirportCode}-${segment.arrivalAirportCode}`,
      ),
    );
    if (importedRoutes?.length && currentRoutes.length) {
      if (importedRoutes.join('|') === currentRoutes.join('|')) {
        score += 30;
        matches.push('Itinerary route matches');
      } else conflicts.push('Itinerary route differs');
    }
    return {
      bookingId: booking.id,
      folderNumber: booking.folderNumber,
      customer: `${booking.customer.firstName} ${booking.customer.lastName}`,
      leadPassenger: booking.passengers[0]
        ? `${booking.passengers[0].firstName} ${booking.passengers[0].lastName}`
        : null,
      passengers: booking.passengers.map((passenger) => ({
        id: passenger.id,
        name: [passenger.title, passenger.firstName, passenger.lastName]
          .filter(Boolean)
          .join(' '),
      })),
      travelStartDate: booking.travelStartDate,
      travelEndDate: booking.travelEndDate,
      suppliers: booking.suppliers.map((item) => ({
        id: item.id,
        supplierId: item.supplierId,
        name: item.supplier.name,
        reference: item.supplierReference,
        description: item.description,
      })),
      score,
      matches,
      conflicts,
    };
  }

  private candidateStatus(candidates: Array<{ score: number }>) {
    if (!candidates.length || candidates[0].score < 40)
      return 'UNMATCHED' as const;
    if (candidates[1]?.score === candidates[0].score)
      return 'CONFLICT_DETECTED' as const;
    return candidates[0].score >= 80
      ? ('MATCHED' as const)
      : ('PENDING_REVIEW' as const);
  }

  private async applyReferences(
    tx: Prisma.TransactionClient,
    extraction: SupplierExtraction,
    item: { supplierId: string | null },
    dto: ApproveSupplierImportDto,
    changes: string[],
  ) {
    const references: Array<{
      field: string;
      type: 'SUPPLIER_REFERENCE' | 'IBE_REFERENCE' | 'PNR';
      value: string | null;
    }> = [
      {
        field: 'SUPPLIER_REFERENCE',
        type: 'SUPPLIER_REFERENCE',
        value: extraction.supplierBookingReference,
      },
      {
        field: 'IBE_REFERENCE',
        type: 'IBE_REFERENCE',
        value: extraction.ibeReference,
      },
      { field: 'AIRLINE_PNR', type: 'PNR', value: extraction.airlinePnr },
    ];
    for (const reference of references) {
      if (
        !dto.acceptedFields.includes(reference.field as never) ||
        !reference.value
      )
        continue;
      const exists = await tx.bookingReference.findFirst({
        where: {
          bookingId: dto.bookingId,
          bookingSupplierId: dto.bookingSupplierId ?? null,
          type: reference.type,
          reference: reference.value,
        },
      });
      if (!exists)
        await tx.bookingReference.create({
          data: {
            bookingId: dto.bookingId,
            bookingSupplierId: dto.bookingSupplierId ?? null,
            supplierId: item.supplierId,
            type: reference.type,
            reference: reference.value,
          },
        });
      changes.push(reference.field);
    }
    if (
      dto.bookingSupplierId &&
      dto.acceptedFields.includes('SUPPLIER_REFERENCE') &&
      extraction.supplierBookingReference
    )
      await tx.bookingSupplier.update({
        where: { id: dto.bookingSupplierId },
        data: { supplierReference: extraction.supplierBookingReference },
      });
  }

  private async applyReportedAmount(
    tx: Prisma.TransactionClient,
    extraction: SupplierExtraction,
    dto: ApproveSupplierImportDto,
    changes: string[],
  ) {
    if (
      !dto.bookingSupplierId ||
      !dto.acceptedFields.includes('REPORTED_AMOUNT') ||
      !extraction.reportedAmount ||
      !extraction.reportedCurrency
    )
      return;
    await tx.bookingSupplier.update({
      where: { id: dto.bookingSupplierId },
      data: {
        estimatedSupplierCost: extraction.reportedAmount,
        currency: extraction.reportedCurrency,
      },
    });
    changes.push('REPORTED_AMOUNT_AS_ESTIMATE');
  }

  private async applyDocuments(
    tx: Prisma.TransactionClient,
    attachments: Array<{
      id: string;
      kind: string;
      fileName: string;
      fileType: string;
      fileSize: number;
      content: Uint8Array;
      bookingDocumentId: string | null;
    }>,
    dto: ApproveSupplierImportDto,
    userId: string,
    changes: string[],
  ) {
    if (!dto.acceptedFields.includes('DOCUMENTS'))
      return { eTicketDocumentId: null };
    let eTicketDocumentId: string | null = null;
    for (const attachment of attachments) {
      if (attachment.bookingDocumentId) {
        if (attachment.kind === 'E_TICKET')
          eTicketDocumentId = attachment.bookingDocumentId;
        continue;
      }
      const category =
        attachment.kind === 'E_TICKET'
          ? 'E_TICKET'
          : attachment.kind === 'BOOKING_CONFIRMATION'
            ? 'BOOKING_CONFIRMATION'
            : attachment.kind === 'SUPPLIER_INVOICE'
              ? 'SUPPLIER_INVOICE'
              : 'OTHER';
      const document = await tx.bookingDocument.create({
        data: {
          bookingId: dto.bookingId,
          bookingSupplierId: dto.bookingSupplierId ?? null,
          fileName: attachment.fileName,
          fileType: attachment.fileType,
          fileSize: attachment.fileSize,
          content: Uint8Array.from(attachment.content),
          category,
          notes: 'Approved supplier import attachment.',
          uploadedById: userId,
        },
      });
      await tx.supplierImportAttachment.update({
        where: { id: attachment.id },
        data: { bookingDocumentId: document.id },
      });
      if (attachment.kind === 'E_TICKET') eTicketDocumentId = document.id;
    }
    changes.push('DOCUMENTS');
    return { eTicketDocumentId };
  }

  private async applyTickets(
    tx: Prisma.TransactionClient,
    extraction: SupplierExtraction,
    item: { id: string },
    dto: ApproveSupplierImportDto,
    passengers: Array<{
      id: string;
      customerPassengerId: string | null;
      firstName: string;
      lastName: string;
    }>,
    saleSubmissionId: string | null,
    saleSubmissionProductId: string | null,
    documentId: string | null,
    changes: string[],
  ) {
    if (!dto.acceptedFields.includes('TICKETS')) return;
    const explicit = new Map(
      (dto.ticketPassengerMatches ?? []).map((match) => [
        match.ticketNumber.toUpperCase(),
        match.passengerId,
      ]),
    );
    for (const ticket of extraction.tickets) {
      let passengerId = explicit.get(ticket.ticketNumber.toUpperCase()) ?? null;
      if (
        passengerId &&
        !passengers.some((passenger) => passenger.id === passengerId)
      )
        throw new BadRequestException(
          'Ticket passenger does not belong to the selected Booking.',
        );
      if (!passengerId && ticket.passengerName) {
        const normalized = this.nameFromText(ticket.passengerName);
        const exact = passengers.filter(
          (passenger) =>
            this.name(passenger.firstName, passenger.lastName) === normalized,
        );
        if (exact.length === 1) passengerId = exact[0].id;
      }
      if (!passengerId && passengers.length === 1)
        passengerId = passengers[0].id;
      if (!passengerId)
        throw new BadRequestException(
          `Select a passenger for ticket ${ticket.ticketNumber}.`,
        );
      const bookingPassenger = passengers.find(
        (passenger) => passenger.id === passengerId,
      );
      const salePassenger =
        saleSubmissionId && bookingPassenger?.customerPassengerId
          ? await tx.saleSubmissionPassenger.findFirst({
              where: {
                saleSubmissionId,
                customerPassengerId: bookingPassenger.customerPassengerId,
              },
              select: { id: true },
            })
          : null;
      const dedupeKey = `${dto.bookingId}:${ticket.ticketNumber.replace(/\s/g, '').toUpperCase()}`;
      await tx.eTicket.upsert({
        where: { dedupeKey },
        update: {},
        create: {
          bookingId: dto.bookingId,
          bookingSupplierId: dto.bookingSupplierId ?? null,
          passengerId,
          saleSubmissionProductId,
          saleSubmissionPassengerId: salePassenger?.id ?? null,
          supplierImportId: item.id,
          documentId,
          ticketNumber: ticket.ticketNumber,
          dedupeKey,
          airlineCode: ticket.airlineCode,
          pnr: extraction.airlinePnr,
          issuedAt: ticket.issuedAt ? new Date(ticket.issuedAt) : null,
          status: ticket.status,
          passengerName: ticket.passengerName,
        },
      });
    }
    changes.push('TICKETS');
  }

  private async requireBooking(
    id: string,
    user: AuthenticatedUser,
    editable: boolean,
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: { passengers: true, suppliers: true },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    if (
      !user.permissions.includes('booking.view_all') &&
      booking.salesAdvisorId !== user.id &&
      booking.operationsOwnerId !== user.id
    )
      throw new ForbiddenException('You cannot access this Booking.');
    if (
      editable &&
      booking.folderStatus === 'CLOSED' &&
      !user.permissions.includes('booking.closed.edit')
    )
      throw new ForbiddenException('This Booking Folder is closed.');
    return booking;
  }

  private requireBookingSupplier(
    booking: {
      suppliers: Array<{
        id: string;
        supplierId: string;
        sourceSaleProductId: string | null;
      }>;
    },
    bookingSupplierId?: string | null,
  ) {
    if (!bookingSupplierId) return null;
    const supplier = booking.suppliers.find(
      (item) => item.id === bookingSupplierId,
    );
    if (!supplier)
      throw new BadRequestException(
        'Selected product does not belong to this Booking.',
      );
    return supplier;
  }

  private uploadedAttachment(file: UploadedSupplierFile) {
    this.assertAttachment(
      file.originalname,
      file.mimetype,
      file.buffer,
      file.size,
    );
    return {
      kind: this.attachmentKind(file.originalname),
      fileName: this.safeFileName(file.originalname),
      fileType: file.mimetype,
      content: file.buffer,
    };
  }

  private parsedAttachment(file: ParsedEmailAttachment) {
    this.assertAttachment(
      file.fileName,
      file.fileType,
      file.content,
      file.content.length,
    );
    return {
      kind: this.attachmentKind(file.fileName),
      fileName: this.safeFileName(file.fileName),
      fileType: file.fileType,
      content: file.content,
    };
  }

  private assertAttachment(
    fileName: string,
    fileType: string,
    content: Buffer,
    size: number,
  ) {
    if (!size || size > 10 * 1024 * 1024)
      throw new BadRequestException(
        'Each attachment must be between 1 byte and 10 MB.',
      );
    if (this.extension(fileName) === 'msg')
      throw new BadRequestException('MSG files are not supported in Batch 05.');
    const valid =
      (fileType === 'application/pdf' &&
        content.subarray(0, 5).toString() === '%PDF-') ||
      (fileType === 'image/jpeg' &&
        content[0] === 0xff &&
        content[1] === 0xd8 &&
        content[2] === 0xff) ||
      (fileType === 'image/png' &&
        content
          .subarray(0, 8)
          .equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          )) ||
      (fileType === 'image/webp' &&
        content.subarray(0, 4).toString() === 'RIFF' &&
        content.subarray(8, 12).toString() === 'WEBP');
    if (!valid)
      throw new BadRequestException(
        `Unsafe or unsupported attachment: ${this.safeFileName(fileName)}.`,
      );
  }

  private attachmentKind(fileName: string) {
    const value = fileName.toLowerCase();
    if (/e[-_ ]?ticket|ticket/.test(value)) return 'E_TICKET' as const;
    if (/invoice/.test(value)) return 'SUPPLIER_INVOICE' as const;
    if (/confirmation|booking/.test(value))
      return 'BOOKING_CONFIRMATION' as const;
    return 'OTHER' as const;
  }

  private safeFileName(value: string) {
    return (
      Array.from(value.split(/[\\/]/).pop() ?? '')
        .filter((character) => {
          const code = character.charCodeAt(0);
          return code >= 32 && code !== 127;
        })
        .join('')
        .slice(0, 255) || 'supplier-document'
    );
  }

  private extension(value: string) {
    return value.split('.').pop()?.toLowerCase() ?? '';
  }

  private hash(value: Buffer) {
    return createHash('sha256').update(value).digest('hex');
  }

  private name(firstName: string, lastName: string) {
    return `${firstName}${lastName}`.replace(/[^A-Z]/gi, '').toUpperCase();
  }

  private nameFromText(value: string) {
    const slash = value.split('/');
    return slash.length > 1
      ? this.name(slash[1].split(/\s/)[0], slash[0])
      : value.replace(/[^A-Z]/gi, '').toUpperCase();
  }
}

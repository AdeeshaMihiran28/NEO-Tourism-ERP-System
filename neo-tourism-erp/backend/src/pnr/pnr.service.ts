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
import type { RequestMetadata } from '../common/request-metadata';
import { PrismaService } from '../prisma/prisma.service';
import { AmadeusPnrParser } from './amadeus-pnr.parser';
import type {
  ApplyPnrDto,
  PreviewBookingPnrDto,
  PreviewPnrDto,
} from './dto/pnr.dto';
import type {
  ParsedFlightSegment,
  ParsedPnr,
  ParsedPnrPassenger,
} from './pnr.types';

const importInclude = {
  importedBy: { select: { id: true, firstName: true, lastName: true } },
  segments: { orderBy: { sequence: 'asc' as const } },
  passengers: { orderBy: { sequence: 'asc' as const } },
} satisfies Prisma.PnrImportInclude;

@Injectable()
export class PnrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: AmadeusPnrParser,
    private readonly audit: AuditService,
  ) {}

  async previewSale(
    saleSubmissionId: string,
    productId: string,
    dto: PreviewPnrDto,
    user: AuthenticatedUser,
  ) {
    this.permission(user, 'pnr.convert');
    const context = await this.saleContext(saleSubmissionId, productId, user);
    const parsed = this.parser.parse(dto.rawText, dto.referenceYear);
    parsed.passengers = this.matchPassengers(
      parsed.passengers,
      context.saleSubmission.passengers,
      'sale',
    );
    return this.previewResult(parsed, context.currentImport);
  }

  async previewBooking(
    bookingId: string,
    dto: PreviewBookingPnrDto,
    user: AuthenticatedUser,
  ) {
    this.permission(user, 'pnr.convert');
    const context = await this.bookingContext(
      bookingId,
      user,
      false,
      dto.bookingSupplierId,
    );
    this.assertBookingSupplier(context.suppliers, dto.bookingSupplierId);
    const parsed = this.parser.parse(dto.rawText, dto.referenceYear);
    parsed.passengers = this.matchPassengers(
      parsed.passengers,
      context.passengers,
      'booking',
    );
    return this.previewResult(parsed, context.currentImport);
  }

  async applySale(
    saleSubmissionId: string,
    productId: string,
    dto: ApplyPnrDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    this.permission(user, 'pnr.apply_sale');
    const context = await this.saleContext(
      saleSubmissionId,
      productId,
      user,
      true,
    );
    const reviewed = this.reviewed(dto);
    reviewed.passengers = this.matchPassengers(
      reviewed.passengers,
      context.saleSubmission.passengers,
      'sale',
    );
    this.assertApplicable(reviewed);
    const fingerprint = this.parser.fingerprint(dto.rawText);
    const dedupeKey = `SALE_PRODUCT:${productId}:${fingerprint}`;
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, `pnr:sale:${productId}`);
      const duplicate = await tx.pnrImport.findUnique({
        where: { dedupeKey },
        include: importInclude,
      });
      if (duplicate) return { duplicate: true, import: duplicate };
      const current = await tx.pnrImport.findFirst({
        where: { saleSubmissionProductId: productId, isCurrent: true },
        orderBy: { importedAt: 'desc' },
      });
      if (current)
        await tx.pnrImport.update({
          where: { id: current.id },
          data: { isCurrent: false, status: 'SUPERSEDED' },
        });
      const created = await this.createImport(tx, {
        targetType: 'SALE_PRODUCT',
        saleSubmissionProductId: productId,
        fingerprint,
        dedupeKey,
        reviewed,
        rawText: dto.rawText,
        userId: user.id,
        supersedesId: current?.id,
      });
      await tx.saleProductReference.deleteMany({
        where: { productId, type: 'PNR' },
      });
      if (reviewed.pnr)
        await tx.saleProductReference.create({
          data: { productId, type: 'PNR', value: reviewed.pnr },
        });
      const matchedPassengerIds = reviewed.passengers
        .map((passenger) => passenger.matchedSalePassengerId)
        .filter((id): id is string => Boolean(id));
      await tx.saleProductPassenger.createMany({
        data: matchedPassengerIds.map((passengerId) => ({
          productId,
          passengerId,
        })),
        skipDuplicates: true,
      });
      const first = reviewed.segments[0];
      const last = reviewed.segments.at(-1)!;
      await tx.saleSubmissionProduct.update({
        where: { id: productId },
        data: {
          pnrText: dto.rawText.trim(),
          description: this.itinerarySummary(reviewed.segments),
        },
      });
      await tx.saleSubmission.update({
        where: { id: saleSubmissionId },
        data: {
          travelStartDate: this.dateOnly(first.departureLocal),
          travelEndDate: this.dateOnly(last.arrivalLocal),
          destination: last.arrivalCity ?? last.arrivalAirportCode,
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'PnrImport',
          entityId: created.id,
          action: 'PNR_APPLIED_TO_SALE_PRODUCT',
          newValues: this.auditSummary(created.id, fingerprint, reviewed),
          metadata: {
            saleSubmissionId,
            productId,
            reviewNotes: dto.reviewNotes ?? null,
          },
          requestMetadata,
        },
        tx,
      );
      return {
        duplicate: false,
        import: await tx.pnrImport.findUniqueOrThrow({
          where: { id: created.id },
          include: importInclude,
        }),
      };
    });
  }

  async applyBooking(
    bookingId: string,
    dto: ApplyPnrDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    this.permission(user, 'pnr.apply_booking');
    const context = await this.bookingContext(
      bookingId,
      user,
      true,
      dto.bookingSupplierId,
    );
    this.assertBookingSupplier(context.suppliers, dto.bookingSupplierId);
    const reviewed = this.reviewed(dto);
    reviewed.passengers = this.matchPassengers(
      reviewed.passengers,
      context.passengers,
      'booking',
    );
    this.assertApplicable(reviewed);
    const fingerprint = this.parser.fingerprint(dto.rawText);
    const productScope = dto.bookingSupplierId ?? 'UNSCOPED';
    const dedupeKey = `BOOKING:${bookingId}:${productScope}:${fingerprint}`;
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, `pnr:booking:${bookingId}`);
      const duplicate = await tx.pnrImport.findUnique({
        where: { dedupeKey },
        include: importInclude,
      });
      if (duplicate) return { duplicate: true, import: duplicate };
      const current = await tx.pnrImport.findFirst({
        where: {
          bookingId,
          bookingSupplierId: dto.bookingSupplierId ?? null,
          isCurrent: true,
        },
        orderBy: { importedAt: 'desc' },
        include: { segments: { orderBy: { sequence: 'asc' } } },
      });
      if (current)
        await tx.pnrImport.update({
          where: { id: current.id },
          data: { isCurrent: false, status: 'SUPERSEDED' },
        });
      const created = await this.createImport(tx, {
        targetType: 'BOOKING',
        bookingId,
        bookingSupplierId: dto.bookingSupplierId ?? undefined,
        fingerprint,
        dedupeKey,
        reviewed,
        rawText: dto.rawText,
        userId: user.id,
        supersedesId: current?.id,
      });
      if (reviewed.pnr) {
        const existingReference = await tx.bookingReference.findFirst({
          where: {
            bookingId,
            bookingSupplierId: dto.bookingSupplierId ?? null,
            type: 'PNR',
            reference: reviewed.pnr,
          },
        });
        if (!existingReference)
          await tx.bookingReference.create({
            data: {
              bookingId,
              bookingSupplierId: dto.bookingSupplierId ?? null,
              type: 'PNR',
              reference: reviewed.pnr,
            },
          });
      }
      const first = reviewed.segments[0];
      const last = reviewed.segments.at(-1)!;
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          travelStartDate: this.dateOnly(first.departureLocal),
          travelEndDate: this.dateOnly(last.arrivalLocal),
          finalServiceDate: this.dateOnly(last.arrivalLocal),
          destination: last.arrivalCity ?? last.arrivalAirportCode,
        },
      });
      if (current && dto.bookingSupplierId)
        await tx.bookingProductIssue.create({
          data: {
            bookingId,
            bookingSupplierId: dto.bookingSupplierId,
            type: this.scheduleChanged(current.segments, reviewed.segments)
              ? 'SCHEDULE_CHANGE'
              : 'OTHER',
            originalDetails: JSON.stringify(
              this.segmentSummary(current.segments),
            ),
            revisedDetails: JSON.stringify(
              this.segmentSummary(reviewed.segments),
            ),
            reason:
              dto.reviewNotes?.trim() || 'Reviewed PNR revision imported.',
            notes: 'PNR import history preserves both versions.',
            createdById: user.id,
          },
        });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'PnrImport',
          entityId: created.id,
          action: current
            ? 'PNR_BOOKING_REVISION_APPLIED'
            : 'PNR_APPLIED_TO_BOOKING',
          newValues: this.auditSummary(created.id, fingerprint, reviewed),
          metadata: {
            bookingId,
            bookingSupplierId: dto.bookingSupplierId ?? null,
            reviewNotes: dto.reviewNotes ?? null,
          },
          requestMetadata,
        },
        tx,
      );
      return {
        duplicate: false,
        import: await tx.pnrImport.findUniqueOrThrow({
          where: { id: created.id },
          include: importInclude,
        }),
      };
    });
  }

  async listSale(
    saleSubmissionId: string,
    productId: string,
    user: AuthenticatedUser,
  ) {
    await this.saleContext(saleSubmissionId, productId, user);
    return this.list({ saleSubmissionProductId: productId });
  }

  async listBooking(bookingId: string, user: AuthenticatedUser) {
    await this.bookingContext(bookingId, user);
    return this.list({ bookingId });
  }

  async getSaleImport(
    saleSubmissionId: string,
    productId: string,
    importId: string,
    user: AuthenticatedUser,
  ) {
    await this.saleContext(saleSubmissionId, productId, user);
    return this.importDetail({
      id: importId,
      saleSubmissionProductId: productId,
    });
  }

  async getBookingImport(
    bookingId: string,
    importId: string,
    user: AuthenticatedUser,
  ) {
    await this.bookingContext(bookingId, user);
    return this.importDetail({ id: importId, bookingId });
  }

  private async list(where: Prisma.PnrImportWhereInput) {
    return this.prisma.pnrImport.findMany({
      where,
      select: {
        id: true,
        pnr: true,
        parserVersion: true,
        status: true,
        isCurrent: true,
        importedAt: true,
        warnings: true,
        bookingSupplier: { select: { id: true, description: true } },
        importedBy: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { segments: true, passengers: true } },
      },
      orderBy: [{ importedAt: 'desc' }, { id: 'desc' }],
    });
  }

  private async importDetail(where: Prisma.PnrImportWhereInput) {
    const result = await this.prisma.pnrImport.findFirst({
      where,
      include: importInclude,
    });
    if (!result) throw new NotFoundException('PNR import not found.');
    return result;
  }

  private reviewed(dto: ApplyPnrDto): ParsedPnr {
    const original = this.parser.parse(dto.rawText, dto.referenceYear);
    const segments = dto.segments.map((edited) => {
      const base = original.segments.find(
        (segment) => segment.sequence === edited.sequence,
      );
      if (!base)
        throw new BadRequestException(
          `Segment ${edited.sequence} was not present in the converted PNR.`,
        );
      return {
        ...base,
        ...edited,
        marketingAirlineCode: edited.marketingAirlineCode.toUpperCase(),
        operatingCarrierCode:
          edited.operatingCarrierCode?.toUpperCase() ?? null,
        departureAirportCode: edited.departureAirportCode.toUpperCase(),
        arrivalAirportCode: edited.arrivalAirportCode.toUpperCase(),
        reservationClass: edited.reservationClass?.toUpperCase() ?? null,
        reservationStatus: edited.reservationStatus?.toUpperCase() ?? null,
        baggageStatus: edited.baggageStatus ?? base.baggageStatus,
        additionalServices:
          edited.additionalServices ?? base.additionalServices,
      } satisfies ParsedFlightSegment;
    });
    const recalculated = this.parser.recalculate(segments);
    return {
      ...original,
      pnr: dto.pnr?.trim().toUpperCase() || original.pnr,
      passengers: dto.passengers.map((passenger) => ({
        ...passenger,
        title: passenger.title?.trim().toUpperCase() || null,
        firstName: passenger.firstName.trim().toUpperCase(),
        middleName: passenger.middleName?.trim().toUpperCase() || null,
        lastName: passenger.lastName.trim().toUpperCase(),
        warnings: [],
      })),
      segments: recalculated.segments,
      warnings: recalculated.warnings,
      requiresReview: recalculated.warnings.length > 0,
    };
  }

  private matchPassengers<
    T extends {
      id: string;
      firstName: string;
      middleName?: string | null;
      lastName: string;
    },
  >(
    extracted: ParsedPnrPassenger[],
    existing: T[],
    target: 'sale' | 'booking',
  ): ParsedPnrPassenger[] {
    return extracted.map((passenger) => {
      const key = this.name(
        `${passenger.firstName} ${passenger.middleName ?? ''} ${passenger.lastName}`,
      );
      const exact = existing.filter(
        (candidate) =>
          this.name(
            `${candidate.firstName} ${candidate.middleName ?? ''} ${candidate.lastName}`,
          ) === key,
      );
      const near = existing.filter(
        (candidate) =>
          this.distance(
            this.name(`${candidate.firstName}${candidate.lastName}`),
            this.name(`${passenger.firstName}${passenger.lastName}`),
          ) <= 2,
      );
      const matchStatus =
        exact.length > 1
          ? 'DUPLICATE'
          : exact.length === 1
            ? 'MATCHED'
            : near.length
              ? 'REVIEW_REQUIRED'
              : 'MISSING';
      const warnings = [...passenger.warnings];
      if (matchStatus === 'DUPLICATE')
        warnings.push(
          'Multiple existing passengers have this name; select manually.',
        );
      if (matchStatus === 'REVIEW_REQUIRED')
        warnings.push(
          'A similar passenger name exists; manual review is required.',
        );
      if (matchStatus === 'MISSING')
        warnings.push('No exact existing passenger match was found.');
      return {
        ...passenger,
        matchStatus,
        warnings,
        matchedBookingPassengerId:
          target === 'booking' && exact.length === 1 ? exact[0].id : null,
        matchedSalePassengerId:
          target === 'sale' && exact.length === 1 ? exact[0].id : null,
      };
    });
  }

  private async saleContext(
    saleSubmissionId: string,
    productId: string,
    user: AuthenticatedUser,
    editable = false,
  ) {
    const product = await this.prisma.saleSubmissionProduct.findFirst({
      where: { id: productId, saleSubmissionId },
      include: {
        saleSubmission: {
          include: { passengers: { orderBy: { createdAt: 'asc' } } },
        },
        pnrImports: {
          where: { isCurrent: true },
          orderBy: { importedAt: 'desc' },
          take: 1,
          include: { segments: true },
        },
      },
    });
    if (!product)
      throw new NotFoundException('Payment Card flight product not found.');
    const own = product.saleSubmission.submittedByUserId === user.id;
    if (
      !(own && user.permissions.includes('sale.view_own')) &&
      !user.permissions.includes('admin.sale_queue.view') &&
      !user.permissions.includes('admin.sale.accept')
    )
      throw new ForbiddenException(
        'You cannot access this Payment Card product.',
      );
    if (editable && (!own || product.saleSubmission.status !== 'DRAFT'))
      throw new ConflictException(
        'Only the owning Sales Agent can update a draft Payment Card.',
      );
    return { ...product, currentImport: product.pnrImports[0] ?? null };
  }

  private async bookingContext(
    bookingId: string,
    user: AuthenticatedUser,
    editable = false,
    bookingSupplierId?: string | null,
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        passengers: { orderBy: { createdAt: 'asc' } },
        suppliers: { select: { id: true, serviceType: true, category: true } },
        pnrImports: {
          where: {
            isCurrent: true,
            bookingSupplierId: bookingSupplierId ?? null,
          },
          orderBy: { importedAt: 'desc' },
          take: 1,
          include: { segments: true },
        },
      },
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
    return { ...booking, currentImport: booking.pnrImports[0] ?? null };
  }

  private assertBookingSupplier(
    suppliers: Array<{ id: string }>,
    bookingSupplierId?: string | null,
  ) {
    if (
      bookingSupplierId &&
      !suppliers.some((supplier) => supplier.id === bookingSupplierId)
    )
      throw new BadRequestException(
        'Selected product does not belong to this Booking.',
      );
  }

  private previewResult(
    parsed: ParsedPnr,
    current: { extraction: unknown; segments: unknown[] } | null,
  ) {
    return {
      extraction: parsed,
      previousImport: current ? { extraction: current.extraction } : null,
      differences: current ? this.differences(current.extraction, parsed) : [],
    };
  }

  private differences(previous: unknown, current: ParsedPnr) {
    const before = previous as Partial<ParsedPnr> | null;
    const differences: string[] = [];
    if (before?.pnr !== current.pnr)
      differences.push('Booking reference changed.');
    if ((before?.passengers?.length ?? 0) !== current.passengers.length)
      differences.push('Passenger count changed.');
    if ((before?.segments?.length ?? 0) !== current.segments.length)
      differences.push('Flight segment count changed.');
    const beforeSegments = before?.segments ?? [];
    current.segments.forEach((segment, index) => {
      const old = beforeSegments[index];
      if (!old) return;
      if (
        old.flightNumber !== segment.flightNumber ||
        old.departureLocal !== segment.departureLocal ||
        old.arrivalLocal !== segment.arrivalLocal
      )
        differences.push(
          `Segment ${segment.sequence} schedule or flight number changed.`,
        );
    });
    return differences;
  }

  private assertApplicable(parsed: ParsedPnr) {
    if (!parsed.segments.length)
      throw new BadRequestException(
        'At least one reviewed flight segment is required.',
      );
    if (
      parsed.segments.some(
        (segment) =>
          !segment.departureUtc ||
          !segment.arrivalUtc ||
          !segment.durationMinutes,
      )
    )
      throw new BadRequestException(
        'Resolve unknown airports, travel year and invalid durations before applying.',
      );
    const sequences = parsed.segments.map((segment) => segment.sequence);
    if (new Set(sequences).size !== sequences.length)
      throw new BadRequestException(
        'Flight segment sequence numbers must be unique.',
      );
  }

  private async createImport(
    tx: Prisma.TransactionClient,
    input: {
      targetType: 'BOOKING' | 'SALE_PRODUCT';
      bookingId?: string;
      bookingSupplierId?: string;
      saleSubmissionProductId?: string;
      fingerprint: string;
      dedupeKey: string;
      reviewed: ParsedPnr;
      rawText: string;
      userId: string;
      supersedesId?: string;
    },
  ) {
    return tx.pnrImport.create({
      data: {
        targetType: input.targetType,
        bookingId: input.bookingId,
        bookingSupplierId: input.bookingSupplierId,
        saleSubmissionProductId: input.saleSubmissionProductId,
        rawText: input.rawText.trim(),
        fingerprint: input.fingerprint,
        dedupeKey: input.dedupeKey,
        parserVersion: input.reviewed.parserVersion,
        pnr: input.reviewed.pnr,
        extraction: input.reviewed as unknown as Prisma.InputJsonValue,
        warnings: input.reviewed.warnings,
        supersedesId: input.supersedesId,
        importedById: input.userId,
        segments: {
          create: input.reviewed.segments.map((segment) =>
            this.segmentData(segment),
          ),
        },
        passengers: {
          create: input.reviewed.passengers.map((passenger) => ({
            sequence: passenger.sequence,
            title: passenger.title,
            firstName: passenger.firstName,
            middleName: passenger.middleName,
            lastName: passenger.lastName,
            passengerType: passenger.passengerType,
            matchStatus: passenger.matchStatus ?? 'REVIEW_REQUIRED',
            matchedBookingPassengerId: passenger.matchedBookingPassengerId,
            matchedSalePassengerId: passenger.matchedSalePassengerId,
            warnings: passenger.warnings,
          })),
        },
      },
    });
  }

  private segmentData(segment: ParsedFlightSegment) {
    const { warnings, ...data } = segment;
    void warnings;
    return {
      ...data,
      identityHash: createHash('sha256')
        .update(
          [
            segment.marketingAirlineCode,
            segment.flightNumber,
            segment.departureAirportCode,
            segment.arrivalAirportCode,
            segment.departureLocal,
          ].join('|'),
        )
        .digest('hex'),
      departureUtc: segment.departureUtc
        ? new Date(segment.departureUtc)
        : null,
      arrivalUtc: segment.arrivalUtc ? new Date(segment.arrivalUtc) : null,
      additionalServices: segment.additionalServices,
    };
  }

  private itinerarySummary(segments: ParsedFlightSegment[]) {
    return segments
      .map(
        (segment) =>
          `${segment.marketingAirlineCode}${segment.flightNumber} ${segment.departureAirportCode}-${segment.arrivalAirportCode} ${segment.departureLocal.replace('T', ' ')}`,
      )
      .join(' | ');
  }

  private segmentSummary(
    segments: Array<{
      flightNumber: string;
      departureLocal: string;
      arrivalLocal: string;
      departureAirportCode: string;
      arrivalAirportCode: string;
    }>,
  ) {
    return segments.map((segment) => ({
      flightNumber: segment.flightNumber,
      route: `${segment.departureAirportCode}-${segment.arrivalAirportCode}`,
      departureLocal: segment.departureLocal,
      arrivalLocal: segment.arrivalLocal,
    }));
  }

  private scheduleChanged(
    previous: Array<{
      flightNumber: string;
      departureLocal: string;
      arrivalLocal: string;
    }>,
    current: ParsedFlightSegment[],
  ) {
    return (
      previous.length !== current.length ||
      current.some((segment, index) => {
        const old = previous[index];
        return (
          !old ||
          old.flightNumber !== segment.flightNumber ||
          old.departureLocal !== segment.departureLocal ||
          old.arrivalLocal !== segment.arrivalLocal
        );
      })
    );
  }

  private auditSummary(id: string, fingerprint: string, parsed: ParsedPnr) {
    return {
      id,
      fingerprint,
      pnr: parsed.pnr,
      parserVersion: parsed.parserVersion,
      passengerCount: parsed.passengers.length,
      segmentCount: parsed.segments.length,
    };
  }

  private permission(user: AuthenticatedUser, permission: string) {
    if (!user.permissions.includes(permission))
      throw new ForbiddenException(`Missing permission: ${permission}.`);
  }

  private dateOnly(local: string) {
    return new Date(`${local.slice(0, 10)}T00:00:00.000Z`);
  }
  private name(value: string) {
    return value
      .normalize('NFKD')
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase();
  }
  private distance(left: string, right: string) {
    const row = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let i = 1; i <= left.length; i += 1) {
      let previous = row[0];
      row[0] = i;
      for (let j = 1; j <= right.length; j += 1) {
        const old = row[j];
        row[j] = Math.min(
          row[j] + 1,
          row[j - 1] + 1,
          previous + (left[i - 1] === right[j - 1] ? 0 : 1),
        );
        previous = old;
      }
    }
    return row[right.length];
  }
  private lock(tx: Prisma.TransactionClient, key: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
}

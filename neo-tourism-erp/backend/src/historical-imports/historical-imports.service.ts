import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  HistoricalImportFileType,
  HistoricalImportRowStatus,
  HistoricalImportStatus,
} from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { BranchesService } from '../branches/branches.service';
import { isUniqueConstraintError } from '../common/prisma-errors';
import type { RequestMetadata } from '../common/request-metadata';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ConfigureHistoricalImportDto,
  HistoricalColumnsQueryDto,
  HistoricalImportQueryDto,
  ResolveHistoricalImportRowDto,
  UploadHistoricalImportDto,
} from './dto/historical-import.dto';
import { HistoricalFileParser } from './historical-file.parser';
import type {
  HistoricalMapping,
  ParsedHistoricalFile,
  UploadedHistoricalFile,
} from './historical-import.types';
import {
  HistoricalNormalizer,
  type NormalizedHistoricalRow,
} from './historical-normalizer';

const MAX_FILE_SIZE = 10 * 1024 * 1024;

type PreparedRow = {
  rowNumber: number;
  sourceFingerprint: string;
  status: HistoricalImportRowStatus;
  originalValues: Prisma.InputJsonValue;
  normalizedValues: Prisma.InputJsonValue;
  validationErrors: Prisma.InputJsonValue;
  validationWarnings: Prisma.InputJsonValue;
};

@Injectable()
export class HistoricalImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: HistoricalFileParser,
    private readonly normalizer: HistoricalNormalizer,
    private readonly branches: BranchesService,
    private readonly audit: AuditService,
  ) {}

  async upload(
    dto: UploadHistoricalImportDto,
    file: UploadedHistoricalFile | undefined,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!file) throw new BadRequestException('A CSV or XLSX file is required.');
    if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
      throw new BadRequestException('Files must be between 1 byte and 10 MB.');
    }
    await this.branches.assertAccess(dto.branchId, user);
    const parsed = await this.parser.parse(
      file,
      dto.worksheetName,
      dto.headerRow,
    );
    const mapping = this.normalizer.mapping(parsed.headers, dto.mapping);
    if (!mapping.folderNumber) {
      throw new BadRequestException(
        'Folder number must be mapped before validation.',
      );
    }
    const prepared = await this.prepareRows(
      dto.branchId,
      parsed,
      mapping,
      dto.dateOrder,
    );
    const summary = this.summary(prepared);
    const sourceHash = createHash('sha256').update(file.buffer).digest('hex');
    const fileType = file.originalname.toLowerCase().endsWith('.csv')
      ? HistoricalImportFileType.CSV
      : HistoricalImportFileType.XLSX;

    const batch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.historicalImportBatch.create({
        data: {
          branchId: dto.branchId,
          sourceFileName: file.originalname,
          sourceMimeType: file.mimetype || 'application/octet-stream',
          sourceFileSize: file.size,
          sourceHash,
          sourceData: Uint8Array.from(file.buffer),
          fileType,
          worksheetName: parsed.worksheetName,
          headerRow: dto.headerRow,
          mapping,
          dateOrder: dto.dateOrder,
          status: HistoricalImportStatus.VALIDATED,
          dryRun: dto.dryRun,
          ...summary,
          sourceTotals: this.financialTotals(prepared),
          createdById: user.id,
        },
      });
      if (prepared.length > 0) {
        await tx.historicalImportRow.createMany({
          data: prepared.map((row) => ({ ...row, batchId: created.id })),
        });
      }
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'HistoricalImportBatch',
          entityId: created.id,
          action: 'HISTORICAL_IMPORT_VALIDATED',
          newValues: {
            branchId: dto.branchId,
            sourceHash,
            dryRun: dto.dryRun,
            ...summary,
          },
          requestMetadata,
        },
        tx,
      );
      return created;
    });
    return this.detail(batch.id, user);
  }

  async configure(
    id: string,
    dto: ConfigureHistoricalImportDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const batch = await this.requireBatch(id, user);
    if (
      batch.status !== HistoricalImportStatus.UPLOADED &&
      batch.status !== HistoricalImportStatus.VALIDATED
    ) {
      throw new ConflictException(
        'Only an unapproved import can be reconfigured.',
      );
    }
    const parsed = await this.parser.parse(
      {
        originalname: batch.sourceFileName,
        mimetype: batch.sourceMimeType,
        size: batch.sourceFileSize,
        buffer: Buffer.from(batch.sourceData),
      },
      dto.worksheetName ?? batch.worksheetName ?? undefined,
      dto.headerRow ?? batch.headerRow,
    );
    const suppliedMapping = dto.mapping ?? JSON.stringify(batch.mapping);
    const mapping = this.normalizer.mapping(parsed.headers, suppliedMapping);
    if (!mapping.folderNumber) {
      throw new BadRequestException(
        'Folder number must be mapped before validation.',
      );
    }
    const dateOrder =
      dto.dateOrder ??
      (batch.dateOrder as 'DMY' | 'MDY' | 'YMD' | null) ??
      undefined;
    const prepared = await this.prepareRows(
      batch.branchId,
      parsed,
      mapping,
      dateOrder,
    );
    const summary = this.summary(prepared);
    await this.prisma.$transaction(async (tx) => {
      await tx.historicalImportRow.deleteMany({ where: { batchId: id } });
      if (prepared.length > 0) {
        await tx.historicalImportRow.createMany({
          data: prepared.map((row) => ({ ...row, batchId: id })),
        });
      }
      await tx.historicalImportBatch.update({
        where: { id },
        data: {
          worksheetName: parsed.worksheetName,
          headerRow: dto.headerRow ?? batch.headerRow,
          mapping,
          dateOrder,
          status: HistoricalImportStatus.VALIDATED,
          ...summary,
          sourceTotals: this.financialTotals(prepared),
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'HistoricalImportBatch',
          entityId: id,
          action: 'HISTORICAL_IMPORT_REVALIDATED',
          newValues: summary,
          requestMetadata,
        },
        tx,
      );
    });
    return this.detail(id, user);
  }

  async list(query: HistoricalImportQueryDto, user: AuthenticatedUser) {
    if (query.branchId) await this.branches.assertAccess(query.branchId, user);
    const allowedBranchIds = user.permissions.includes('branch.view_all')
      ? undefined
      : (
          await this.prisma.userBranch.findMany({
            where: { userId: user.id },
            select: { branchId: true },
          })
        ).map(({ branchId }) => branchId);
    const where: Prisma.HistoricalImportBatchWhereInput = {
      ...(query.branchId && { branchId: query.branchId }),
      ...(allowedBranchIds && { branchId: { in: allowedBranchIds } }),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.historicalImportBatch.findMany({
        where,
        select: {
          id: true,
          branchId: true,
          sourceFileName: true,
          fileType: true,
          worksheetName: true,
          status: true,
          dryRun: true,
          totalRows: true,
          validRows: true,
          invalidRows: true,
          duplicateRows: true,
          conflictRows: true,
          reviewRows: true,
          importedRows: true,
          failedRows: true,
          createdAt: true,
          completedAt: true,
          branch: { select: { code: true, name: true } },
          createdBy: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.historicalImportBatch.count({ where }),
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

  async detail(id: string, user: AuthenticatedUser) {
    const batch = await this.requireBatch(id, user);
    const rows = await this.prisma.historicalImportRow.findMany({
      where: { batchId: id },
      orderBy: { rowNumber: 'asc' },
      take: 500,
      select: {
        id: true,
        rowNumber: true,
        status: true,
        originalValues: true,
        normalizedValues: true,
        validationErrors: true,
        validationWarnings: true,
        reviewNote: true,
        reviewedAt: true,
        reviewedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        importedAt: true,
      },
    });
    return {
      ...batch,
      sourceData: undefined,
      rows,
      rowsTruncated: batch.totalRows > rows.length,
    };
  }

  async columns(
    id: string,
    query: HistoricalColumnsQueryDto,
    user: AuthenticatedUser,
  ) {
    const batch = await this.requireBatch(id, user);
    const parsed = await this.parser.parse(
      {
        originalname: batch.sourceFileName,
        mimetype: batch.sourceMimeType,
        size: batch.sourceFileSize,
        buffer: Buffer.from(batch.sourceData),
      },
      query.worksheetName ?? batch.worksheetName ?? undefined,
      query.headerRow ?? batch.headerRow,
    );
    return {
      worksheetNames: parsed.worksheetNames,
      worksheetName: parsed.worksheetName,
      headerRow: query.headerRow ?? batch.headerRow,
      headers: parsed.headers,
      mapping: batch.mapping,
    };
  }

  async requestApproval(
    id: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const batch = await this.requireBatch(id, user);
    if (batch.dryRun) {
      throw new ConflictException(
        'A dry-run batch cannot be approved. Upload an execution batch after review.',
      );
    }
    if (batch.status !== HistoricalImportStatus.VALIDATED) {
      throw new ConflictException(
        'Only a validated import can request approval.',
      );
    }
    return this.changeStatus(
      id,
      HistoricalImportStatus.PENDING_APPROVAL,
      user,
      'HISTORICAL_IMPORT_APPROVAL_REQUESTED',
      requestMetadata,
    );
  }

  async resolveRow(
    batchId: string,
    rowId: string,
    dto: ResolveHistoricalImportRowDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const batch = await this.requireBatch(batchId, user);
    if (batch.status !== HistoricalImportStatus.VALIDATED) {
      throw new ConflictException(
        'Review decisions can only change a validated import before approval.',
      );
    }
    const row = await this.prisma.historicalImportRow.findFirst({
      where: {
        id: rowId,
        batchId,
        status: HistoricalImportRowStatus.REQUIRES_REVIEW,
      },
    });
    if (!row) {
      throw new ConflictException('The row is not awaiting manual review.');
    }
    const [customer, salesAgent, adminAgent] = await Promise.all([
      dto.customerId
        ? this.prisma.customer.findUnique({
            where: { id: dto.customerId },
            select: { id: true },
          })
        : null,
      dto.salesAgentId
        ? this.prisma.user.findUnique({
            where: { id: dto.salesAgentId },
            select: { id: true },
          })
        : null,
      dto.adminAgentId
        ? this.prisma.user.findUnique({
            where: { id: dto.adminAgentId },
            select: { id: true },
          })
        : null,
    ]);
    if (dto.customerId && !customer) {
      throw new BadRequestException('The selected customer does not exist.');
    }
    if (dto.salesAgentId && !salesAgent) {
      throw new BadRequestException('The selected Sales agent does not exist.');
    }
    if (dto.adminAgentId && !adminAgent) {
      throw new BadRequestException('The selected Admin agent does not exist.');
    }
    const normalized = this.object(row.normalizedValues);
    if (dto.customerId) normalized.customerId = dto.customerId;
    if (dto.salesAgentId) normalized.salesAgentId = dto.salesAgentId;
    if (dto.adminAgentId) normalized.adminAgentId = dto.adminAgentId;

    await this.prisma.$transaction(async (tx) => {
      const reviewed = await tx.historicalImportRow.updateMany({
        where: {
          id: rowId,
          batchId,
          status: HistoricalImportRowStatus.REQUIRES_REVIEW,
        },
        data: {
          status: HistoricalImportRowStatus.VALID_NEW,
          normalizedValues: normalized as Prisma.InputJsonValue,
          reviewNote: dto.note.trim(),
          reviewedById: user.id,
          reviewedAt: new Date(),
        },
      });
      if (reviewed.count !== 1) {
        throw new ConflictException('The row review state changed.');
      }
      await tx.historicalImportBatch.update({
        where: { id: batchId },
        data: {
          validRows: { increment: 1 },
          reviewRows: { decrement: 1 },
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'HistoricalImportRow',
          entityId: rowId,
          action: 'HISTORICAL_IMPORT_ROW_REVIEWED',
          newValues: {
            batchId,
            note: dto.note.trim(),
            customerId: dto.customerId ?? null,
            salesAgentId: dto.salesAgentId ?? null,
            adminAgentId: dto.adminAgentId ?? null,
          },
          requestMetadata,
        },
        tx,
      );
    });
    return this.detail(batchId, user);
  }

  async approve(
    id: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const batch = await this.requireBatch(id, user);
    if (batch.status !== HistoricalImportStatus.PENDING_APPROVAL) {
      throw new ConflictException('The import is not pending approval.');
    }
    if (batch.createdById === user.id) {
      throw new ForbiddenException(
        'The importer cannot approve their own batch.',
      );
    }
    const approved = await this.prisma.$transaction(async (tx) => {
      const result = await tx.historicalImportBatch.updateMany({
        where: { id, status: HistoricalImportStatus.PENDING_APPROVAL },
        data: {
          status: HistoricalImportStatus.APPROVED,
          approvedById: user.id,
          approvedAt: new Date(),
        },
      });
      if (result.count !== 1) {
        throw new ConflictException('The import approval state changed.');
      }
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'HistoricalImportBatch',
          entityId: id,
          action: 'HISTORICAL_IMPORT_APPROVED',
          requestMetadata,
        },
        tx,
      );
      return tx.historicalImportBatch.findUniqueOrThrow({ where: { id } });
    });
    return { ...approved, sourceData: undefined };
  }

  async execute(
    id: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const batch = await this.requireBatch(id, user);
    if (batch.dryRun || batch.status !== HistoricalImportStatus.APPROVED) {
      throw new ConflictException('Only an approved execution batch can run.');
    }
    const claimed = await this.prisma.historicalImportBatch.updateMany({
      where: { id, status: HistoricalImportStatus.APPROVED },
      data: {
        status: HistoricalImportStatus.IMPORTING,
        executedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException(
        'The import is already running or completed.',
      );
    }

    const rows = await this.prisma.historicalImportRow.findMany({
      where: { batchId: id, status: HistoricalImportRowStatus.VALID_NEW },
      orderBy: { rowNumber: 'asc' },
    });
    let importedRows = 0;
    let failedRows = 0;
    for (const row of rows) {
      try {
        await this.importRow(
          batch.branchId,
          row.id,
          row.normalizedValues,
          row.originalValues,
        );
        importedRows += 1;
      } catch (error) {
        failedRows += 1;
        const conflict = isUniqueConstraintError(error);
        await this.prisma.historicalImportRow.update({
          where: { id: row.id },
          data: {
            status: conflict
              ? HistoricalImportRowStatus.CONFLICTING_EXISTING
              : HistoricalImportRowStatus.FAILED,
            validationErrors: [
              conflict
                ? 'Folder or source record changed after preview.'
                : 'Row import failed. Review server logs using the batch and row ID.',
            ],
          },
        });
      }
    }
    const completedAt = new Date();
    const status = failedRows
      ? HistoricalImportStatus.PARTIAL_FAILURE
      : HistoricalImportStatus.COMPLETED;
    const importedTotals = await this.importedTotals(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.historicalImportBatch.update({
        where: { id },
        data: {
          status,
          importedRows,
          failedRows,
          completedAt,
          importTotals: importedTotals,
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'HistoricalImportBatch',
          entityId: id,
          action: 'HISTORICAL_IMPORT_EXECUTED',
          newValues: { status, importedRows, failedRows },
          requestMetadata,
        },
        tx,
      );
    });
    return this.detail(id, user);
  }

  async source(id: string, user: AuthenticatedUser) {
    const batch = await this.requireBatch(id, user);
    return {
      fileName: batch.sourceFileName,
      fileType: batch.sourceMimeType,
      fileSize: batch.sourceFileSize,
      content: batch.sourceData,
    };
  }

  async validationCsv(id: string, user: AuthenticatedUser) {
    await this.requireBatch(id, user);
    const rows = await this.prisma.historicalImportRow.findMany({
      where: { batchId: id },
      orderBy: { rowNumber: 'asc' },
      select: {
        rowNumber: true,
        status: true,
        validationErrors: true,
        validationWarnings: true,
        normalizedValues: true,
      },
    });
    const csv = [
      ['row', 'status', 'folder_number', 'errors', 'warnings'],
      ...rows.map((row) => {
        const normalized = this.object(row.normalizedValues);
        return [
          row.rowNumber,
          row.status,
          normalized.folderNumber ?? '',
          this.array(row.validationErrors).join(' | '),
          this.array(row.validationWarnings).join(' | '),
        ];
      }),
    ]
      .map((row) => row.map((cell) => this.csvCell(cell)).join(','))
      .join('\r\n');
    return Buffer.from(csv, 'utf8');
  }

  private async prepareRows(
    branchId: string,
    parsed: ParsedHistoricalFile,
    mapping: HistoricalMapping,
    dateOrder?: 'DMY' | 'MDY' | 'YMD',
  ): Promise<PreparedRow[]> {
    const normalized = parsed.rows.map((row) => ({
      ...row,
      ...this.normalizer.normalize(row.values, mapping, dateOrder),
    }));
    const canonical = normalized
      .map(({ normalized: value }) => value.folderNumberCanonical)
      .filter((value): value is string => Boolean(value));
    const fingerprints = normalized.map(({ fingerprint }) => fingerprint);
    const emails = normalized
      .map(({ normalized: value }) => value.customerEmail?.toLowerCase())
      .filter((value): value is string => Boolean(value));
    const [bookings, historical, users, customers] = await Promise.all([
      this.prisma.booking.findMany({
        where: { folderNumberCanonical: { in: canonical } },
        select: { id: true, folderNumber: true, folderNumberCanonical: true },
      }),
      this.prisma.historicalBookingRecord.findMany({
        where: {
          branchId,
          OR: [
            { folderNumberCanonical: { in: canonical } },
            { sourceFingerprint: { in: fingerprints } },
          ],
        },
        select: { folderNumberCanonical: true, sourceFingerprint: true },
      }),
      this.prisma.user.findMany({
        select: { id: true, firstName: true, lastName: true },
      }),
      emails.length
        ? this.prisma.customer.findMany({
            where: {
              OR: [
                { email: { in: emails, mode: 'insensitive' } },
                { secondaryEmail: { in: emails, mode: 'insensitive' } },
              ],
            },
            select: { id: true, email: true, secondaryEmail: true },
          })
        : Promise.resolve([]),
    ]);
    const bookingCanonical = new Set(
      bookings.map(
        ({ folderNumberCanonical, folderNumber }) =>
          folderNumberCanonical ?? folderNumber.toUpperCase(),
      ),
    );
    const historicalCanonical = new Set(
      historical.map(({ folderNumberCanonical }) => folderNumberCanonical),
    );
    const historicalFingerprints = new Set(
      historical.map(({ sourceFingerprint }) => sourceFingerprint),
    );
    const userMap = this.uniqueMap(
      users.map((item) => ({
        key: `${item.firstName} ${item.lastName}`.trim().toLowerCase(),
        value: item.id,
      })),
    );
    const customerMap = this.uniqueMap(
      customers.flatMap((item) =>
        [item.email, item.secondaryEmail]
          .filter((value): value is string => Boolean(value))
          .map((key) => ({ key: key.toLowerCase(), value: item.id })),
      ),
    );
    const seenFingerprint = new Set<string>();
    const seenCanonical = new Set<string>();

    return normalized.map((row) => {
      const value = row.normalized as NormalizedHistoricalRow & {
        customerId?: string;
        salesAgentId?: string;
        adminAgentId?: string;
      };
      const warnings = [...row.warnings];
      if (value.customerEmail) {
        value.customerId = customerMap.get(value.customerEmail.toLowerCase());
        if (!value.customerId) {
          warnings.push(
            'Customer email did not match one unique existing customer.',
          );
        }
      } else if (value.customerName) {
        warnings.push(
          'Customer name was preserved but not used as a unique match.',
        );
      }
      if (value.salesAgentName) {
        value.salesAgentId = userMap.get(value.salesAgentName.toLowerCase());
        if (!value.salesAgentId)
          warnings.push('Sales agent requires manual mapping.');
      }
      if (value.adminAgentName) {
        value.adminAgentId = userMap.get(value.adminAgentName.toLowerCase());
        if (!value.adminAgentId)
          warnings.push('Admin agent requires manual mapping.');
      }

      let status: HistoricalImportRowStatus;
      if (!value.folderNumberCanonical)
        status = HistoricalImportRowStatus.MISSING_REQUIRED;
      else if (row.errors.length > 0)
        status = HistoricalImportRowStatus.INVALID;
      else if (
        seenFingerprint.has(row.fingerprint) ||
        seenCanonical.has(value.folderNumberCanonical)
      ) {
        status = HistoricalImportRowStatus.DUPLICATE_IN_FILE;
      } else if (historicalFingerprints.has(row.fingerprint)) {
        status = HistoricalImportRowStatus.EXISTING_MATCH;
      } else if (
        bookingCanonical.has(value.folderNumberCanonical) ||
        historicalCanonical.has(value.folderNumberCanonical)
      ) {
        status = HistoricalImportRowStatus.CONFLICTING_EXISTING;
      } else if (warnings.length > 0) {
        status = HistoricalImportRowStatus.REQUIRES_REVIEW;
      } else status = HistoricalImportRowStatus.VALID_NEW;
      seenFingerprint.add(row.fingerprint);
      if (value.folderNumberCanonical)
        seenCanonical.add(value.folderNumberCanonical);
      return {
        rowNumber: row.rowNumber,
        sourceFingerprint: row.fingerprint,
        status,
        originalValues: row.values as Prisma.InputJsonValue,
        normalizedValues: value as unknown as Prisma.InputJsonValue,
        validationErrors: row.errors,
        validationWarnings: warnings,
      };
    });
  }

  private async importRow(
    branchId: string,
    rowId: string,
    normalizedJson: Prisma.JsonValue | null,
    originalValues: Prisma.JsonValue,
  ) {
    const value = this.object(normalizedJson);
    const sourceValues = originalValues === null ? {} : originalValues;
    const required = (key: string) => {
      const result = value[key];
      if (typeof result !== 'string' || !result) {
        throw new BadRequestException(`Missing normalized ${key}.`);
      }
      return result;
    };
    await this.prisma.$transaction(
      async (tx) => {
        const current = await tx.historicalImportRow.findUnique({
          where: { id: rowId },
          select: { status: true, sourceFingerprint: true },
        });
        if (current?.status !== HistoricalImportRowStatus.VALID_NEW) {
          throw new ConflictException('The row is no longer importable.');
        }
        const folderNumberCanonical = required('folderNumberCanonical');
        const liveCollision = await tx.booking.findFirst({
          where: {
            OR: [
              { folderNumber: required('folderNumber') },
              { folderNumberCanonical },
            ],
          },
          select: { id: true },
        });
        if (liveCollision)
          throw new ConflictException('Folder already exists.');

        const booking = await tx.historicalBookingRecord.create({
          data: {
            branchId,
            customerId: this.optionalString(value.customerId),
            sourceFingerprint: current.sourceFingerprint,
            folderNumber: required('folderNumber'),
            folderNumberCanonical,
            customerName: this.optionalString(value.customerName),
            customerEmail: this.optionalString(value.customerEmail),
            customerPhone: this.optionalString(value.customerPhone),
            customerReference: this.optionalString(value.customerReference),
            leadPassengerName: this.optionalString(value.leadPassengerName),
            additionalPassengers: this.jsonArray(value.additionalPassengers),
            salesAgentName: this.optionalString(value.salesAgentName),
            adminAgentName: this.optionalString(value.adminAgentName),
            salesAgentId: this.optionalString(value.salesAgentId),
            adminAgentId: this.optionalString(value.adminAgentId),
            monthOfSale: this.optionalString(value.monthOfSale),
            bookingDate: this.optionalDate(value.bookingDate),
            monthCompleted: this.optionalString(value.monthCompleted),
            travelDate: this.optionalDate(value.travelDate),
            returnDate: this.optionalDate(value.returnDate),
            destination: this.optionalString(value.destination),
            marketingDestination: this.optionalString(
              value.marketingDestination,
            ),
            repeatReferral: this.optionalString(value.repeatReferral),
            reservationDetails: this.optionalString(value.reservationDetails),
            productsBooked: this.jsonArray(value.productsBooked),
            supplierNames: this.jsonArray(value.supplierNames),
            bookingReference: this.optionalString(value.bookingReference),
            pnr: this.optionalString(value.pnr),
            paymentMethod: this.optionalString(value.paymentMethod),
            originalSourceValues: sourceValues,
            importRowId: rowId,
          },
        });
        if (this.hasFinancialValues(value)) {
          await tx.historicalFinancialSummary.create({
            data: {
              historicalBookingId: booking.id,
              branchId,
              currency: this.optionalString(value.currency),
              chargingAmount: this.optionalDecimal(value.chargingAmount),
              recordedRevenue: this.optionalDecimal(value.recordedRevenue),
              supplierCost: this.optionalDecimal(value.supplierCost),
              adminFee: this.optionalDecimal(value.adminFee),
              cardProcessingSurcharge: this.optionalDecimal(
                value.cardProcessingSurcharge,
              ),
              passengerCreditNote: this.optionalDecimal(
                value.passengerCreditNote,
              ),
              importedProfit: this.optionalDecimal(value.importedProfit),
              calculatedProfit: this.optionalDecimal(value.calculatedProfit),
              profitDifference: this.optionalDecimal(value.profitDifference),
              requiresReview: value.requiresFinancialReview === true,
              originalSourceValues: sourceValues,
            },
          });
        }
        await tx.historicalImportRow.update({
          where: { id: rowId },
          data: {
            status: HistoricalImportRowStatus.IMPORTED,
            importedAt: new Date(),
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async requireBatch(id: string, user: AuthenticatedUser) {
    const batch = await this.prisma.historicalImportBatch.findUnique({
      where: { id },
      include: {
        branch: { select: { id: true, code: true, name: true } },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        approvedBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!batch)
      throw new NotFoundException('Historical import batch not found.');
    await this.branches.assertAccess(batch.branchId, user);
    return batch;
  }

  private async changeStatus(
    id: string,
    status: HistoricalImportStatus,
    user: AuthenticatedUser,
    action: string,
    requestMetadata?: RequestMetadata,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const batch = await tx.historicalImportBatch.update({
        where: { id },
        data: { status },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'HistoricalImportBatch',
          entityId: id,
          action,
          requestMetadata,
        },
        tx,
      );
      return batch;
    });
    return { ...updated, sourceData: undefined };
  }

  private summary(rows: PreparedRow[]) {
    const count = (status: HistoricalImportRowStatus) =>
      rows.filter((row) => row.status === status).length;
    return {
      totalRows: rows.length,
      validRows: count(HistoricalImportRowStatus.VALID_NEW),
      invalidRows:
        count(HistoricalImportRowStatus.INVALID) +
        count(HistoricalImportRowStatus.MISSING_REQUIRED),
      duplicateRows: count(HistoricalImportRowStatus.DUPLICATE_IN_FILE),
      conflictRows:
        count(HistoricalImportRowStatus.CONFLICTING_EXISTING) +
        count(HistoricalImportRowStatus.EXISTING_MATCH),
      reviewRows: count(HistoricalImportRowStatus.REQUIRES_REVIEW),
    };
  }

  private financialTotals(rows: PreparedRow[]): Prisma.InputJsonValue {
    const keys = [
      'chargingAmount',
      'recordedRevenue',
      'supplierCost',
      'adminFee',
      'cardProcessingSurcharge',
      'passengerCreditNote',
      'importedProfit',
      'calculatedProfit',
    ];
    return Object.fromEntries(
      keys.map((key) => [
        key,
        rows
          .map((row) => this.object(row.normalizedValues)[key])
          .filter((value): value is string => typeof value === 'string')
          .reduce((total, value) => total.plus(value), new Prisma.Decimal(0))
          .toFixed(2),
      ]),
    );
  }

  private async importedTotals(
    batchId: string,
  ): Promise<Prisma.InputJsonValue> {
    const rows = await this.prisma.historicalImportRow.findMany({
      where: { batchId, status: HistoricalImportRowStatus.IMPORTED },
      select: { normalizedValues: true },
    });
    return this.financialTotals(
      rows.map((row, index) => ({
        rowNumber: index + 1,
        sourceFingerprint: '',
        status: HistoricalImportRowStatus.IMPORTED,
        originalValues: {},
        normalizedValues: row.normalizedValues ?? {},
        validationErrors: [],
        validationWarnings: [],
      })),
    );
  }

  private uniqueMap(items: Array<{ key: string; value: string }>) {
    const counts = new Map<string, number>();
    for (const item of items)
      counts.set(item.key, (counts.get(item.key) ?? 0) + 1);
    return new Map(
      items
        .filter((item) => counts.get(item.key) === 1)
        .map((item) => [item.key, item.value]),
    );
  }

  private object(value: unknown): Record<string, unknown> {
    return value && !Array.isArray(value) && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  }

  private array(value: unknown) {
    return Array.isArray(value) ? value.map(String) : [];
  }

  private optionalString(value: unknown) {
    return typeof value === 'string' && value ? value : undefined;
  }

  private optionalDate(value: unknown) {
    const text = this.optionalString(value);
    return text ? new Date(`${text}T00:00:00.000Z`) : undefined;
  }

  private optionalDecimal(value: unknown) {
    const text = this.optionalString(value);
    return text ? new Prisma.Decimal(text) : undefined;
  }

  private jsonArray(value: unknown): Prisma.InputJsonValue | undefined {
    return Array.isArray(value)
      ? value.map((item) => this.scalarString(item))
      : undefined;
  }

  private hasFinancialValues(value: Record<string, unknown>) {
    return [
      'chargingAmount',
      'recordedRevenue',
      'supplierCost',
      'adminFee',
      'cardProcessingSurcharge',
      'passengerCreditNote',
      'importedProfit',
    ].some((key) => value[key] !== undefined);
  }

  private csvCell(value: unknown) {
    let text = this.scalarString(value);
    if (/^[=+@-]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  private scalarString(value: unknown) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return '';
  }
}

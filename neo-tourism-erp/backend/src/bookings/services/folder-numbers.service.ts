import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import type { FolderNumberScheme } from '../../../generated/prisma/client';
import { FolderNumberSource } from '../../../generated/prisma/enums';
import { AuditService } from '../../audit/audit.service';
import type { AuthenticatedUser } from '../../auth/auth.types';
import type { RequestMetadata } from '../../common/request-metadata';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  CreateFolderNumberSchemeDto,
  UpdateFolderNumberSchemeDto,
} from '../dto/folder-number.dto';

const FOLDER_EXISTS_MESSAGE =
  'Folder already exists. Please select another available folder number.';
const MAX_ALLOCATION_ATTEMPTS = 10000;

export interface FolderAllocationRequest {
  user: AuthenticatedUser;
  folderNumber?: string;
  schemeId?: string;
  source?: FolderNumberSource;
  notes?: string;
}

export interface FolderAllocationDescriptor {
  folderNumber: string;
  folderNumberCanonical: string;
  folderSchemeId: string | null;
  folderSequence: number | null;
  source: FolderNumberSource;
  notes?: string;
}

@Injectable()
export class FolderNumbersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  listSchemes() {
    return this.prisma.folderNumberScheme.findMany({
      include: {
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        _count: { select: { allocations: true } },
      },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createScheme(
    dto: CreateFolderNumberSchemeDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const maxNumber = dto.maxNumber ?? null;
    if (maxNumber !== null && maxNumber < dto.startNumber) {
      throw new BadRequestException(
        'Maximum folder number cannot be lower than the starting number.',
      );
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.isActive) {
          await tx.folderNumberScheme.updateMany({
            where: { isActive: true },
            data: { isActive: false },
          });
        }
        const scheme = await tx.folderNumberScheme.create({
          data: {
            name: dto.name.trim(),
            prefix: dto.prefix?.trim() || null,
            padding: dto.padding,
            startNumber: dto.startNumber,
            nextNumber: dto.startNumber,
            maxNumber,
            isActive: dto.isActive ?? false,
            notes: dto.notes?.trim() || null,
            createdById: user.id,
          },
        });
        await this.auditService.log(
          {
            actorUserId: user.id,
            entityType: 'FolderNumberScheme',
            entityId: scheme.id,
            action: 'FOLDER_NUMBER_SCHEME_CREATED',
            newValues: this.schemeSnapshot(scheme),
            requestMetadata,
          },
          tx,
        );
        return scheme;
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw this.schemeConflict(error);
    }
  }

  async updateScheme(
    id: string,
    dto: UpdateFolderNumberSchemeDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.folderNumberScheme.findUnique({
        where: { id },
      });
      if (!existing)
        throw new NotFoundException('Folder number scheme not found.');
      if (
        dto.maxNumber !== undefined &&
        dto.maxNumber !== null &&
        dto.maxNumber < existing.nextNumber
      ) {
        throw new BadRequestException(
          'Maximum folder number cannot be lower than the next number already allocated.',
        );
      }
      if (dto.isActive) {
        await tx.folderNumberScheme.updateMany({
          where: { isActive: true, id: { not: id } },
          data: { isActive: false },
        });
      }
      const scheme = await tx.folderNumberScheme.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.prefix !== undefined && {
            prefix: dto.prefix.trim() || null,
          }),
          ...(dto.padding !== undefined && { padding: dto.padding }),
          ...(dto.maxNumber !== undefined && { maxNumber: dto.maxNumber }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
          ...(dto.notes !== undefined && {
            notes: dto.notes.trim() || null,
          }),
        },
      });
      await this.auditService.log(
        {
          actorUserId: user.id,
          entityType: 'FolderNumberScheme',
          entityId: id,
          action: 'FOLDER_NUMBER_SCHEME_UPDATED',
          oldValues: this.schemeSnapshot(existing),
          newValues: this.schemeSnapshot(scheme),
          requestMetadata,
        },
        tx,
      );
      return scheme;
    });
  }

  async previewNext(schemeId?: string) {
    const scheme = await this.resolveScheme(schemeId, false);
    if (!scheme) {
      throw new ConflictException(
        'Automatic folder allocation is disabled until an active numbering scheme is configured.',
      );
    }
    let sequence = Math.max(scheme.nextNumber, scheme.startNumber);
    for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt += 1) {
      this.assertWithinRange(scheme, sequence);
      const display = this.formatNumber(scheme, sequence);
      const canonical = this.canonicalForScheme(scheme, sequence);
      if (!(await this.isAllocated(scheme.id, canonical, display))) {
        return {
          folderNumber: display,
          schemeId: scheme.id,
          sequence,
          legacy: false,
        };
      }
      sequence += 1;
    }
    throw new ConflictException(
      'No available folder number remains in the active numbering scheme.',
    );
  }

  /**
   * Reserves a folder number inside the caller's transaction. The allocation
   * registry row is written after the Booking row exists (see recordAllocation).
   */
  async allocate(
    tx: Prisma.TransactionClient,
    request: FolderAllocationRequest,
  ): Promise<FolderAllocationDescriptor> {
    const scheme = await this.resolveScheme(request.schemeId, true, tx);
    const source = request.source ?? FolderNumberSource.AUTO;
    if (!scheme) {
      if (!request.folderNumber || source === FolderNumberSource.AUTO) {
        throw new ConflictException(
          'Automatic folder allocation is disabled until an active numbering scheme is configured.',
        );
      }
      return this.allocateLegacy(tx, request);
    }
    if (request.folderNumber) {
      const parsed = this.parseSchemeNumber(scheme, request.folderNumber);
      this.assertWithinRange(scheme, parsed.sequence);
      if (
        await this.isAllocated(scheme.id, parsed.canonical, parsed.display, tx)
      ) {
        throw new ConflictException(FOLDER_EXISTS_MESSAGE);
      }
      await this.advanceCounter(tx, scheme, parsed.sequence);
      return {
        folderNumber: parsed.display,
        folderNumberCanonical: parsed.canonical,
        folderSchemeId: scheme.id,
        folderSequence: parsed.sequence,
        source:
          source === FolderNumberSource.AUTO
            ? FolderNumberSource.MANUAL
            : source,
        notes: request.notes,
      };
    }

    for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt += 1) {
      const updated = await tx.folderNumberScheme.update({
        where: { id: scheme.id },
        data: { nextNumber: { increment: 1 } },
        select: { nextNumber: true },
      });
      const sequence = updated.nextNumber - 1;
      this.assertWithinRange(scheme, sequence);
      if (sequence < scheme.startNumber) continue;
      const display = this.formatNumber(scheme, sequence);
      const canonical = this.canonicalForScheme(scheme, sequence);
      if (!(await this.isAllocated(scheme.id, canonical, display, tx))) {
        return {
          folderNumber: display,
          folderNumberCanonical: canonical,
          folderSchemeId: scheme.id,
          folderSequence: sequence,
          source,
          notes: request.notes,
        };
      }
    }
    throw new ConflictException(
      'No available folder number remains in the active numbering scheme.',
    );
  }

  async recordAllocation(
    tx: Prisma.TransactionClient,
    descriptor: FolderAllocationDescriptor,
    bookingId: string,
    user: AuthenticatedUser,
  ) {
    if (!descriptor.folderSchemeId) return null;
    return tx.folderNumberAllocation.create({
      data: {
        schemeId: descriptor.folderSchemeId,
        bookingId,
        number: descriptor.folderNumber,
        canonical: descriptor.folderNumberCanonical,
        source: descriptor.source,
        allocatedById: user.id,
        notes: descriptor.notes?.trim() || null,
      },
    });
  }

  private async allocateLegacy(
    tx: Prisma.TransactionClient,
    request: FolderAllocationRequest,
  ): Promise<FolderAllocationDescriptor> {
    if (request.folderNumber) {
      const display = request.folderNumber.trim();
      if (!display) {
        throw new BadRequestException('Folder number is required.');
      }
      const canonical = this.normalizeLegacy(display);
      const existing = await tx.booking.findFirst({
        where: {
          OR: [{ folderNumber: display }, { folderNumberCanonical: canonical }],
        },
        select: { id: true },
      });
      const historical = await tx.historicalBookingRecord.findFirst({
        where: {
          OR: [{ folderNumber: display }, { folderNumberCanonical: canonical }],
        },
        select: { id: true },
      });
      if (existing || historical) {
        throw new ConflictException(FOLDER_EXISTS_MESSAGE);
      }
      return {
        folderNumber: display,
        folderNumberCanonical: canonical,
        folderSchemeId: null,
        folderSequence: null,
        source: FolderNumberSource.MANUAL,
        notes: request.notes,
      };
    }
    throw new ConflictException(
      'A folder number is required when no active numbering scheme exists.',
    );
  }

  private async resolveScheme(
    schemeId: string | undefined,
    required: boolean,
    tx?: Prisma.TransactionClient,
  ): Promise<FolderNumberScheme | null> {
    const client = tx ?? this.prisma;
    if (schemeId) {
      const scheme = await client.folderNumberScheme.findUnique({
        where: { id: schemeId },
      });
      if (!scheme)
        throw new NotFoundException('Folder number scheme not found.');
      if (!scheme.isActive && required) {
        throw new ConflictException(
          'The selected folder number scheme is inactive.',
        );
      }
      return scheme;
    }
    return client.folderNumberScheme.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async isAllocated(
    schemeId: string,
    canonical: string,
    display: string,
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const [allocation, booking, historical] = await Promise.all([
      client.folderNumberAllocation.findUnique({
        where: { schemeId_canonical: { schemeId, canonical } },
        select: { id: true },
      }),
      client.booking.findFirst({
        where: {
          OR: [{ folderNumber: display }, { folderNumberCanonical: canonical }],
        },
        select: { id: true },
      }),
      client.historicalBookingRecord.findFirst({
        where: {
          OR: [{ folderNumber: display }, { folderNumberCanonical: canonical }],
        },
        select: { id: true },
      }),
    ]);
    return Boolean(allocation || booking || historical);
  }

  private async advanceCounter(
    tx: Prisma.TransactionClient,
    scheme: FolderNumberScheme,
    sequence: number,
  ) {
    const next = sequence + 1;
    if (next <= scheme.nextNumber) return;
    await tx.folderNumberScheme.updateMany({
      where: { id: scheme.id, nextNumber: { lt: next } },
      data: { nextNumber: next },
    });
  }

  private parseSchemeNumber(scheme: FolderNumberScheme, value: string) {
    const trimmed = value.trim();
    const prefix = scheme.prefix ?? '';
    if (prefix && !trimmed.startsWith(prefix)) {
      throw new BadRequestException(
        `Folder number must start with the configured prefix ${prefix}.`,
      );
    }
    const digits = trimmed.slice(prefix.length);
    if (!/^\d+$/.test(digits)) {
      throw new BadRequestException(
        'Folder number must contain digits only after the configured prefix.',
      );
    }
    const sequence = Number(digits);
    if (!Number.isSafeInteger(sequence)) {
      throw new BadRequestException('Folder number is too large.');
    }
    return {
      sequence,
      display: this.formatNumber(scheme, sequence),
      canonical: this.canonicalForScheme(scheme, sequence),
    };
  }

  private formatNumber(scheme: FolderNumberScheme, sequence: number) {
    return `${scheme.prefix ?? ''}${String(sequence).padStart(scheme.padding, '0')}`;
  }

  private canonicalForScheme(scheme: FolderNumberScheme, sequence: number) {
    return `${scheme.prefix ?? ''}${sequence}`.toUpperCase();
  }

  private normalizeLegacy(value: string) {
    const trimmed = value.trim().toUpperCase();
    const match = trimmed.match(/^(.*?)(\d+)$/);
    if (!match) return trimmed;
    const sequence = match[2].replace(/^0+(?=\d)/, '');
    return `${match[1]}${sequence}`;
  }

  private assertWithinRange(scheme: FolderNumberScheme, sequence: number) {
    if (sequence < scheme.startNumber) {
      throw new BadRequestException(
        'Folder number is below the configured starting number.',
      );
    }
    if (scheme.maxNumber !== null && sequence > scheme.maxNumber) {
      throw new ConflictException(
        'The configured folder number range is exhausted.',
      );
    }
  }

  private schemeConflict(error: unknown) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      return new ConflictException(
        'A folder number scheme with this name already exists.',
      );
    }
    return error;
  }

  private schemeSnapshot(scheme: FolderNumberScheme) {
    return {
      name: scheme.name,
      prefix: scheme.prefix,
      padding: scheme.padding,
      startNumber: scheme.startNumber,
      nextNumber: scheme.nextNumber,
      maxNumber: scheme.maxNumber,
      isActive: scheme.isActive,
      notes: scheme.notes,
    };
  }
}

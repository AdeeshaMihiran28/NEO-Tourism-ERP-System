import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  validateMarketingUpload,
  type MarketingUpload,
} from './media-validation';
import type { UploadMediaDto } from './media.dto';

const metadata = {
  id: true,
  fileName: true,
  mimeType: true,
  fileSize: true,
  width: true,
  height: true,
  description: true,
  category: true,
  tags: true,
  archivedAt: true,
  createdAt: true,
  uploadedBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async scope(userId: string) {
    const branches = await this.prisma.branch.findMany({
      where: { isActive: true },
      select: { id: true },
      take: 2,
    });
    if (!branches.length) return 'legacy';
    const memberships = await this.prisma.userBranch.findMany({
      where: { userId, branch: { isActive: true } },
      select: { branchId: true, isDefault: true },
    });
    if (!memberships.length)
      throw new ForbiddenException(
        'Active branch membership is required for marketing media.',
      );
    if (memberships.length === 1) return memberships[0].branchId;
    const defaults = memberships.filter((item) => item.isDefault);
    if (defaults.length !== 1)
      throw new ConflictException(
        'Select one default branch before using marketing media.',
      );
    return defaults[0].branchId;
  }

  async list(userId: string, includeArchived = false) {
    return this.prisma.marketingAsset.findMany({
      where: {
        scopeKey: await this.scope(userId),
        ...(!includeArchived && { archivedAt: null }),
      },
      select: metadata,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async upload(
    file: MarketingUpload | undefined,
    dto: UploadMediaDto,
    userId: string,
  ) {
    const details = validateMarketingUpload(file);
    const scopeKey = await this.scope(userId);
    const sha256 = createHash('sha256').update(file!.buffer).digest('hex');
    const where = { scopeKey_sha256: { scopeKey, sha256 } };
    const existing = await this.prisma.marketingAsset.findUnique({
      where,
      select: metadata,
    });
    if (existing) return { ...existing, reused: true };
    const tags =
      dto.tags
        ?.split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 12) ?? [];
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const asset = await tx.marketingAsset.create({
          data: {
            ...details,
            scopeKey,
            sha256,
            content: Uint8Array.from(file!.buffer),
            description: dto.description?.trim(),
            category: dto.category?.trim(),
            tags,
            uploadedById: userId,
          },
          select: metadata,
        });
        await this.audit.log(
          {
            actorUserId: userId,
            entityType: 'MarketingAsset',
            entityId: asset.id,
            action: 'MARKETING_ASSET_UPLOADED',
            newValues: {
              fileName: asset.fileName,
              mimeType: asset.mimeType,
              fileSize: asset.fileSize,
              scopeKey,
            },
          },
          tx,
        );
        return asset;
      });
      return { ...created, reused: false };
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
      const winner = await this.prisma.marketingAsset.findUnique({
        where,
        select: metadata,
      });
      if (!winner) throw error;
      return { ...winner, reused: true };
    }
  }

  async file(id: string, userId: string) {
    const asset = await this.prisma.marketingAsset.findFirst({
      where: { id, scopeKey: await this.scope(userId) },
      select: { content: true, mimeType: true },
    });
    if (!asset) throw new NotFoundException('Marketing asset not found.');
    return asset;
  }

  async archive(id: string, userId: string, archived: boolean) {
    const scopeKey = await this.scope(userId);
    const changed = await this.prisma.marketingAsset.updateMany({
      where: { id, scopeKey },
      data: { archivedAt: archived ? new Date() : null },
    });
    if (!changed.count)
      throw new NotFoundException('Marketing asset not found.');
    await this.audit.log({
      actorUserId: userId,
      entityType: 'MarketingAsset',
      entityId: id,
      action: archived
        ? 'MARKETING_ASSET_ARCHIVED'
        : 'MARKETING_ASSET_RESTORED',
    });
    return this.prisma.marketingAsset.findUniqueOrThrow({
      where: { id },
      select: metadata,
    });
  }
}

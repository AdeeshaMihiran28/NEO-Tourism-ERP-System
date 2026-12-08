import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { RequestMetadata } from '../common/request-metadata';
import { isUniqueConstraintError } from '../common/prisma-errors';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AssignEmployeeBranchDto,
  AssignUserBranchDto,
  CreateBranchDto,
  UpdateBranchDto,
} from './dto/branch.dto';

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(user: AuthenticatedUser) {
    return this.prisma.branch.findMany({
      where: user.permissions.includes('branch.view_all')
        ? undefined
        : { userAssignments: { some: { userId: user.id } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        countryCode: true,
        timeZone: true,
        operationalCurrency: true,
        reportingCurrency: true,
        contactInformation: true,
        isActive: true,
        _count: {
          select: { userAssignments: true, employeeAssignments: true },
        },
      },
    });
  }

  async create(
    dto: CreateBranchDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    this.validateTimeZone(dto.timeZone);
    try {
      const branch = await this.prisma.branch.create({
        data: {
          code: dto.code.trim().toUpperCase(),
          name: dto.name.trim(),
          countryCode: dto.countryCode.toUpperCase(),
          timeZone: dto.timeZone,
          operationalCurrency: dto.operationalCurrency.toUpperCase(),
          reportingCurrency: dto.reportingCurrency.toUpperCase(),
          contactInformation: dto.contactInformation as
            Prisma.InputJsonValue | undefined,
          isActive: dto.isActive ?? false,
          createdById: user.id,
        },
      });
      await this.audit.log({
        actorUserId: user.id,
        entityType: 'Branch',
        entityId: branch.id,
        action: 'BRANCH_CREATED',
        newValues: {
          code: branch.code,
          name: branch.name,
          isActive: branch.isActive,
        },
        requestMetadata,
      });
      return branch;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('A branch with this code already exists.');
      }
      throw error;
    }
  }

  async update(
    id: string,
    dto: UpdateBranchDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const existing = await this.requireBranch(id);
    if (dto.timeZone) this.validateTimeZone(dto.timeZone);
    const branch = await this.prisma.branch.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.countryCode !== undefined && {
          countryCode: dto.countryCode.toUpperCase(),
        }),
        ...(dto.timeZone !== undefined && { timeZone: dto.timeZone }),
        ...(dto.operationalCurrency !== undefined && {
          operationalCurrency: dto.operationalCurrency.toUpperCase(),
        }),
        ...(dto.reportingCurrency !== undefined && {
          reportingCurrency: dto.reportingCurrency.toUpperCase(),
        }),
        ...(dto.contactInformation !== undefined && {
          contactInformation: dto.contactInformation as Prisma.InputJsonValue,
        }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    });
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'Branch',
      entityId: id,
      action: 'BRANCH_UPDATED',
      oldValues: existing,
      newValues: branch,
      requestMetadata,
    });
    return branch;
  }

  async assignUser(
    branchId: string,
    dto: AssignUserBranchDto,
    actor: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    await Promise.all([
      this.requireBranch(branchId),
      this.requireUser(dto.userId),
    ]);
    const assignment = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.userBranch.updateMany({
          where: { userId: dto.userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.userBranch.upsert({
        where: { userId_branchId: { userId: dto.userId, branchId } },
        create: {
          userId: dto.userId,
          branchId,
          isDefault: dto.isDefault ?? false,
          grantedById: actor.id,
        },
        update: {
          isDefault: dto.isDefault ?? false,
          grantedById: actor.id,
          grantedAt: new Date(),
        },
      });
    });
    await this.audit.log({
      actorUserId: actor.id,
      entityType: 'UserBranch',
      entityId: assignment.id,
      action: 'USER_BRANCH_ASSIGNED',
      newValues: {
        branchId,
        userId: dto.userId,
        isDefault: assignment.isDefault,
      },
      requestMetadata,
    });
    return assignment;
  }

  async assignEmployee(
    branchId: string,
    dto: AssignEmployeeBranchDto,
    actor: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    await Promise.all([
      this.requireBranch(branchId),
      this.requireEmployee(dto.employeeId),
    ]);
    const assignment = await this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.employeeBranch.updateMany({
          where: { employeeId: dto.employeeId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.employeeBranch.upsert({
        where: {
          employeeId_branchId: { employeeId: dto.employeeId, branchId },
        },
        create: {
          employeeId: dto.employeeId,
          branchId,
          isPrimary: dto.isPrimary ?? false,
          assignedById: actor.id,
        },
        update: {
          isPrimary: dto.isPrimary ?? false,
          assignedById: actor.id,
          assignedAt: new Date(),
        },
      });
    });
    await this.audit.log({
      actorUserId: actor.id,
      entityType: 'EmployeeBranch',
      entityId: assignment.id,
      action: 'EMPLOYEE_BRANCH_ASSIGNED',
      newValues: {
        branchId,
        employeeId: dto.employeeId,
        isPrimary: assignment.isPrimary,
      },
      requestMetadata,
    });
    return assignment;
  }

  async switchBranch(
    branchId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    const membership = await this.prisma.userBranch.findUnique({
      where: { userId_branchId: { userId: user.id, branchId } },
      select: { id: true },
    });
    if (!membership) {
      throw new ForbiddenException(
        'Only an explicit branch member can switch to this branch.',
      );
    }
    const branch = await this.requireBranch(branchId);
    if (!branch.isActive) {
      throw new ConflictException('An inactive branch cannot be selected.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.userBranch.updateMany({
        where: { userId: user.id, isDefault: true },
        data: { isDefault: false },
      });
      await tx.userBranch.update({
        where: { id: membership.id },
        data: { isDefault: true },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'UserBranch',
          entityId: membership.id,
          action: 'ACTIVE_BRANCH_CHANGED',
          newValues: { branchId },
          requestMetadata,
        },
        tx,
      );
    });
    return {
      id: branch.id,
      code: branch.code,
      name: branch.name,
      timeZone: branch.timeZone,
      operationalCurrency: branch.operationalCurrency,
      reportingCurrency: branch.reportingCurrency,
    };
  }

  async assertAccess(branchId: string, user: AuthenticatedUser) {
    if (user.permissions.includes('branch.view_all')) {
      await this.requireBranch(branchId);
      return;
    }
    const membership = await this.prisma.userBranch.findUnique({
      where: { userId_branchId: { userId: user.id, branchId } },
      select: { id: true },
    });
    if (!membership) throw new ForbiddenException('Branch access denied.');
  }

  private async requireBranch(id: string) {
    const branch = await this.prisma.branch.findUnique({ where: { id } });
    if (!branch) throw new NotFoundException('Branch not found.');
    return branch;
  }

  private async requireUser(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found.');
  }

  private async requireEmployee(id: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found.');
  }

  private validateTimeZone(timeZone: string) {
    try {
      new Intl.DateTimeFormat('en', { timeZone }).format();
    } catch {
      throw new BadRequestException('The branch time zone is invalid.');
    }
  }
}

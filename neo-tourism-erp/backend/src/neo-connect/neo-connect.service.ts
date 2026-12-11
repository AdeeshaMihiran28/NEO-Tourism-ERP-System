import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { SendDirectMessageDto } from './neo-connect.dto';

const colleague = {
  id: true,
  firstName: true,
  lastName: true,
  department: { select: { name: true } },
  employee: { select: { jobTitle: true } },
} as const;

@Injectable()
export class NeoConnectService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireEmployee(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { employmentStatus: true, erpAccountDisabled: true },
    });
    if (
      !employee ||
      employee.erpAccountDisabled ||
      employee.employmentStatus === 'INACTIVE' ||
      employee.employmentStatus === 'TERMINATED'
    ) {
      throw new ForbiddenException('An active employee account is required.');
    }
  }

  private async scope(userId: string) {
    const branches = await this.prisma.userBranch.findMany({
      where: { userId, branch: { isActive: true } },
      select: { branchId: true },
    });
    return branches.map((branch) => branch.branchId);
  }

  private async requireSharedBranch(firstUserId: string, secondUserId: string) {
    const [ownBranches, theirBranches] = await Promise.all([
      this.scope(firstUserId),
      this.scope(secondUserId),
    ]);
    if (!ownBranches.some((id) => theirBranches.includes(id))) {
      throw new ForbiddenException('No shared workspace.');
    }
  }

  async directory(userId: string, search = '') {
    await this.requireEmployee(userId);
    const term = search.trim().slice(0, 80);
    const branchIds = await this.scope(userId);
    if (!branchIds.length) return [];
    return this.prisma.user.findMany({
      where: {
        id: { not: userId },
        isActive: true,
        employee: {
          is: {
            employmentStatus: { notIn: ['INACTIVE', 'TERMINATED'] },
            erpAccountDisabled: false,
          },
        },
        branchMemberships: { some: { branchId: { in: branchIds } } },
        ...(term && {
          OR: [
            { firstName: { contains: term, mode: 'insensitive' } },
            { lastName: { contains: term, mode: 'insensitive' } },
          ],
        }),
      },
      select: colleague,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 50,
    });
  }

  async start(userId: string, recipientId: string) {
    await this.requireEmployee(userId);
    if (userId === recipientId)
      throw new BadRequestException('Select another employee.');
    const recipient = await this.prisma.user.findUnique({
      where: { id: recipientId },
      select: { id: true, isActive: true },
    });
    if (!recipient?.isActive)
      throw new NotFoundException('Employee not available.');
    await this.requireEmployee(recipientId);
    await this.requireSharedBranch(userId, recipientId);
    const [firstUserId, secondUserId] = [userId, recipientId].sort();
    return this.prisma.neoDirectConversation.upsert({
      where: { firstUserId_secondUserId: { firstUserId, secondUserId } },
      update: {},
      create: { firstUserId, secondUserId },
      select: { id: true },
    });
  }

  async conversations(userId: string) {
    await this.requireEmployee(userId);
    const rows = await this.prisma.neoDirectConversation.findMany({
      where: { OR: [{ firstUserId: userId }, { secondUserId: userId }] },
      select: {
        id: true,
        firstUserId: true,
        secondUserId: true,
        firstReadAt: true,
        secondReadAt: true,
        updatedAt: true,
        firstUser: { select: colleague },
        secondUser: { select: colleague },
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { text: true, senderId: true, createdAt: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return Promise.all(
      rows.map(async (row) => {
        const isFirst = row.firstUserId === userId;
        const readAt = isFirst ? row.firstReadAt : row.secondReadAt;
        const unreadCount = await this.prisma.neoDirectMessage.count({
          where: {
            conversationId: row.id,
            senderId: { not: userId },
            ...(readAt && { createdAt: { gt: readAt } }),
          },
        });
        return {
          id: row.id,
          colleague: isFirst ? row.secondUser : row.firstUser,
          lastMessage: row.messages[0] ?? null,
          unreadCount,
          updatedAt: row.updatedAt,
        };
      }),
    );
  }

  private async requireMember(userId: string, conversationId: string) {
    await this.requireEmployee(userId);
    const row = await this.prisma.neoDirectConversation.findFirst({
      where: {
        id: conversationId,
        OR: [{ firstUserId: userId }, { secondUserId: userId }],
      },
      select: { id: true, firstUserId: true, secondUserId: true },
    });
    if (!row) throw new NotFoundException('Conversation not found.');
    return row;
  }

  async messages(userId: string, conversationId: string, before?: string) {
    await this.requireMember(userId, conversationId);
    if (before) {
      const cursor = await this.prisma.neoDirectMessage.findFirst({
        where: { id: before, conversationId, parentMessageId: null },
        select: { id: true },
      });
      if (!cursor) throw new NotFoundException('Message cursor not found.');
    }
    const rows = await this.prisma.neoDirectMessage.findMany({
      where: { conversationId, parentMessageId: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 51,
      ...(before && { cursor: { id: before }, skip: 1 }),
      select: {
        id: true,
        senderId: true,
        text: true,
        createdAt: true,
        clientMessageId: true,
        _count: { select: { replies: true } },
        reactions: { select: { userId: true, emoji: true } },
        savedBy: { where: { userId }, select: { userId: true } },
      },
    });
    const hasMore = rows.length > 50;
    const page = rows.slice(0, 50);
    const nextCursor = hasMore ? page[page.length - 1].id : null;
    return { data: page.reverse(), nextCursor };
  }

  async replies(
    userId: string,
    conversationId: string,
    messageId: string,
    before?: string,
  ) {
    await this.requireMember(userId, conversationId);
    const root = await this.prisma.neoDirectMessage.findFirst({
      where: { id: messageId, conversationId, parentMessageId: null },
      select: { id: true },
    });
    if (!root) throw new NotFoundException('Thread not found.');
    if (before) {
      const cursor = await this.prisma.neoDirectMessage.findFirst({
        where: { id: before, conversationId, parentMessageId: messageId },
        select: { id: true },
      });
      if (!cursor) throw new NotFoundException('Message cursor not found.');
    }
    const rows = await this.prisma.neoDirectMessage.findMany({
      where: { conversationId, parentMessageId: messageId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 51,
      ...(before && { cursor: { id: before }, skip: 1 }),
      select: {
        id: true,
        senderId: true,
        text: true,
        createdAt: true,
        clientMessageId: true,
        reactions: { select: { userId: true, emoji: true } },
        savedBy: { where: { userId }, select: { userId: true } },
      },
    });
    const page = rows.slice(0, 50);
    const nextCursor = rows.length > 50 ? page[page.length - 1].id : null;
    return { data: page.reverse(), nextCursor };
  }

  async search(userId: string, query = '') {
    await this.requireEmployee(userId);
    const term = query.trim();
    if (term.length < 2 || term.length > 80)
      throw new BadRequestException('Search must be 2 to 80 characters.');
    return this.prisma.neoDirectMessage.findMany({
      where: {
        conversation: {
          OR: [{ firstUserId: userId }, { secondUserId: userId }],
        },
        text: { contains: term, mode: 'insensitive' },
      },
      select: {
        id: true,
        conversationId: true,
        senderId: true,
        text: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  }

  async send(
    userId: string,
    conversationId: string,
    dto: SendDirectMessageDto,
  ) {
    const row = await this.requireMember(userId, conversationId);
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Message cannot be empty.');
    const recipientId =
      row.firstUserId === userId ? row.secondUserId : row.firstUserId;
    const recipient = await this.prisma.user.findUnique({
      where: { id: recipientId },
      select: { isActive: true },
    });
    if (!recipient?.isActive)
      throw new ForbiddenException('Recipient account is inactive.');
    await this.requireEmployee(recipientId);
    await this.requireSharedBranch(userId, recipientId);
    if (dto.replyToId) {
      const root = await this.prisma.neoDirectMessage.findFirst({
        where: { id: dto.replyToId, conversationId, parentMessageId: null },
        select: { id: true },
      });
      if (!root) throw new NotFoundException('Thread not found.');
    }
    const existing = await this.prisma.neoDirectMessage.findUnique({
      where: { clientMessageId: dto.clientMessageId },
    });
    if (existing) {
      if (
        existing.conversationId !== conversationId ||
        existing.senderId !== userId ||
        existing.text !== text ||
        existing.parentMessageId !== (dto.replyToId ?? null)
      )
        throw new ConflictException('Message ID already used.');
      return existing;
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const message = await tx.neoDirectMessage.create({
          data: {
            conversationId,
            senderId: userId,
            clientMessageId: dto.clientMessageId,
            parentMessageId: dto.replyToId,
            text,
          },
        });
        await tx.neoDirectConversation.update({
          where: { id: conversationId },
          data: { updatedAt: message.createdAt },
        });
        await tx.notification.create({
          data: {
            userId: recipientId,
            type: 'GENERAL',
            title: 'New Neo Connect message',
            message: 'You have a new private message.',
            entityType: 'NeoDirectConversation',
            entityId: conversationId,
          },
        });
        return message;
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        (error as { code?: unknown }).code === 'P2002'
      ) {
        const duplicate = await this.prisma.neoDirectMessage.findUnique({
          where: { clientMessageId: dto.clientMessageId },
        });
        if (
          duplicate?.conversationId === conversationId &&
          duplicate.senderId === userId &&
          duplicate.text === text &&
          duplicate.parentMessageId === (dto.replyToId ?? null)
        )
          return duplicate;
        throw new ConflictException('Message ID already used.');
      }
      throw error;
    }
  }

  async read(userId: string, conversationId: string) {
    const row = await this.requireMember(userId, conversationId);
    const now = new Date();
    const notifications = await this.prisma.$transaction(async (tx) => {
      await tx.neoDirectConversation.update({
        where: { id: conversationId },
        data:
          row.firstUserId === userId
            ? { firstReadAt: now }
            : { secondReadAt: now },
      });
      return tx.notification.updateMany({
        where: {
          userId,
          entityType: 'NeoDirectConversation',
          entityId: conversationId,
          isRead: false,
        },
        data: { isRead: true, readAt: now },
      });
    });
    return { ok: true, notificationsRead: notifications.count };
  }

  private async requireMessage(
    userId: string,
    conversationId: string,
    messageId: string,
  ) {
    const conversation = await this.requireMember(userId, conversationId);
    const message = await this.prisma.neoDirectMessage.findFirst({
      where: { id: messageId, conversationId },
      select: { id: true },
    });
    if (!message) throw new NotFoundException('Message not found.');
    return conversation;
  }

  async react(
    userId: string,
    conversationId: string,
    messageId: string,
    emoji: string,
  ) {
    const conversation = await this.requireMessage(
      userId,
      conversationId,
      messageId,
    );
    const recipientId =
      conversation.firstUserId === userId
        ? conversation.secondUserId
        : conversation.firstUserId;
    await this.requireSharedBranch(userId, recipientId);
    return this.prisma.neoDirectReaction.upsert({
      where: { messageId_userId_emoji: { messageId, userId, emoji } },
      update: {},
      create: { messageId, userId, emoji },
    });
  }

  async unreact(
    userId: string,
    conversationId: string,
    messageId: string,
    emoji: string,
  ) {
    await this.requireMessage(userId, conversationId, messageId);
    const result = await this.prisma.neoDirectReaction.deleteMany({
      where: { messageId, userId, emoji },
    });
    return { removed: result.count > 0 };
  }

  async saved(userId: string) {
    await this.requireEmployee(userId);
    return this.prisma.neoSavedDirectMessage.findMany({
      where: {
        userId,
        message: {
          conversation: {
            OR: [{ firstUserId: userId }, { secondUserId: userId }],
          },
        },
      },
      select: {
        messageId: true,
        createdAt: true,
        message: {
          select: {
            id: true,
            conversationId: true,
            senderId: true,
            text: true,
            createdAt: true,
            parentMessageId: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async save(userId: string, conversationId: string, messageId: string) {
    await this.requireMessage(userId, conversationId, messageId);
    return this.prisma.neoSavedDirectMessage.upsert({
      where: { messageId_userId: { messageId, userId } },
      update: {},
      create: { messageId, userId },
    });
  }

  async unsave(userId: string, conversationId: string, messageId: string) {
    await this.requireMessage(userId, conversationId, messageId);
    const result = await this.prisma.neoSavedDirectMessage.deleteMany({
      where: { messageId, userId },
    });
    return { removed: result.count > 0 };
  }
}

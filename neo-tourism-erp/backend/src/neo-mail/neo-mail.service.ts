import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  NeoMailFolder,
  NeoMailMessageState,
  Prisma,
} from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  MailContentDto,
  MailListDto,
  MockIncomingDto,
} from './neo-mail.dto';
import { NeoMailMockProvider } from './neo-mail.mock-provider';

const summary = {
  id: true,
  folder: true,
  state: true,
  threadId: true,
  fromAddress: true,
  toAddress: true,
  subject: true,
  isRead: true,
  createdAt: true,
  sentAt: true,
} as const;

@Injectable()
export class NeoMailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mock: NeoMailMockProvider,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  status() {
    const mock =
      process.env.NEO_MAIL_MODE?.toLowerCase() === 'mock' &&
      process.env.NODE_ENV !== 'production';
    return {
      mode: mock ? 'MOCK' : 'DISABLED',
      configured: mock,
      liveVerified: false,
      capabilities: {
        localMailbox: mock,
        mockSend: mock,
        mockIncoming: mock,
        liveSend: false,
        liveSync: false,
        sharedMailbox: false,
        attachments: false,
      },
    };
  }

  private enabled() {
    if (this.status().mode !== 'MOCK') {
      throw new ServiceUnavailableException(
        'Neo Mail is disabled. No live mailbox is connected.',
      );
    }
  }

  private async accountFor(userId: string) {
    this.enabled();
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
    return this.prisma.neoMailAccount.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        address: `mock-${userId}@neo-mail.invalid`,
      },
    });
  }

  async account(userId: string) {
    const account = await this.accountFor(userId);
    return {
      id: account.id,
      address: account.address,
      provider: account.provider,
      liveVerified: false,
    };
  }

  async list(userId: string, query: MailListDto) {
    const account = await this.accountFor(userId);
    const where = { accountId: account.id, folder: query.folder };
    const [data, total] = await Promise.all([
      this.prisma.neoMailMessage.findMany({
        where,
        select: summary,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.neoMailMessage.count({ where }),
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

  async one(userId: string, id: string) {
    const account = await this.accountFor(userId);
    const message = await this.prisma.neoMailMessage.findFirst({
      where: { id, accountId: account.id },
    });
    if (!message) throw new NotFoundException('Message not found.');
    return message;
  }

  async thread(userId: string, id: string) {
    const account = await this.accountFor(userId);
    const exists = await this.prisma.neoMailMessage.findFirst({
      where: { accountId: account.id, threadId: id },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Thread not found.');
    return this.prisma.neoMailMessage.findMany({
      where: { accountId: account.id, threadId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  }

  private async replyThread(accountId: string, inReplyToId?: string) {
    if (!inReplyToId) return randomUUID();
    const prior = await this.prisma.neoMailMessage.findFirst({
      where: { id: inReplyToId, accountId },
      select: { threadId: true },
    });
    if (!prior) throw new NotFoundException('Reply message not found.');
    return prior.threadId;
  }

  async draft(userId: string, dto: MailContentDto) {
    const account = await this.accountFor(userId);
    const previous = await this.prisma.neoMailMessage.findFirst({
      where: { accountId: account.id, clientMessageId: dto.clientMessageId },
    });
    const threadId = await this.replyThread(account.id, dto.inReplyToId);
    if (previous) {
      if (
        previous.state !== NeoMailMessageState.DRAFT ||
        previous.folder !== NeoMailFolder.DRAFT
      ) {
        throw new ConflictException('This message is no longer a draft.');
      }
      const updated = await this.prisma.neoMailMessage.updateMany({
        where: {
          id: previous.id,
          accountId: account.id,
          state: NeoMailMessageState.DRAFT,
          folder: NeoMailFolder.DRAFT,
        },
        data: {
          threadId,
          inReplyToId: dto.inReplyToId,
          toAddress: dto.toAddress.trim().toLowerCase(),
          subject: dto.subject.trim(),
          bodyText: dto.bodyText,
        },
      });
      if (!updated.count)
        throw new ConflictException('This message is no longer a draft.');
      return this.prisma.neoMailMessage.findUniqueOrThrow({
        where: { id: previous.id },
      });
    }
    try {
      return await this.prisma.neoMailMessage.create({
        data: {
          accountId: account.id,
          folder: NeoMailFolder.DRAFT,
          state: NeoMailMessageState.DRAFT,
          clientMessageId: dto.clientMessageId,
          threadId,
          inReplyToId: dto.inReplyToId,
          fromAddress: account.address,
          toAddress: dto.toAddress.trim().toLowerCase(),
          subject: dto.subject.trim(),
          bodyText: dto.bodyText,
          isRead: true,
        },
      });
    } catch (error) {
      if (!this.isUnique(error)) throw error;
      return this.prisma.neoMailMessage.findFirstOrThrow({
        where: { accountId: account.id, clientMessageId: dto.clientMessageId },
      });
    }
  }

  async send(userId: string, dto: MailContentDto) {
    const account = await this.accountFor(userId);
    const previous = await this.prisma.neoMailMessage.findFirst({
      where: { accountId: account.id, clientMessageId: dto.clientMessageId },
    });
    if (previous && previous.state !== NeoMailMessageState.DRAFT) {
      if (
        previous.toAddress !== dto.toAddress.trim().toLowerCase() ||
        previous.subject !== dto.subject.trim() ||
        previous.bodyText !== dto.bodyText ||
        previous.inReplyToId !== (dto.inReplyToId ?? null)
      ) {
        throw new ConflictException('Message ID was already used.');
      }
      return previous;
    }
    if (previous && previous.folder !== NeoMailFolder.DRAFT) {
      throw new ConflictException('This draft is no longer in Drafts.');
    }
    const threadId = await this.replyThread(account.id, dto.inReplyToId);
    let pending;
    if (previous) {
      const updated = await this.prisma.neoMailMessage.updateMany({
        where: {
          id: previous.id,
          accountId: account.id,
          state: NeoMailMessageState.DRAFT,
          folder: NeoMailFolder.DRAFT,
        },
        data: {
          folder: NeoMailFolder.SENT,
          state: NeoMailMessageState.MOCK_PENDING,
          threadId,
          inReplyToId: dto.inReplyToId,
          toAddress: dto.toAddress.trim().toLowerCase(),
          subject: dto.subject.trim(),
          bodyText: dto.bodyText,
        },
      });
      if (!updated.count) {
        return this.prisma.neoMailMessage.findUniqueOrThrow({
          where: { id: previous.id },
        });
      }
      pending = await this.prisma.neoMailMessage.findUniqueOrThrow({
        where: { id: previous.id },
      });
    } else
      try {
        pending = await this.prisma.neoMailMessage.create({
          data: {
            accountId: account.id,
            folder: NeoMailFolder.SENT,
            state: NeoMailMessageState.MOCK_PENDING,
            clientMessageId: dto.clientMessageId,
            threadId,
            inReplyToId: dto.inReplyToId,
            fromAddress: account.address,
            toAddress: dto.toAddress.trim().toLowerCase(),
            subject: dto.subject.trim(),
            bodyText: dto.bodyText,
            isRead: true,
          },
        });
      } catch (error) {
        if (!this.isUnique(error)) throw error;
        return this.prisma.neoMailMessage.findFirstOrThrow({
          where: {
            accountId: account.id,
            clientMessageId: dto.clientMessageId,
          },
        });
      }
    try {
      const accepted = this.mock.send();
      const message = await this.prisma.neoMailMessage.update({
        where: { id: pending.id },
        data: {
          state: NeoMailMessageState.MOCK_ACCEPTED,
          providerMessageId: accepted.providerMessageId,
          sentAt: accepted.acceptedAt,
        },
      });
      await this.audit.log({
        actorUserId: userId,
        entityType: 'NeoMailMessage',
        entityId: message.id,
        action: 'MOCK_SEND_ACCEPTED',
      });
      return message;
    } catch (error) {
      await this.prisma.neoMailMessage.updateMany({
        where: { id: pending.id, state: NeoMailMessageState.MOCK_PENDING },
        data: { state: NeoMailMessageState.MOCK_FAILED },
      });
      throw error;
    }
  }

  async mockIncoming(userId: string, dto: MockIncomingDto) {
    const account = await this.accountFor(userId);
    const previous = await this.prisma.neoMailMessage.findFirst({
      where: {
        accountId: account.id,
        providerMessageId: dto.providerMessageId,
      },
    });
    if (previous) return previous;
    const threadId = await this.replyThread(account.id, dto.inReplyToId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const message = await tx.neoMailMessage.create({
          data: {
            accountId: account.id,
            folder: NeoMailFolder.INBOX,
            state: NeoMailMessageState.RECEIVED,
            providerMessageId: dto.providerMessageId,
            threadId,
            inReplyToId: dto.inReplyToId,
            fromAddress: dto.fromAddress.trim().toLowerCase(),
            toAddress: account.address,
            subject: dto.subject.trim(),
            bodyText: dto.bodyText,
          },
        });
        await this.notifications.create(
          {
            userId,
            type: 'GENERAL',
            title: 'Mock email received',
            message: 'A new message is available in Neo Mail.',
            entityType: 'NeoMailMessage',
            entityId: message.id,
          },
          tx,
        );
        await this.audit.log(
          {
            actorUserId: userId,
            entityType: 'NeoMailMessage',
            entityId: message.id,
            action: 'MOCK_INCOMING_CREATED',
          },
          tx,
        );
        return message;
      });
    } catch (error) {
      if (!this.isUnique(error)) throw error;
      return this.prisma.neoMailMessage.findFirstOrThrow({
        where: {
          accountId: account.id,
          providerMessageId: dto.providerMessageId,
        },
      });
    }
  }

  async markRead(userId: string, id: string) {
    const account = await this.accountFor(userId);
    const result = await this.prisma.neoMailMessage.updateMany({
      where: { id, accountId: account.id },
      data: { isRead: true },
    });
    if (!result.count) throw new NotFoundException('Message not found.');
    return this.one(userId, id);
  }

  async move(userId: string, id: string, folder: NeoMailFolder) {
    const account = await this.accountFor(userId);
    const result = await this.prisma.neoMailMessage.updateMany({
      where: { id, accountId: account.id },
      data: { folder },
    });
    if (!result.count) throw new NotFoundException('Message not found.');
    await this.audit.log({
      actorUserId: userId,
      entityType: 'NeoMailMessage',
      entityId: id,
      action: 'MOCK_FOLDER_MOVED',
      newValues: { folder },
    });
    return this.one(userId, id);
  }

  private isUnique(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }
}

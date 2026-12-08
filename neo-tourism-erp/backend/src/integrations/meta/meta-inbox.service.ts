import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MetaMessageDeliveryStatus,
  MetaMessageDirection,
  type Prisma,
} from '../../../generated/prisma/client';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { AuditService } from '../../audit/audit.service';
import { isUniqueConstraintError } from '../../common/prisma-errors';
import type { RequestMetadata } from '../../common/request-metadata';
import { PrismaService } from '../../prisma/prisma.service';
import type { SendMetaMessageDto } from './dto/send-meta-message.dto';
import { MetaGraphClient, MetaMessageSendError } from './meta-graph.client';

const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const senderSelect = {
  id: true,
  firstName: true,
  lastName: true,
} satisfies Prisma.UserSelect;
const messageInclude = {
  sentByUser: { select: senderSelect },
} satisfies Prisma.MetaMessageInclude;

@Injectable()
export class MetaInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
  ) {}

  async findForLead(leadId: string, user: AuthenticatedUser) {
    await this.assertPrivateLeadAccess(leadId, user);
    const conversations = await this.prisma.metaConversation.findMany({
      where: { leadId },
      include: {
        identity: { select: { id: true } },
        messages: {
          include: messageInclude,
          orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    });
    const now = Date.now();
    return conversations.map((conversation) => {
      const lastInbound = [...conversation.messages]
        .reverse()
        .find((message) => message.direction === MetaMessageDirection.INBOUND);
      const replyWindowEndsAt = lastInbound
        ? new Date(lastInbound.sentAt.getTime() + REPLY_WINDOW_MS)
        : null;
      return {
        id: conversation.id,
        channel: conversation.channel,
        firstMessageAt: conversation.firstMessageAt,
        lastMessageAt: conversation.lastMessageAt,
        canReply: Boolean(
          conversation.identity &&
          replyWindowEndsAt &&
          replyWindowEndsAt.getTime() >= now &&
          user.permissions.includes('meta.message.reply'),
        ),
        replyWindowEndsAt,
        messages: conversation.messages.map((message) =>
          this.publicMessage(message),
        ),
      };
    });
  }

  async reply(
    leadId: string,
    conversationId: string,
    dto: SendMetaMessageDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    await this.assertPrivateLeadAccess(leadId, user);
    const text = dto.text.trim();
    const conversation = await this.prisma.metaConversation.findFirst({
      where: { id: conversationId, leadId },
      include: {
        identity: { select: { externalUserId: true } },
        messages: {
          where: { direction: MetaMessageDirection.INBOUND },
          orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { sentAt: true },
        },
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found.');
    if (!['MESSENGER', 'INSTAGRAM'].includes(conversation.channel))
      throw new ConflictException('Conversation channel cannot send replies.');
    if (!conversation.identity)
      throw new ConflictException('Conversation recipient is not linked.');
    const lastInboundAt = conversation.messages[0]?.sentAt;
    if (
      !lastInboundAt ||
      lastInboundAt.getTime() + REPLY_WINDOW_MS < Date.now()
    )
      throw new ConflictException(
        'The standard Meta reply window has expired.',
      );

    let message = await this.prisma.metaMessage.findUnique({
      where: { clientMessageId: dto.clientMessageId },
      include: messageInclude,
    });
    if (message) {
      this.assertSameIdempotentMessage(message, conversationId, text);
      if (message.deliveryStatus !== MetaMessageDeliveryStatus.FAILED)
        return this.publicMessage(message);
      const claimed = await this.prisma.metaMessage.updateMany({
        where: {
          id: message.id,
          deliveryStatus: MetaMessageDeliveryStatus.FAILED,
        },
        data: {
          deliveryStatus: MetaMessageDeliveryStatus.PENDING,
          sentByUserId: user.id,
          failureCode: null,
          failureMessage: null,
        },
      });
      if (claimed.count !== 1)
        return this.publicMessage(
          await this.prisma.metaMessage.findUniqueOrThrow({
            where: { id: message.id },
            include: messageInclude,
          }),
        );
      message = await this.prisma.metaMessage.findUniqueOrThrow({
        where: { id: message.id },
        include: messageInclude,
      });
    } else {
      try {
        message = await this.prisma.metaMessage.create({
          data: {
            conversationId,
            externalMessageId: `erp:${dto.clientMessageId}`,
            clientMessageId: dto.clientMessageId,
            sentByUserId: user.id,
            direction: MetaMessageDirection.OUTBOUND,
            deliveryStatus: MetaMessageDeliveryStatus.PENDING,
            text,
            sentAt: new Date(),
          },
          include: messageInclude,
        });
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        const duplicate = await this.prisma.metaMessage.findUniqueOrThrow({
          where: { clientMessageId: dto.clientMessageId },
          include: messageInclude,
        });
        this.assertSameIdempotentMessage(duplicate, conversationId, text);
        return this.publicMessage(duplicate);
      }
    }

    let result: Awaited<ReturnType<MetaGraphClient['sendMessage']>>;
    try {
      result = await this.graph.sendMessage(
        conversation.channel as 'MESSENGER' | 'INSTAGRAM',
        conversation.identity.externalUserId,
        text,
      );
    } catch (error) {
      const failure =
        error instanceof MetaMessageSendError
          ? error
          : new MetaMessageSendError('UNKNOWN', 'UNEXPECTED_ERROR');
      const failed = await this.prisma.metaMessage.update({
        where: { id: message.id },
        data: {
          deliveryStatus:
            failure.deliveryStatus === 'FAILED'
              ? MetaMessageDeliveryStatus.FAILED
              : MetaMessageDeliveryStatus.UNKNOWN,
          failureCode: failure.code,
          failureMessage:
            failure.deliveryStatus === 'FAILED'
              ? 'Meta rejected the message.'
              : 'Meta acceptance could not be confirmed.',
        },
        include: messageInclude,
      });
      await this.audit.log({
        actorUserId: user.id,
        entityType: 'MetaMessage',
        entityId: failed.id,
        action: `META_MESSAGE_REPLY_${failure.deliveryStatus}`,
        newValues: {
          leadId,
          conversationId,
          channel: conversation.channel,
          deliveryStatus: failed.deliveryStatus,
          failureCode: failure.code,
        },
        requestMetadata,
      });
      return this.publicMessage(failed);
    }

    const sent = await this.reconcileSent(
      message.id,
      conversationId,
      dto.clientMessageId,
      user.id,
      result.externalMessageId,
      result.acceptedAt,
    );
    await this.audit.log({
      actorUserId: user.id,
      entityType: 'MetaMessage',
      entityId: sent.id,
      action: 'META_MESSAGE_REPLY_SENT',
      newValues: {
        leadId,
        conversationId,
        channel: conversation.channel,
        deliveryStatus: sent.deliveryStatus,
      },
      requestMetadata,
    });
    return this.publicMessage(sent);
  }

  private async reconcileSent(
    pendingId: string,
    conversationId: string,
    clientMessageId: string,
    actorId: string,
    externalMessageId: string,
    acceptedAt: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const echo = await tx.metaMessage.findUnique({
        where: {
          conversationId_externalMessageId: {
            conversationId,
            externalMessageId,
          },
        },
      });
      if (echo && echo.id !== pendingId) {
        await tx.metaMessage.delete({ where: { id: pendingId } });
        return tx.metaMessage.update({
          where: { id: echo.id },
          data: {
            clientMessageId,
            sentByUserId: actorId,
            deliveryStatus: MetaMessageDeliveryStatus.SENT,
            acceptedAt,
          },
          include: messageInclude,
        });
      }
      return tx.metaMessage.update({
        where: { id: pendingId },
        data: {
          externalMessageId,
          deliveryStatus: MetaMessageDeliveryStatus.SENT,
          acceptedAt,
          failureCode: null,
          failureMessage: null,
        },
        include: messageInclude,
      });
    });
  }

  private async assertPrivateLeadAccess(
    leadId: string,
    user: AuthenticatedUser,
  ) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { assignedUserId: true },
    });
    if (!lead) throw new NotFoundException('Lead not found.');
    if (
      lead.assignedUserId !== user.id &&
      !user.permissions.includes('lead.view_all')
    )
      throw new ForbiddenException('You cannot access these conversations.');
  }

  private assertSameIdempotentMessage(
    message: {
      conversationId: string;
      direction: MetaMessageDirection;
      text: string | null;
    },
    conversationId: string,
    text: string,
  ) {
    if (
      message.conversationId !== conversationId ||
      message.direction !== MetaMessageDirection.OUTBOUND ||
      message.text !== text
    )
      throw new ConflictException('Message idempotency key is already used.');
  }

  private publicMessage(
    message: Prisma.MetaMessageGetPayload<{ include: typeof messageInclude }>,
  ) {
    return {
      id: message.id,
      clientMessageId: message.clientMessageId,
      direction: message.direction,
      deliveryStatus: message.deliveryStatus,
      text: message.text,
      sentAt: message.sentAt,
      acceptedAt: message.acceptedAt,
      deliveredAt: message.deliveredAt,
      failureMessage: message.failureMessage,
      sentBy: message.sentByUser,
    };
  }
}

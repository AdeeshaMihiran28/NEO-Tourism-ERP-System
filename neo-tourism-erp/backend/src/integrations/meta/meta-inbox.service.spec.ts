import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  MetaChannel,
  MetaMessageDeliveryStatus,
  MetaMessageDirection,
} from '../../../generated/prisma/client';
import type { AuthenticatedUser } from '../../auth/auth.types';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphClient, MetaMessageSendError } from './meta-graph.client';
import { MetaInboxService } from './meta-inbox.service';

describe('MetaInboxService', () => {
  const actor: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'agent@test.local',
    firstName: 'Sales',
    lastName: 'Agent',
    isActive: true,
    department: 'Sales',
    roles: ['SALES'],
    permissions: ['lead.view', 'meta.message.reply'],
  };
  const conversationId = '00000000-0000-4000-8000-000000000002';
  const clientMessageId = '00000000-0000-4000-8000-000000000003';
  const leadId = '00000000-0000-4000-8000-000000000004';
  const now = new Date();
  const sender = { id: actor.id, firstName: 'Sales', lastName: 'Agent' };
  const pending = {
    id: '00000000-0000-4000-8000-000000000005',
    conversationId,
    externalMessageId: `erp:${clientMessageId}`,
    clientMessageId,
    senderExternalId: null,
    sentByUserId: actor.id,
    direction: MetaMessageDirection.OUTBOUND,
    deliveryStatus: MetaMessageDeliveryStatus.PENDING,
    text: 'Hello',
    sentAt: now,
    acceptedAt: null,
    deliveredAt: null,
    failureCode: null,
    failureMessage: null,
    createdAt: now,
    updatedAt: now,
    sentByUser: sender,
  };
  const findLead = jest.fn();
  const findConversation = jest.fn();
  const findMessage = jest.fn();
  const createMessage = jest.fn();
  const updateMessage = jest.fn();
  const updateManyMessages = jest.fn();
  const findMessageOrThrow = jest.fn();
  const sendMessage = jest.fn();
  const auditLog = jest.fn();
  const transactionMessage = {
    findUnique: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
  };
  const service = new MetaInboxService(
    {
      lead: { findUnique: findLead },
      metaConversation: { findFirst: findConversation, findMany: jest.fn() },
      metaMessage: {
        findUnique: findMessage,
        findUniqueOrThrow: findMessageOrThrow,
        create: createMessage,
        update: updateMessage,
        updateMany: updateManyMessages,
      },
      $transaction: jest.fn(
        (
          operation: (tx: {
            metaMessage: typeof transactionMessage;
          }) => unknown,
        ) => operation({ metaMessage: transactionMessage }),
      ),
    } as unknown as PrismaService,
    { sendMessage } as unknown as MetaGraphClient,
    { log: auditLog } as unknown as AuditService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    findLead.mockResolvedValue({ assignedUserId: actor.id });
    findConversation.mockResolvedValue({
      id: conversationId,
      leadId,
      channel: MetaChannel.MESSENGER,
      identity: { externalUserId: 'recipient-1' },
      messages: [{ sentAt: now }],
    });
    findMessage.mockResolvedValue(null);
    createMessage.mockResolvedValue(pending);
    transactionMessage.findUnique.mockResolvedValue(null);
    transactionMessage.update.mockResolvedValue({
      ...pending,
      externalMessageId: 'meta-message-1',
      deliveryStatus: MetaMessageDeliveryStatus.SENT,
      acceptedAt: now,
    });
    sendMessage.mockResolvedValue({
      externalMessageId: 'meta-message-1',
      acceptedAt: now,
    });
    auditLog.mockResolvedValue({ id: 'audit-1' });
  });

  it('sends an owner reply once and records Meta acceptance without message text in audit', async () => {
    const result = await service.reply(
      leadId,
      conversationId,
      { clientMessageId, text: 'Hello' },
      actor,
    );

    expect(result).toMatchObject({
      clientMessageId,
      deliveryStatus: MetaMessageDeliveryStatus.SENT,
      text: 'Hello',
    });
    expect(sendMessage).toHaveBeenCalledWith(
      MetaChannel.MESSENGER,
      'recipient-1',
      'Hello',
    );
    expect(JSON.stringify(auditLog.mock.calls)).not.toContain('Hello');
  });

  it('does not resend a repeated accepted client message id', async () => {
    findMessage.mockResolvedValue({
      ...pending,
      deliveryStatus: MetaMessageDeliveryStatus.SENT,
    });

    await service.reply(
      leadId,
      conversationId,
      { clientMessageId, text: 'Hello' },
      actor,
    );

    expect(sendMessage).not.toHaveBeenCalled();
    expect(createMessage).not.toHaveBeenCalled();
  });

  it('rejects an idempotency key already used by another conversation', async () => {
    findMessage.mockResolvedValue({
      ...pending,
      conversationId: '00000000-0000-4000-8000-000000000099',
      deliveryStatus: MetaMessageDeliveryStatus.SENT,
    });

    await expect(
      service.reply(
        leadId,
        conversationId,
        { clientMessageId, text: 'Hello' },
        actor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('blocks another agent and expired conversations', async () => {
    findLead.mockResolvedValueOnce({
      assignedUserId: '00000000-0000-4000-8000-000000000099',
    });
    await expect(
      service.reply(
        leadId,
        conversationId,
        { clientMessageId, text: 'Hello' },
        actor,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    findConversation.mockResolvedValueOnce({
      id: conversationId,
      leadId,
      channel: MetaChannel.INSTAGRAM,
      identity: { externalUserId: 'recipient-1' },
      messages: [{ sentAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }],
    });
    await expect(
      service.reply(
        leadId,
        conversationId,
        { clientMessageId, text: 'Hello' },
        actor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['FAILED', 'HTTP_400'],
    ['UNKNOWN', 'REQUEST_INTERRUPTED'],
  ] as const)('persists %s outbound results', async (deliveryStatus, code) => {
    sendMessage.mockRejectedValue(
      new MetaMessageSendError(deliveryStatus, code),
    );
    updateMessage.mockResolvedValue({
      ...pending,
      deliveryStatus,
      failureCode: code,
      failureMessage:
        deliveryStatus === 'FAILED'
          ? 'Meta rejected the message.'
          : 'Meta acceptance could not be confirmed.',
    });

    await expect(
      service.reply(
        leadId,
        conversationId,
        { clientMessageId, text: 'Hello' },
        actor,
      ),
    ).resolves.toMatchObject({ deliveryStatus });
  });
});

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { NeoConnectService } from './neo-connect.service';

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';
const conversationId = '33333333-3333-4333-8333-333333333333';
const clientMessageId = '44444444-4444-4444-8444-444444444444';
const activeEmployee = {
  employmentStatus: 'ACTIVE',
  erpAccountDisabled: false,
};

function setup() {
  const base = {
    employee: { findUnique: jest.fn().mockResolvedValue(activeEmployee) },
    userBranch: {
      findMany: jest.fn().mockResolvedValue([{ branchId: 'branch' }]),
    },
    user: { findUnique: jest.fn() },
    neoDirectConversation: {
      upsert: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    neoDirectMessage: { findUnique: jest.fn(), create: jest.fn() },
    notification: { create: jest.fn() },
  };
  const prisma = {
    ...base,
    $transaction: jest.fn(
      async (callback: (tx: typeof base) => Promise<unknown>) => callback(base),
    ),
  };
  return {
    prisma,
    service: new NeoConnectService(prisma as unknown as PrismaService),
  };
}

describe('NeoConnectService', () => {
  it('reuses the ordered conversation key for both start directions', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: bob, isActive: true });
    prisma.userBranch.findMany.mockResolvedValue([{ branchId: 'branch' }]);
    prisma.neoDirectConversation.upsert.mockResolvedValue({
      id: conversationId,
    });
    await service.start(alice, bob);
    await service.start(bob, alice);
    expect(prisma.neoDirectConversation.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.neoDirectConversation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          firstUserId_secondUserId: { firstUserId: alice, secondUserId: bob },
        },
      }),
    );
  });

  it('rejects a recipient in a different branch', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: bob, isActive: true });
    prisma.userBranch.findMany
      .mockResolvedValueOnce([{ branchId: 'one' }])
      .mockResolvedValueOnce([{ branchId: 'two' }]);
    await expect(service.start(alice, bob)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.neoDirectConversation.upsert).not.toHaveBeenCalled();
  });

  it('denies a non-member message read', async () => {
    const { prisma, service } = setup();
    prisma.neoDirectConversation.findFirst.mockResolvedValue(null);
    await expect(
      service.messages(alice, conversationId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sends one message and a content-free notification, then reuses the same client id', async () => {
    const { prisma, service } = setup();
    prisma.neoDirectConversation.findFirst.mockResolvedValue({
      id: conversationId,
      firstUserId: alice,
      secondUserId: bob,
    });
    prisma.user.findUnique.mockResolvedValue({ isActive: true });
    prisma.neoDirectMessage.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'message',
        conversationId,
        senderId: alice,
        text: 'Private message',
        parentMessageId: null,
      });
    prisma.neoDirectMessage.create.mockResolvedValue({
      id: 'message',
      createdAt: new Date(),
    });
    const dto = { clientMessageId, text: '  Private message  ' };
    await service.send(alice, conversationId, dto);
    await service.send(alice, conversationId, dto);
    expect(prisma.neoDirectMessage.create).toHaveBeenCalledTimes(1);
    expect(prisma.neoDirectMessage.create).toHaveBeenCalledWith({
      data: {
        conversationId,
        senderId: alice,
        clientMessageId,
        parentMessageId: undefined,
        text: 'Private message',
      },
    });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: {
        userId: bob,
        type: 'GENERAL',
        title: 'New Neo Connect message',
        message: 'You have a new private message.',
        entityType: 'NeoDirectConversation',
        entityId: conversationId,
      },
    });
  });
});

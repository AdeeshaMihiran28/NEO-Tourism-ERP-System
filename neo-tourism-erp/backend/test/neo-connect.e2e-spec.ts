import {
  ForbiddenException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { NeoConnectService } from '../src/neo-connect/neo-connect.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Neo Connect direct messages (isolated database)', () => {
  const suffix = Date.now().toString();
  const users: string[] = [];
  const employees: string[] = [];
  const branches: string[] = [];
  let departmentId: string;
  let conversationId: string;
  let prisma: PrismaService;
  let service: NeoConnectService;
  let app: INestApplication<App>;
  const tokens: string[] = [];
  const password = 'NeoConnectSyntheticTest123!';

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL?.includes(
        'neo_tourism_erp_meta_batch02_test_20261121a',
      )
    ) {
      throw new Error(
        'Neo Connect integration test requires the verified disposable database.',
      );
    }
    prisma = new PrismaService();
    await prisma.$connect();
    service = new NeoConnectService(prisma);
    const department = await prisma.department.create({
      data: { name: `Neo Connect Test ${suffix}` },
    });
    departmentId = department.id;
    const passwordHash = await bcrypt.hash(password, 4);
    for (let index = 0; index < 3; index += 1) {
      const user = await prisma.user.create({
        data: {
          email: `neo-connect-${suffix}-${index}@test.local`,
          passwordHash,
          firstName: `Test${index}`,
          lastName: 'Employee',
          departmentId,
        },
      });
      users.push(user.id);
      const employee = await prisma.employee.create({
        data: {
          userId: user.id,
          employeeNumber: `NEO-CHAT-${suffix}-${index}`,
          firstName: user.firstName,
          lastName: user.lastName,
          jobTitle: 'Test',
          departmentId,
          employmentType: 'FULL_TIME',
          joinDate: new Date(),
        },
      });
      employees.push(employee.id);
    }
    for (const [index, code] of ['A', 'B'].entries()) {
      const branch = await prisma.branch.create({
        data: {
          code: `NEOCHAT${suffix}${code}`,
          name: `Neo Connect ${code}`,
          countryCode: index === 0 ? 'LK' : 'GB',
          timeZone: index === 0 ? 'Asia/Colombo' : 'Europe/London',
          operationalCurrency: index === 0 ? 'LKR' : 'GBP',
          reportingCurrency: index === 0 ? 'LKR' : 'GBP',
          createdById: users[0],
          isActive: true,
        },
      });
      branches.push(branch.id);
    }
    for (let index = 0; index < users.length; index += 1) {
      await prisma.userBranch.create({
        data: {
          userId: users[index],
          branchId: index === 2 ? branches[1] : branches[0],
          grantedById: users[0],
        },
      });
    }
    const fixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = fixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    for (let index = 0; index < users.length; index += 1) {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: `neo-connect-${suffix}-${index}@test.local`,
          password,
        })
        .expect(200);
      tokens.push((login.body as { accessToken: string }).accessToken);
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    if (prisma) {
      if (conversationId) {
        await prisma.neoSavedDirectMessage.deleteMany({
          where: { message: { conversationId } },
        });
        await prisma.neoDirectReaction.deleteMany({
          where: { message: { conversationId } },
        });
        await prisma.neoDirectMessage.deleteMany({
          where: { conversationId, parentMessageId: { not: null } },
        });
        await prisma.neoDirectMessage.deleteMany({ where: { conversationId } });
        await prisma.notification.deleteMany({
          where: {
            entityType: 'NeoDirectConversation',
            entityId: conversationId,
          },
        });
        await prisma.neoDirectConversation.delete({
          where: { id: conversationId },
        });
      }
      await prisma.employee.deleteMany({ where: { id: { in: employees } } });
      await prisma.userBranch.deleteMany({ where: { userId: { in: users } } });
      await prisma.branch.deleteMany({ where: { id: { in: branches } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      if (departmentId)
        await prisma.department.delete({ where: { id: departmentId } });
      await prisma.$disconnect();
    }
  });

  it('persists one conversation, one idempotent message, unread and read markers', async () => {
    const directory = await service.directory(users[0], 'Test');
    expect(directory.map((person) => person.id)).toContain(users[1]);
    expect(directory.map((person) => person.id)).not.toContain(users[2]);
    await expect(service.start(users[0], users[2])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const first = await service.start(users[0], users[1]);
    const second = await service.start(users[1], users[0]);
    conversationId = first.id;
    expect(second.id).toBe(first.id);
    const dto = {
      clientMessageId: crypto.randomUUID(),
      text: 'Hello colleague',
    };
    const sent = await service.send(users[0], first.id, dto);
    const repeated = await service.send(users[0], first.id, dto);
    expect(repeated.id).toBe(sent.id);
    const reply = await service.send(users[1], first.id, {
      clientMessageId: crypto.randomUUID(),
      text: 'Thread reply',
      replyToId: sent.id,
    });
    expect(
      (await service.replies(users[0], first.id, sent.id)).data[0].id,
    ).toBe(reply.id);
    expect(
      (await service.messages(users[0], first.id)).data[0]._count.replies,
    ).toBe(1);
    const thumbsUp = '\u{1F44D}';
    await service.react(users[1], first.id, sent.id, thumbsUp);
    await service.react(users[1], first.id, sent.id, thumbsUp);
    expect(
      await prisma.neoDirectReaction.count({
        where: { messageId: sent.id, userId: users[1] },
      }),
    ).toBe(1);
    expect(
      (await service.messages(users[0], first.id)).data[0].reactions[0].emoji,
    ).toBe(thumbsUp);
    await expect(
      service.react(users[2], first.id, sent.id, thumbsUp),
    ).rejects.toBeInstanceOf(NotFoundException);
    await service.unreact(users[1], first.id, sent.id, thumbsUp);
    expect(
      await prisma.neoDirectReaction.count({ where: { messageId: sent.id } }),
    ).toBe(0);
    await service.save(users[1], first.id, sent.id);
    await service.save(users[1], first.id, sent.id);
    expect(
      (await service.saved(users[1])).map((item) => item.messageId),
    ).toEqual([sent.id]);
    expect(await service.saved(users[2])).toHaveLength(0);
    await expect(
      service.save(users[2], first.id, sent.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await service.unsave(users[1], first.id, sent.id);
    expect(await service.saved(users[1])).toHaveLength(0);
    expect(
      await prisma.neoDirectMessage.count({
        where: { conversationId: first.id, parentMessageId: null },
      }),
    ).toBe(1);
    expect((await service.conversations(users[1]))[0].unreadCount).toBe(1);
    expect(
      await prisma.notification.count({
        where: {
          userId: users[1],
          entityType: 'NeoDirectConversation',
          entityId: first.id,
          isRead: false,
        },
      }),
    ).toBe(1);
    await service.read(users[1], first.id);
    expect((await service.conversations(users[1]))[0].unreadCount).toBe(0);
    expect(
      await prisma.notification.count({
        where: {
          userId: users[1],
          entityType: 'NeoDirectConversation',
          entityId: first.id,
          isRead: false,
        },
      }),
    ).toBe(0);
    expect((await service.messages(users[1], first.id)).data[0].text).toBe(
      'Hello colleague',
    );
    expect(
      (await service.search(users[1], 'Hello')).map((message) => message.id),
    ).toContain(sent.id);
    expect(await service.search(users[2], 'Hello')).toHaveLength(0);
    await prisma.neoDirectMessage.createMany({
      data: Array.from({ length: 51 }, (_, index) => ({
        conversationId: first.id,
        senderId: users[0],
        clientMessageId: crypto.randomUUID(),
        text: `History ${index}`,
      })),
    });
    const newest = await service.messages(users[1], first.id);
    expect(newest.data).toHaveLength(50);
    if (!newest.nextCursor)
      throw new Error('Expected another page of messages.');
    const oldest = await service.messages(
      users[1],
      first.id,
      newest.nextCursor,
    );
    expect(oldest.data).toHaveLength(2);
    expect(oldest.nextCursor).toBeNull();
    await expect(service.messages(users[2], first.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await request(app.getHttpServer())
      .get(`/neo-connect/conversations/${first.id}/messages`)
      .expect(401);
    await request(app.getHttpServer())
      .get(`/neo-connect/conversations/${first.id}/messages`)
      .set('Authorization', `Bearer ${tokens[2]}`)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/neo-connect/conversations/${first.id}/messages`)
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({
        clientMessageId: crypto.randomUUID(),
        text: 'Forged',
        senderId: users[2],
      })
      .expect(400);
    await request(app.getHttpServer())
      .put(
        `/neo-connect/conversations/${first.id}/messages/${sent.id}/reactions`,
      )
      .set('Authorization', `Bearer ${tokens[1]}`)
      .send({ emoji: 'invalid' })
      .expect(400);
    await prisma.userBranch.deleteMany({ where: { userId: users[1] } });
    await expect(
      service.send(users[0], first.id, {
        clientMessageId: crypto.randomUUID(),
        text: 'No longer same branch',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

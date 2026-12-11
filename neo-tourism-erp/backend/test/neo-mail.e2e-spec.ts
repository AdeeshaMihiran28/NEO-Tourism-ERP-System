import {
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { NeoMailMockProvider } from '../src/neo-mail/neo-mail.mock-provider';
import { PrismaService } from '../src/prisma/prisma.service';

function body<T>(response: Response): T {
  return response.body as T;
}

describe('Neo Mail local mock (isolated database)', () => {
  const suffix = Date.now().toString();
  const password = 'NeoMailSyntheticTest123!';
  const users: string[] = [];
  const employees: string[] = [];
  const tokens: string[] = [];
  let departmentId: string;
  let prisma: PrismaService;
  let app: INestApplication<App>;
  let oldMode: string | undefined;

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL?.includes(
        'neo_tourism_erp_meta_batch02_test_20261121a',
      )
    ) {
      throw new Error(
        'Neo Mail tests require the verified disposable database.',
      );
    }
    oldMode = process.env.NEO_MAIL_MODE;
    process.env.NEO_MAIL_MODE = 'mock';
    prisma = new PrismaService();
    await prisma.$connect();
    const department = await prisma.department.create({
      data: { name: `Neo Mail Test ${suffix}` },
    });
    departmentId = department.id;
    const passwordHash = await bcrypt.hash(password, 4);
    for (let index = 0; index < 2; index += 1) {
      const user = await prisma.user.create({
        data: {
          email: `neo-mail-${suffix}-${index}@test.local`,
          passwordHash,
          firstName: `Mail${index}`,
          lastName: 'Employee',
          departmentId,
        },
      });
      users.push(user.id);
      const employee = await prisma.employee.create({
        data: {
          userId: user.id,
          employeeNumber: `NEO-MAIL-${suffix}-${index}`,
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
        .send({ email: `neo-mail-${suffix}-${index}@test.local`, password })
        .expect(200);
      tokens.push((login.body as { accessToken: string }).accessToken);
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    if (prisma) {
      await prisma.notification.deleteMany({
        where: { userId: { in: users } },
      });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: users } } });
      await prisma.neoMailMessage.deleteMany({
        where: { account: { userId: { in: users } } },
      });
      await prisma.neoMailAccount.deleteMany({
        where: { userId: { in: users } },
      });
      await prisma.employee.deleteMany({ where: { id: { in: employees } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      if (departmentId)
        await prisma.department.delete({ where: { id: departmentId } });
      await prisma.$disconnect();
    }
    if (oldMode === undefined) delete process.env.NEO_MAIL_MODE;
    else process.env.NEO_MAIL_MODE = oldMode;
  });

  it('requires authentication and isolates each employee mailbox', async () => {
    await request(app.getHttpServer()).get('/neo-mail/messages').expect(401);
    const first = await request(app.getHttpServer())
      .get('/neo-mail/account')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    const second = await request(app.getHttpServer())
      .get('/neo-mail/account')
      .set('Authorization', `Bearer ${tokens[1]}`)
      .expect(200);
    expect(body<{ address: string }>(first).address).toContain('.invalid');
    expect(body<{ address: string }>(first).address).not.toBe(
      body<{ address: string }>(second).address,
    );
  });

  it('deduplicates incoming mail, notifies once and prevents cross-mailbox reads', async () => {
    const incoming = {
      providerMessageId: `mock-source-${randomUUID()}`,
      fromAddress: 'customer@example.invalid',
      subject: 'Test enquiry',
      bodyText: 'Private local sample',
    };
    const first = await request(app.getHttpServer())
      .post('/neo-mail/mock/incoming')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(incoming)
      .expect(201);
    const repeated = await request(app.getHttpServer())
      .post('/neo-mail/mock/incoming')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(incoming)
      .expect(201);
    const incomingId = body<{ id: string }>(first).id;
    expect(body<{ id: string }>(repeated).id).toBe(incomingId);
    expect(
      await prisma.notification.count({
        where: { userId: users[0], entityId: incomingId },
      }),
    ).toBe(1);
    await request(app.getHttpServer())
      .get(`/neo-mail/messages/${incomingId}`)
      .set('Authorization', `Bearer ${tokens[1]}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/neo-mail/messages/${incomingId}/move`)
      .set('Authorization', `Bearer ${tokens[1]}`)
      .send({ folder: 'ARCHIVE' })
      .expect(404);
    const list = await request(app.getHttpServer())
      .get('/neo-mail/messages')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(
      body<{ data: Array<{ bodyText?: string }> }>(list).data[0].bodyText,
    ).toBeUndefined();
    await request(app.getHttpServer())
      .post('/neo-mail/mock/incoming')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({ ...incoming, unexpected: true })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/neo-mail/messages/${incomingId}/read`)
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/neo-mail/messages/${incomingId}/move`)
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({ folder: 'SENT' })
      .expect(400);
    const moved = await request(app.getHttpServer())
      .patch(`/neo-mail/messages/${incomingId}/move`)
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({ folder: 'ARCHIVE' })
      .expect(200);
    expect(body<{ folder: string; isRead: boolean }>(moved)).toMatchObject({
      folder: 'ARCHIVE',
      isRead: true,
    });
  });

  it('records mock acceptance without external delivery and makes retries idempotent', async () => {
    const email = {
      clientMessageId: randomUUID(),
      toAddress: 'recipient@example.invalid',
      subject: 'Test offer',
      bodyText: 'Mock only',
    };
    const first = await request(app.getHttpServer())
      .post('/neo-mail/messages/send')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(email)
      .expect(201);
    const repeated = await request(app.getHttpServer())
      .post('/neo-mail/messages/send')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(email)
      .expect(201);
    const sent = body<{
      id: string;
      state: string;
      folder: string;
      sentAt: string;
      threadId: string;
    }>(first);
    expect(sent.id).toBe(body<{ id: string }>(repeated).id);
    expect(sent.state).toBe('MOCK_ACCEPTED');
    expect(sent.folder).toBe('SENT');
    expect(sent.sentAt).toBeTruthy();
    const thread = await request(app.getHttpServer())
      .get(`/neo-mail/threads/${sent.threadId}`)
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(thread.body).toHaveLength(1);
  });

  it('edits a local draft and sends the same record once', async () => {
    const original = {
      clientMessageId: randomUUID(),
      toAddress: 'draft-recipient@example.invalid',
      subject: 'First draft',
      bodyText: 'Original local text',
    };
    const draft = await request(app.getHttpServer())
      .post('/neo-mail/drafts')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(original)
      .expect(201);
    const edited = { ...original, subject: 'Revised draft' };
    const updated = await request(app.getHttpServer())
      .post('/neo-mail/drafts')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(edited)
      .expect(201);
    expect(body<{ id: string; subject: string }>(updated)).toMatchObject({
      id: body<{ id: string }>(draft).id,
      subject: 'Revised draft',
    });
    const sent = await request(app.getHttpServer())
      .post('/neo-mail/messages/send')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(edited)
      .expect(201);
    expect(body<{ id: string; folder: string }>(sent)).toMatchObject({
      id: body<{ id: string }>(draft).id,
      folder: 'SENT',
    });
    await request(app.getHttpServer())
      .post('/neo-mail/drafts')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(edited)
      .expect(409);
  });

  it('blocks mailbox operations when Neo Mail is disabled', async () => {
    process.env.NEO_MAIL_MODE = 'disabled';
    const status = await request(app.getHttpServer())
      .get('/neo-mail/status')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(body<{ mode: string }>(status).mode).toBe('DISABLED');
    await request(app.getHttpServer())
      .get('/neo-mail/messages')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(503);
    process.env.NEO_MAIL_MODE = 'mock';
  });

  it('records a mock provider failure without falsely claiming delivery', async () => {
    const provider = app.get(NeoMailMockProvider);
    jest.spyOn(provider, 'send').mockImplementationOnce(() => {
      throw new ServiceUnavailableException('Simulated mock outage.');
    });
    const email = {
      clientMessageId: randomUUID(),
      toAddress: 'recipient@example.invalid',
      subject: 'Failed mock attempt',
      bodyText: 'Test',
    };
    await request(app.getHttpServer())
      .post('/neo-mail/messages/send')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(email)
      .expect(503);
    const repeat = await request(app.getHttpServer())
      .post('/neo-mail/messages/send')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send(email)
      .expect(201);
    expect(
      body<{ state: string; sentAt: string | null }>(repeat),
    ).toMatchObject({
      state: 'MOCK_FAILED',
      sentAt: null,
    });
  });

  it('rejects an inactive employee even with a valid login token', async () => {
    await prisma.employee.update({
      where: { id: employees[1] },
      data: { employmentStatus: 'INACTIVE' },
    });
    await request(app.getHttpServer())
      .get('/neo-mail/messages')
      .set('Authorization', `Bearer ${tokens[1]}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/dashboard')
      .set('Authorization', `Bearer ${tokens[1]}`)
      .expect(401);
    await prisma.employee.update({
      where: { id: employees[1] },
      data: { employmentStatus: 'ACTIVE', erpAccountDisabled: true },
    });
    await request(app.getHttpServer())
      .get('/dashboard')
      .set('Authorization', `Bearer ${tokens[1]}`)
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: `neo-mail-${suffix}-1@test.local`, password })
      .expect(401);
    await prisma.employee.update({
      where: { id: employees[1] },
      data: { erpAccountDisabled: false },
    });
  });
});

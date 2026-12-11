/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { ContentService } from '../src/marketing/content/content.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('NEO FLOW and GREENLIGHT (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let creatorToken: string;
  let managerToken: string;
  let salesToken: string;
  let creatorId: string;
  let managerId: string;
  let dealId: string;
  let campaignId: string;
  let contentId: string;
  const userIds: string[] = [];
  const roleIds: string[] = [];
  const contentIds: string[] = [];
  const campaignIds: string[] = [];
  const dealIds: string[] = [];
  const publicationIds: string[] = [];
  const attributionIds: string[] = [];
  const bookingIds: string[] = [];
  const saleIds: string[] = [];
  const leadIds: string[] = [];
  const customerIds: string[] = [];
  const assetIds: string[] = [];
  const suffix = Date.now();
  const password = 'CreativeLaunch123!';

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    const permissions = await prisma.permission.findMany({
      where: { code: { startsWith: 'marketing.' } },
    });
    const makeRole = async (name: string, codes: string[]) => {
      const role = await prisma.role.create({
        data: {
          name: `${name}_${suffix}`,
          permissions: {
            create: permissions
              .filter(({ code }) => codes.includes(code))
              .map(({ id: permissionId }) => ({ permissionId })),
          },
        },
      });
      roleIds.push(role.id);
      return role;
    };
    const creatorRole = await makeRole('CREATIVE_CREATOR', [
      'marketing.deal.view',
      'marketing.deal.create',
      'marketing.deal.edit',
      'marketing.deal.submit',
      'marketing.content.view',
      'marketing.content.create',
      'marketing.content.edit',
      'marketing.content.version.create',
      'marketing.content.submit_review',
      'marketing.content.comment',
    ]);
    const managerRole = await makeRole(
      'CREATIVE_MANAGER',
      permissions.map(({ code }) => code),
    );
    const salesRole = await makeRole('CREATIVE_SALES', [
      'marketing.deal.sales_view',
    ]);
    const department = await prisma.department.findUniqueOrThrow({
      where: { name: 'Marketing' },
    });
    const hash = await bcrypt.hash(password, 4);
    const makeUser = async (kind: string, roleId: string) => {
      const user = await prisma.user.create({
        data: {
          email: `${kind}-${suffix}@test.local`,
          passwordHash: hash,
          firstName: kind,
          lastName: 'Creative',
          departmentId: department.id,
          roles: { create: { roleId } },
        },
      });
      userIds.push(user.id);
      return user;
    };
    const creator = await makeUser('creator', creatorRole.id);
    const manager = await makeUser('manager', managerRole.id);
    const sales = await makeUser('sales', salesRole.id);
    creatorId = creator.id;
    managerId = manager.id;
    const login = (email: string) =>
      request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password });
    creatorToken = (await login(creator.email).expect(200)).body.accessToken;
    managerToken = (await login(manager.email).expect(200)).body.accessToken;
    salesToken = (await login(sales.email).expect(200)).body.accessToken;
  });

  it('creates concurrency-safe Campaign and Content codes', async () => {
    const deal = await createDeal();
    dealId = deal.id;
    dealIds.push(dealId);
    await request(app.getHttpServer())
      .post(`/marketing/deals/${dealId}/submit-approval`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/deals/${dealId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/deals/${dealId}/go-live`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    const [a, b] = await Promise.all([
      createCampaign('Dubai Push A'),
      createCampaign('Dubai Push B'),
    ]);
    campaignId = a.id;
    campaignIds.push(a.id, b.id);
    expect(a.campaignCode).toMatch(/^CMP-\d{4}-\d{6}$/);
    expect(b.campaignCode).not.toBe(a.campaignCode);
    const [first, second] = await Promise.all([
      createContent('Dubai Summer Reel'),
      createContent('Dubai Backup Story'),
    ]);
    contentId = first.id;
    contentIds.push(first.id, second.id);
    expect(first.contentCode).toMatch(/^CONTENT-\d{4}-\d{6}$/);
    expect(second.contentCode).not.toBe(first.contentCode);
  });

  it('preserves versions and completes approval, schedule, publish, and CRM feedback', async () => {
    await request(app.getHttpServer())
      .patch(`/marketing/content/${contentId}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'LIVE' })
      .expect(409);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${contentId}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'CREATING' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${contentId}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'READY' })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        fileName: 'dubai-v1.png',
        fileType: 'image/png',
        fileSize: 2048,
        storageKey: `creative/${suffix}/v1.png`,
        caption: 'Dubai from £699',
      })
      .expect(201)
      .expect(({ body }) => expect(body.versionNumber).toBe(1));
    const firstApproval = await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/submit-review`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${contentId}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'CREATING' })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ caption: 'Unreviewed price change' })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${firstApproval.body.id}/approve`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${firstApproval.body.id}/request-changes`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ comment: '' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${firstApproval.body.id}/request-changes`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ comment: 'Add baggage details and make the price clearer.' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        fileName: 'dubai-v2.png',
        fileType: 'image/png',
        fileSize: 4096,
        storageKey: `creative/${suffix}/v2.png`,
        caption: 'Dubai £699 · 23kg baggage',
      })
      .expect(201)
      .expect(({ body }) => expect(body.versionNumber).toBe(2));
    const secondApproval = await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/submit-review`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${secondApproval.body.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    const ready = await prisma.marketingContent.findUniqueOrThrow({
      where: { id: contentId },
      include: { currentVersion: true, approvals: true, versions: true },
    });
    expect(ready.stage).toBe('READY');
    expect(ready.currentVersion?.versionNumber).toBe(2);
    expect(ready.versions).toHaveLength(2);
    expect(ready.approvals.map((x) => x.status)).toEqual(
      expect.arrayContaining(['CHANGES_REQUESTED', 'APPROVED']),
    );
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/publications`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: future(2) })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: new Date().toISOString() })
      .expect(400);
    const publication = await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: future(2) })
      .expect(201);
    publicationIds.push(publication.body.id as string);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: future(3) })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/marketing/publications/${publication.body.id}/publish`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post(`/marketing/publications/${publication.body.id}/publish`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ externalReference: `instagram-${suffix}` })
      .expect(201)
      .expect(({ body }) => expect(body.status).toBe('PUBLISHED'));
    await request(app.getHttpServer())
      .post(`/marketing/publications/${publication.body.id}/publish`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(409);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: future(3) })
      .expect(409);
    await expect(
      prisma.marketingContent.findUniqueOrThrow({ where: { id: contentId } }),
    ).resolves.toMatchObject({ stage: 'LIVE' });

    const customer = await prisma.customer.create({
      data: {
        firstName: 'Marketing',
        lastName: 'Journey',
        email: `marketing-journey-${suffix}@test.local`,
        createdById: managerId,
        updatedById: managerId,
      },
    });
    customerIds.push(customer.id);
    const lead = await prisma.lead.create({
      data: {
        customerId: customer.id,
        createdById: managerId,
        assignedUserId: managerId,
        source: 'MARKETING_E2E',
        destination: 'Dubai',
        status: 'SALE_MADE',
      },
    });
    leadIds.push(lead.id);
    const sale = await prisma.saleSubmission.create({
      data: {
        leadId: lead.id,
        customerId: customer.id,
        submittedByUserId: managerId,
        destination: 'Dubai',
        sellingPrice: 699,
        currency: 'GBP',
        status: 'SUBMITTED_TO_ADMIN',
        submittedAt: new Date(),
      },
    });
    saleIds.push(sale.id);
    const booking = await prisma.booking.create({
      data: {
        folderNumber: `MKT-${suffix}`,
        folderNumberCanonical: `MKT-${suffix}`,
        customerId: customer.id,
        leadId: lead.id,
        saleSubmissionId: sale.id,
        salesAdvisorId: managerId,
        destination: 'Dubai',
        travelStartDate: new Date(future(30)),
        sellingPrice: 699,
        currency: 'GBP',
        createdById: managerId,
      },
    });
    bookingIds.push(booking.id);
    const attribution = await prisma.marketingAttribution.create({
      data: {
        campaignId,
        dealId,
        contentId,
        publicationId: publication.body.id as string,
        leadId: lead.id,
        customerId: customer.id,
        saleSubmissionId: sale.id,
        bookingId: booking.id,
        confidence: 'MANUAL',
        source: 'OTHER',
        externalReference: `marketing-journey-${suffix}`,
        convertedAt: new Date(),
        createdByUserId: managerId,
      },
    });
    attributionIds.push(attribution.id);
    await request(app.getHttpServer())
      .get(`/marketing/signal?campaignId=${campaignId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200)
      .expect(({ body }) =>
        expect(body.campaigns).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: campaignId,
              enquiries: 1,
              salesMade: 1,
              bookings: 1,
              salesContribution: 699,
            }),
          ]),
        ),
      );
  });

  it('flags connected LIVE and READY creative after material Deal changes', async () => {
    await request(app.getHttpServer())
      .patch(`/marketing/deals/${dealId}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ price: 749, changeReason: 'Supplier price changed.' })
      .expect(200);
    expect(
      (
        await prisma.marketingContent.findUniqueOrThrow({
          where: { id: contentId },
        })
      ).reviewRequired,
    ).toBe(true);
    expect(
      await prisma.notification.count({
        where: { type: 'CONNECTED_DEAL_CHANGED', entityId: contentId },
      }),
    ).toBeGreaterThan(0);
    await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ caption: 'Dubai £749 · 23kg baggage' })
      .expect(201);
    const approval = await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/submit-review`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${approval.body.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(
      (
        await prisma.marketingContent.findUniqueOrThrow({
          where: { id: contentId },
        })
      ).stage,
    ).toBe('READY');
    const stalePublication = await request(app.getHttpServer())
      .post(`/marketing/content/${contentId}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'FACEBOOK', scheduledAt: future(4) })
      .expect(201);
    publicationIds.push(stalePublication.body.id as string);
    await request(app.getHttpServer())
      .patch(`/marketing/deals/${dealId}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        baggage: '30kg',
        changeReason: 'Supplier baggage allowance changed.',
      })
      .expect(200);
    const flagged = await prisma.marketingContent.findUniqueOrThrow({
      where: { id: contentId },
    });
    expect(flagged.stage).toBe('READY');
    expect(flagged.reviewRequired).toBe(true);
    await expect(
      prisma.marketingPublication.findUniqueOrThrow({
        where: { id: stalePublication.body.id as string },
      }),
    ).resolves.toMatchObject({ status: 'REMOVED' });
    await request(app.getHttpServer())
      .post(`/marketing/publications/${stalePublication.body.id}/publish`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(409);
    expect(
      await prisma.auditLog.count({
        where: {
          entityType: 'MarketingContent',
          entityId: contentId,
          action: 'MARKETING_CONTENT_DEAL_REVIEW_REQUIRED',
        },
      }),
    ).toBe(2);
  });

  it('requires a rejection reason and preserves rejected version history', async () => {
    const content = await createContent('Rejected Creative');
    contentIds.push(content.id);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${content.id}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'CREATING' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ copyText: 'Rejected draft copy' })
      .expect(201);
    const approval = await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/submit-review`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${approval.body.id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ comment: '' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${approval.body.id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ comment: 'Not aligned with campaign direction.' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${content.id}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'READY' })
      .expect(409);
    const detail = await request(app.getHttpServer())
      .get(`/marketing/content/${content.id}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .expect(200);
    expect(detail.body.stage).toBe('IDEA');
    expect(detail.body.versions).toHaveLength(1);
    expect(detail.body.approvals[0].status).toBe('REJECTED');
    await request(app.getHttpServer())
      .patch(`/marketing/content/${content.id}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ title: 'Forbidden' })
      .expect(403);
  });

  it('rejects unsafe or incomplete private creative file metadata', async () => {
    const content = await createContent('Creative File Security');
    contentIds.push(content.id);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${content.id}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'CREATING' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        fileName: '../secret.png',
        fileType: 'image/png',
        fileSize: 100,
        storageKey: 'creative/unsafe.png',
      })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        fileName: 'unsafe.exe',
        fileType: 'application/x-msdownload',
        fileSize: 100,
        storageKey: 'creative/unsafe.exe',
      })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({
        fileName: 'incomplete.png',
        storageKey: 'creative/incomplete.png',
      })
      .expect(400);
  });

  it('uploads one private image and reuses it across content versions', async () => {
    const active = await prisma.branch.findFirst({
      where: { isActive: true },
      select: { id: true },
    });
    if (active) {
      await prisma.userBranch.create({
        data: {
          userId: creatorId,
          branchId: active.id,
          grantedById: managerId,
          isDefault: true,
        },
      });
    }
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO2tS0cAAAAASUVORK5CYII=',
      'base64',
    );
    const endpoint = '/marketing/assets';
    const first = await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${creatorToken}`)
      .attach('file', png, 'travel.png')
      .expect(201);
    assetIds.push(first.body.id as string);
    expect(first.body).toMatchObject({
      reused: false,
      mimeType: 'image/png',
      width: 1,
      height: 1,
    });
    const again = await request(app.getHttpServer())
      .post(endpoint)
      .set('Authorization', `Bearer ${creatorToken}`)
      .attach('file', png, 'travel.png')
      .expect(201);
    expect(again.body).toMatchObject({ id: first.body.id, reused: true });
    await request(app.getHttpServer())
      .get(`${endpoint}/${first.body.id}/file`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(403);
    const fetched = await request(app.getHttpServer())
      .get(`${endpoint}/${first.body.id}/file`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .expect(200);
    expect(Buffer.from(fetched.body as Buffer).equals(png)).toBe(true);
    for (const title of ['Media A', 'Media B']) {
      const content = await createContent(title);
      contentIds.push(content.id);
      await request(app.getHttpServer())
        .patch(`/marketing/content/${content.id}/stage`)
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({ stage: 'CREATING' })
        .expect(200);
      const version = await request(app.getHttpServer())
        .post(`/marketing/content/${content.id}/versions`)
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({ assetId: first.body.id, caption: title })
        .expect(201);
      expect(version.body.assetId).toBe(first.body.id);
    }
    expect(
      await prisma.marketingAsset.count({
        where: { id: first.body.id as string },
      }),
    ).toBe(1);
  });

  it('processes independent mock destinations without duplicate publication', async () => {
    const previous = process.env.MARKETING_MOCK_PUBLISHING;
    process.env.MARKETING_MOCK_PUBLISHING = 'true';
    try {
      const content = await createContent('Mock campaign content');
      contentIds.push(content.id);
      await request(app.getHttpServer())
        .patch(`/marketing/content/${content.id}/stage`)
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({ stage: 'CREATING' })
        .expect(200);
      await request(app.getHttpServer())
        .post(`/marketing/content/${content.id}/versions`)
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({
          caption: 'Mock only',
          selectedChannels: ['FACEBOOK', 'INSTAGRAM'],
          facebookCaption: 'Facebook mock copy',
          instagramCaption: 'Instagram mock copy',
        })
        .expect(201);
      const approval = await request(app.getHttpServer())
        .post(`/marketing/content/${content.id}/submit-review`)
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({})
        .expect(201);
      await request(app.getHttpServer())
        .post(`/marketing/approvals/${approval.body.id}/approve`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({})
        .expect(201);
      const version = await prisma.marketingContentVersion.findFirstOrThrow({
        where: { contentId: content.id },
      });
      expect(version).toMatchObject({
        selectedChannels: ['FACEBOOK', 'INSTAGRAM'],
        facebookCaption: 'Facebook mock copy',
        instagramCaption: 'Instagram mock copy',
      });
      await request(app.getHttpServer())
        .post(`/marketing/content/${content.id}/publications`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ channel: 'WEBSITE', scheduledAt: future(1) })
        .expect(409);
      const createMock = async (channel: string, mockScenario: string) => {
        const response = await request(app.getHttpServer())
          .post(`/marketing/content/${content.id}/publications`)
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ channel, scheduledAt: future(1), mode: 'MOCK', mockScenario })
          .expect(201);
        publicationIds.push(response.body.id as string);
        return response.body.id as string;
      };
      const facebookId = await createMock('FACEBOOK', 'SUCCESS');
      const instagramId = await createMock('INSTAGRAM', 'RATE_LIMIT');
      await request(app.getHttpServer())
        .post(`/marketing/publications/${facebookId}/mock-run`)
        .set('Authorization', `Bearer ${salesToken}`)
        .send({})
        .expect(403);
      await request(app.getHttpServer())
        .post(`/marketing/publications/${facebookId}/mock-run`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({})
        .expect(201)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            mode: 'MOCK',
            status: 'PUBLISHED',
            attemptCount: 1,
          }),
        );
      await request(app.getHttpServer())
        .post(`/marketing/publications/${facebookId}/mock-run`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({})
        .expect(409);
      await prisma.marketingPublication.update({
        where: { id: instagramId },
        data: { scheduledAt: new Date(Date.now() - 60_000) },
      });
      await app.get(ContentService).runDueMockPublications();
      expect(
        await prisma.marketingPublication.findUniqueOrThrow({
          where: { id: instagramId },
        }),
      ).toMatchObject({
        status: 'FAILED',
        lastError: 'RATE_LIMIT',
        attemptCount: 1,
      });
      await request(app.getHttpServer())
        .post(`/marketing/publications/${instagramId}/mock-run`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ scenario: 'SUCCESS' })
        .expect(201)
        .expect(({ body }) =>
          expect(body).toMatchObject({ status: 'PUBLISHED', attemptCount: 2 }),
        );
      expect(
        await prisma.marketingPublication.findUniqueOrThrow({
          where: { id: facebookId },
        }),
      ).toMatchObject({ status: 'PUBLISHED', attemptCount: 1 });
    } finally {
      if (previous === undefined) delete process.env.MARKETING_MOCK_PUBLISHING;
      else process.env.MARKETING_MOCK_PUBLISHING = previous;
    }
  });

  it('invalidates approval and cancels schedules after material creative edits', async () => {
    const content = await createContent('Approved offer title');
    contentIds.push(content.id);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${content.id}/stage`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ stage: 'CREATING' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/versions`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ caption: 'Offer caption' })
      .expect(201);
    const approval = await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/submit-review`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${approval.body.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    const scheduled = await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'FACEBOOK', scheduledAt: future(2) })
      .expect(201);
    publicationIds.push(scheduled.body.id as string);
    await request(app.getHttpServer())
      .patch(`/marketing/content/${content.id}`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ title: 'Revised offer title' })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ stage: 'CREATING', reviewRequired: true }),
      );
    expect(
      await prisma.marketingPublication.findUniqueOrThrow({
        where: { id: scheduled.body.id as string },
      }),
    ).toMatchObject({ status: 'REMOVED' });
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: future(2) })
      .expect(409);
    const renewed = await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/submit-review`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/approvals/${renewed.body.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post(`/marketing/content/${content.id}/publications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ channel: 'INSTAGRAM', scheduledAt: future(2) })
      .expect(201)
      .then(({ body }) => publicationIds.push(body.id as string));
  });

  async function createDeal() {
    return (
      await request(app.getHttpServer())
        .post('/marketing/deals')
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({
          title: 'Dubai Creative Deal',
          destination: 'Dubai',
          departureLocation: 'London',
          travelStartDate: future(30).slice(0, 10),
          travelEndDate: future(37).slice(0, 10),
          price: 699,
          currency: 'GBP',
          baggage: '23kg',
          keyTerms: 'Subject to availability.',
          expiryAt: future(20),
        })
        .expect(201)
    ).body;
  }
  async function createCampaign(name: string) {
    return (
      await request(app.getHttpServer())
        .post('/marketing/campaigns')
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({
          name,
          objective: 'Promote Dubai offer',
          ownerUserId: creatorId,
          dealId,
        })
        .expect(201)
    ).body;
  }
  async function createContent(title: string) {
    return (
      await request(app.getHttpServer())
        .post('/marketing/content')
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({
          title,
          description: 'Creative workflow test',
          contentType: 'REEL',
          campaignId,
          dealId,
          assignedUserId: creatorId,
          deadline: future(5).slice(0, 10),
          priority: 'HIGH',
        })
        .expect(201)
    ).body;
  }

  afterAll(async () => {
    if (prisma) {
      await prisma.notification.deleteMany({
        where: {
          OR: [
            { userId: { in: userIds } },
            { entityId: { in: [...contentIds, ...dealIds] } },
          ],
        },
      });
      await prisma.integrationEvent.deleteMany({
        where: { internalEntityId: { in: dealIds } },
      });
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            { entityType: 'MarketingContent', entityId: { in: contentIds } },
            { entityType: 'MarketingDeal', entityId: { in: dealIds } },
            {
              entityType: 'MarketingCampaign',
              entityId: { in: campaignIds },
            },
            {
              entityType: 'MarketingPublication',
              entityId: { in: publicationIds },
            },
            { entityType: 'MarketingAsset', entityId: { in: assetIds } },
          ],
        },
      });
      await prisma.marketingAttribution.deleteMany({
        where: { id: { in: attributionIds } },
      });
      await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
      await prisma.saleSubmission.deleteMany({
        where: { id: { in: saleIds } },
      });
      await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
      await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
      await prisma.marketingContentComment.deleteMany({
        where: { contentId: { in: contentIds } },
      });
      await prisma.marketingPublication.deleteMany({
        where: { contentId: { in: contentIds } },
      });
      await prisma.marketingContentApproval.deleteMany({
        where: { contentId: { in: contentIds } },
      });
      await prisma.marketingContent.updateMany({
        where: { id: { in: contentIds } },
        data: { currentVersionId: null },
      });
      await prisma.marketingContentVersion.deleteMany({
        where: { contentId: { in: contentIds } },
      });
      await prisma.marketingAsset.deleteMany({
        where: { id: { in: assetIds } },
      });
      await prisma.marketingContent.deleteMany({
        where: { id: { in: contentIds } },
      });
      await prisma.marketingCampaign.deleteMany({
        where: { id: { in: campaignIds } },
      });
      await prisma.marketingDeal.deleteMany({ where: { id: { in: dealIds } } });
      await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userBranch.deleteMany({
        where: { userId: { in: userIds } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.rolePermission.deleteMany({
        where: { roleId: { in: roleIds } },
      });
      await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.$disconnect();
    }
    if (app) await app.close();
  });
});
function future(days: number) {
  return new Date(Date.now() + days * 86400000).toISOString();
}

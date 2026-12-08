import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
}

interface IdBody {
  id: string;
}

interface FinalizedReplyBody {
  status: string;
  version: number;
  snapshot: {
    sectionB: Record<string, string>;
    sectionC: Record<string, string>;
    sectionF: unknown[];
  };
}

describe('Batch 03 corrective workflow (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let salesToken: string;
  let opsOneToken: string;
  let opsTwoToken: string;
  let managerToken: string;
  let salesUserId: string;
  let opsOneId: string;
  let opsTwoId: string;
  let managerId: string;
  let customerId: string;
  let leadId: string;
  let saleId: string;
  let bookingId: string;
  let supplierId: string;
  let bookingSupplierId: string;
  let passengerPaymentId: string;
  let replyId: string;
  let schemeId: string;
  let previousActiveSchemeId: string | null = null;

  const suffix = Date.now();
  const password = 'Batch03Correction123!';
  const roleNames = [
    `B03_SALES_${suffix}`,
    `B03_OPS_${suffix}`,
    `B03_MANAGER_${suffix}`,
  ];
  const bookingIds: string[] = [];
  const saleIds: string[] = [];
  const leadIds: string[] = [];
  const customerIds: string[] = [];

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);

    const salesCodes = ['sale.view_own', 'booking.view', 'admin.pc_reply.view'];
    const opsCodes = [
      'admin.sale_queue.view',
      'admin.sale.claim',
      'admin.sale.accept',
      'booking.operations.complete',
    ];
    const managerCodes = [
      ...opsCodes,
      'admin.sale.reassign',
      'booking.view',
      'booking.view_all',
      'booking.create',
      'booking.create_manual',
      'booking.folder.allocate',
      'booking.folder.settings.manage',
      'booking.status.manage',
      'booking.checklist.configure',
      'booking.manage_documents',
      'admin.pc_reply.view',
      'admin.pc_reply.edit',
      'admin.pc_reply.finalize',
      'finance.view',
    ];
    const allCodes = [
      ...new Set([...salesCodes, ...opsCodes, ...managerCodes]),
    ];
    const permissions = await prisma.permission.findMany({
      where: { code: { in: allCodes } },
    });
    expect(permissions).toHaveLength(allCodes.length);
    const createRole = (name: string, codes: string[]) =>
      prisma.role.create({
        data: {
          name,
          permissions: {
            create: permissions
              .filter((permission) => codes.includes(permission.code))
              .map((permission) => ({ permissionId: permission.id })),
          },
        },
      });
    const [salesRole, opsRole, managerRole] = await Promise.all([
      createRole(roleNames[0], salesCodes),
      createRole(roleNames[1], opsCodes),
      createRole(roleNames[2], managerCodes),
    ]);
    const [salesDepartment, operationsDepartment] = await Promise.all([
      prisma.department.findUniqueOrThrow({ where: { name: 'Sales' } }),
      prisma.department.findUniqueOrThrow({
        where: { name: 'Administration / Operations' },
      }),
    ]);
    const passwordHash = await bcrypt.hash(password, 4);
    const [sales, opsOne, opsTwo, manager] = await Promise.all([
      prisma.user.create({
        data: {
          email: `b03-sales-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch03',
          lastName: 'Sales',
          departmentId: salesDepartment.id,
          roles: { create: { roleId: salesRole.id } },
        },
      }),
      prisma.user.create({
        data: {
          email: `b03-ops-one-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch03',
          lastName: 'OpsOne',
          departmentId: operationsDepartment.id,
          roles: { create: { roleId: opsRole.id } },
        },
      }),
      prisma.user.create({
        data: {
          email: `b03-ops-two-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch03',
          lastName: 'OpsTwo',
          departmentId: operationsDepartment.id,
          roles: { create: { roleId: opsRole.id } },
        },
      }),
      prisma.user.create({
        data: {
          email: `b03-manager-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch03',
          lastName: 'Manager',
          departmentId: operationsDepartment.id,
          roles: { create: { roleId: managerRole.id } },
        },
      }),
    ]);
    salesUserId = sales.id;
    opsOneId = opsOne.id;
    opsTwoId = opsTwo.id;
    managerId = manager.id;

    const login = async (email: string) =>
      (
        await request(app.getHttpServer())
          .post('/auth/login')
          .send({ email, password })
          .expect(200)
      ).body as LoginBody;
    [salesToken, opsOneToken, opsTwoToken, managerToken] = await Promise.all([
      login(sales.email),
      login(opsOne.email),
      login(opsTwo.email),
      login(manager.email),
    ]).then((responses) => responses.map((response) => response.accessToken));

    const customer = await prisma.customer.create({
      data: {
        firstName: 'Approved',
        lastName: 'Fixture',
        email: `b03-customer-${suffix}@example.com`,
        createdById: sales.id,
        updatedById: sales.id,
      },
    });
    customerId = customer.id;
    customerIds.push(customer.id);
    const lead = await prisma.lead.create({
      data: {
        customerId: customer.id,
        assignedUserId: sales.id,
        status: 'SALE_MADE',
        source: 'Facebook',
        destination: 'London',
        travelDate: new Date('2027-03-01T00:00:00.000Z'),
        createdById: sales.id,
      },
    });
    leadId = lead.id;
    leadIds.push(lead.id);
    const sale = await prisma.saleSubmission.create({
      data: {
        leadId: lead.id,
        customerId: customer.id,
        submittedByUserId: sales.id,
        destination: 'London',
        travelStartDate: new Date('2027-03-01T00:00:00.000Z'),
        travelEndDate: new Date('2027-03-08T00:00:00.000Z'),
        sellingPrice: '960.00',
        currency: 'GBP',
        paymentType: 'FULL_PAYMENT',
        status: 'SUBMITTED_TO_ADMIN',
        submittedAt: new Date(),
      },
    });
    saleId = sale.id;
    saleIds.push(sale.id);

    const previousActiveScheme = await prisma.folderNumberScheme.findFirst({
      where: { isActive: true },
      select: { id: true },
    });
    previousActiveSchemeId = previousActiveScheme?.id ?? null;
    await prisma.folderNumberScheme.updateMany({
      where: { isActive: true },
      data: { isActive: false },
    });
    const scheme = await prisma.folderNumberScheme.create({
      data: {
        name: `Batch03 approved fixture ${suffix}`,
        prefix: '',
        padding: 5,
        startNumber: 3606,
        nextNumber: 3606,
        maxNumber: 99999,
        isActive: true,
        notes: 'Disposable Batch 03 verification only.',
        createdById: manager.id,
      },
    });
    schemeId = scheme.id;
  });

  afterAll(async () => {
    const userIds = [salesUserId, opsOneId, opsTwoId, managerId].filter(
      Boolean,
    );
    await prisma.notification.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { entityId: { in: bookingIds } }],
      },
    });
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: userIds } },
    });
    await prisma.leadActivity.deleteMany({
      where: { leadId: { in: leadIds } },
    });
    await prisma.bookingDocument.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.adminPcReply.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.bookingChecklistHistory.deleteMany({
      where: { checklistItem: { bookingId: { in: bookingIds } } },
    });
    await prisma.bookingChecklistItem.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.passengerPayment.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.supplierPayment.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.bookingFinance.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.bookingSupplier.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.folderNumberAllocation.deleteMany({
      where: { schemeId },
    });
    await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
    if (supplierId)
      await prisma.supplier.deleteMany({ where: { id: supplierId } });
    await prisma.saleSubmission.deleteMany({ where: { id: { in: saleIds } } });
    await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    if (schemeId)
      await prisma.folderNumberScheme.deleteMany({ where: { id: schemeId } });
    if (previousActiveSchemeId) {
      await prisma.folderNumberScheme.update({
        where: { id: previousActiveSchemeId },
        data: { isActive: true },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.role.deleteMany({ where: { name: { in: roleNames } } });
    await app.close();
  });

  it('allows exactly one concurrent Admin claim and rejects Sales', async () => {
    const responses = await Promise.all([
      request(app.getHttpServer())
        .post(`/admin/sales-queue/${saleId}/claim`)
        .set('Authorization', `Bearer ${opsOneToken}`),
      request(app.getHttpServer())
        .post(`/admin/sales-queue/${saleId}/claim`)
        .set('Authorization', `Bearer ${opsTwoToken}`),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const sale = await prisma.saleSubmission.findUniqueOrThrow({
      where: { id: saleId },
    });
    expect([opsOneId, opsTwoId]).toContain(sale.adminOwnerId);
    expect(sale.adminClaimedAt).not.toBeNull();
    const ownerToken =
      sale.adminOwnerId === opsOneId ? opsOneToken : opsTwoToken;
    const losingToken =
      sale.adminOwnerId === opsOneId ? opsTwoToken : opsOneToken;
    await request(app.getHttpServer())
      .post(`/admin/sales-queue/${saleId}/claim`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/admin/sales-queue/${saleId}/claim`)
      .set('Authorization', `Bearer ${losingToken}`)
      .expect(409);
    await request(app.getHttpServer())
      .post(`/admin/sales-queue/${saleId}/claim`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(403);
  });

  it('supports audited Manager reassignment and assigned-owner acceptance', async () => {
    const current = await prisma.saleSubmission.findUniqueOrThrow({
      where: { id: saleId },
    });
    const targetId = current.adminOwnerId === opsOneId ? opsTwoId : opsOneId;
    const targetToken = targetId === opsOneId ? opsOneToken : opsTwoToken;
    await request(app.getHttpServer())
      .post(`/admin/sales-queue/${saleId}/reassign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ newAdminOwnerId: targetId, reason: 'Workload balancing' })
      .expect(201);
    await expect(
      prisma.leadActivity.count({
        where: { leadId, type: 'SALE_REASSIGNED_BY_ADMIN' },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.auditLog.count({
        where: { entityId: saleId, action: 'SALE_REASSIGNED_BY_ADMIN' },
      }),
    ).resolves.toBe(1);
    await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/accept`)
      .set(
        'Authorization',
        `Bearer ${targetId === opsOneId ? opsTwoToken : opsOneToken}`,
      )
      .expect(403);
    await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/accept`)
      .set('Authorization', `Bearer ${targetToken}`)
      .expect(201);
  });

  it('allocates a leading-zero folder atomically and rejects equivalent duplicates', async () => {
    const response = await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/create-booking`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    bookingId = (response.body as IdBody).id;
    bookingIds.push(bookingId);
    expect(response.body).toMatchObject({ folderNumber: '03606' });

    const manualPayload = {
      customerId,
      folderNumber: '3606',
      schemeId,
      source: 'MANUAL',
      destination: 'London',
      travelStartDate: '2027-03-01',
      sellingPrice: '960.00',
      currency: 'GBP',
      salesAdvisorId: salesUserId,
      operationsOwnerId: opsOneId,
      reason: 'Duplicate canonical verification',
    };
    await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(manualPayload)
      .expect(409);
    await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...manualPayload, folderNumber: '03606' })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/create-booking`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
    await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${salesToken}`)
      .send(manualPayload)
      .expect(403);
  });

  it('builds the approved financial fixture and protects evidence', async () => {
    const supplier = await prisma.supplier.create({
      data: { name: `Batch03 Supplier ${suffix}`, supplierType: 'AIRLINE' },
    });
    supplierId = supplier.id;
    const bookingSupplier = await prisma.bookingSupplier.create({
      data: {
        bookingId,
        supplierId: supplier.id,
        category: 'INTERNATIONAL_FLIGHT',
        description: 'Return flight',
        serviceType: 'Flight',
        supplierReference: 'SUP-03606',
        supplierCost: '936.78',
        currency: 'GBP',
        status: 'BOOKED_PAID',
      },
    });
    bookingSupplierId = bookingSupplier.id;
    await prisma.bookingFinance.create({
      data: {
        bookingId,
        sellingPrice: '960.00',
        supplierCost: '936.78',
        expectedRevenue: '960.00',
        expectedProfit: '23.22',
        totalProfit: '23.22',
        surcharge: '0.00',
        adminProfit: '0.00',
        currency: 'GBP',
      },
    });
    const passengerPayment = await prisma.passengerPayment.create({
      data: {
        bookingId,
        amount: '960.00',
        currency: 'GBP',
        baseAmount: '960.00',
        baseCurrency: 'GBP',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'IN-03606',
        paymentDate: new Date('2026-11-28T00:00:00.000Z'),
        status: 'VERIFIED',
        recordedById: managerId,
        verifiedById: managerId,
        verifiedAt: new Date(),
      },
    });
    passengerPaymentId = passengerPayment.id;
    await prisma.supplierPayment.create({
      data: {
        bookingId,
        bookingSupplierId,
        amount: '936.78',
        currency: 'GBP',
        baseAmount: '936.78',
        baseCurrency: 'GBP',
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: 'OUT-03606',
        paymentDate: new Date('2026-11-28T00:00:00.000Z'),
        status: 'VERIFIED',
        recordedById: managerId,
        verifiedById: managerId,
        verifiedAt: new Date(),
      },
    });
    const upload = await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/document-files`)
      .set('Authorization', `Bearer ${managerToken}`)
      .field('category', 'PAYMENT_EVIDENCE')
      .field('passengerPaymentId', passengerPaymentId)
      .attach('file', Buffer.from('%PDF-1.4\n%%EOF'), {
        filename: 'payment-evidence.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    const documentId = (upload.body as IdBody).id;
    await request(app.getHttpServer())
      .get(`/bookings/${bookingId}/documents/${documentId}/download`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/bookings/${bookingId}/documents/${documentId}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
  });

  it('enforces all 11 checklist items before immutable finalization', async () => {
    const draft = await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/admin-pc-replies`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ notes: 'Approved synthetic fixture' })
      .expect(201);
    replyId = (draft.body as IdBody).id;
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/admin-pc-replies/${replyId}/review`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/admin-pc-replies/${replyId}/finalize`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);

    const checklist = [
      'PAX_NAMES',
      'FLIGHT_DETAILS',
      'CANCELLATION_COST',
      'BAGGAGE_ALLOWANCE',
      'SPECIAL_REQUESTS_FLIGHT',
      'HOTELS',
      'SPECIAL_REQUESTS_HOTEL',
      'TRANSFERS',
      'TOURS',
      'SNIPS',
      'CALCULATIONS',
    ];
    for (const itemType of checklist) {
      await request(app.getHttpServer())
        .post(`/bookings/${bookingId}/checklist`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ itemType, state: 'CHECKED', isRequired: true })
        .expect(201);
    }
    const finalized = await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/admin-pc-replies/${replyId}/finalize`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    const finalizedBody = finalized.body as FinalizedReplyBody;
    expect(finalizedBody).toMatchObject({ status: 'FINALIZED', version: 1 });
    expect(finalizedBody.snapshot.sectionB).toMatchObject({
      revenue: '960.00',
      surcharge: '0.00',
      costOfSale: '936.78',
      totalProfit: '23.22',
      adminProfit: '0.00',
    });
    expect(finalizedBody.snapshot.sectionC).toMatchObject({
      amountReceived: '960.00',
      balance: '0.00',
    });
    expect(finalizedBody.snapshot.sectionF).toHaveLength(11);
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/admin-pc-replies/${replyId}/finalize`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
    await request(app.getHttpServer())
      .patch(`/bookings/${bookingId}/admin-pc-replies/${replyId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ notes: 'Attempted overwrite' })
      .expect(409);
    const salesView = await request(app.getHttpServer())
      .get(`/bookings/${bookingId}/admin-pc-replies`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(200);
    expect(salesView.body).toHaveLength(1);
    await expect(
      prisma.notification.count({
        where: {
          userId: salesUserId,
          entityId: bookingId,
          type: 'ADMIN_PC_REPLY_FINALIZED',
        },
      }),
    ).resolves.toBe(1);

    const revision = await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/admin-pc-replies/${replyId}/revise`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Supplier reference corrected' })
      .expect(201);
    expect(revision.body).toMatchObject({ status: 'DRAFT', version: 2 });
    const original = await prisma.adminPcReply.findUniqueOrThrow({
      where: { id: replyId },
    });
    expect(original.status).toBe('FINALIZED');
    expect(original.finalizedAt).not.toBeNull();
  });

  it('rejects reverse and historical canonical collisions without an active scheme', async () => {
    await request(app.getHttpServer())
      .patch(`/bookings/folder-number-schemes/${schemeId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ isActive: false })
      .expect(200);
    const payload = {
      customerId,
      source: 'HISTORICAL',
      destination: 'Historical London',
      travelStartDate: '2027-04-01',
      sellingPrice: '100.00',
      currency: 'GBP',
      salesAdvisorId: salesUserId,
      operationsOwnerId: opsOneId,
      reason: 'Approved historical import verification',
    };
    const first = await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...payload, folderNumber: '3609' })
      .expect(201);
    bookingIds.push((first.body as IdBody).id);
    expect(first.body).toMatchObject({
      folderNumber: '3609',
      folderSource: 'HISTORICAL',
    });
    await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...payload, folderNumber: '03609' })
      .expect(409);

    const leadingZero = await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...payload, folderNumber: '00099' })
      .expect(201);
    bookingIds.push((leadingZero.body as IdBody).id);
    expect(leadingZero.body).toMatchObject({ folderNumber: '00099' });
    await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...payload, folderNumber: '00099' })
      .expect(409);
    await request(app.getHttpServer())
      .post('/bookings/manual')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload)
      .expect(409);
  });
});

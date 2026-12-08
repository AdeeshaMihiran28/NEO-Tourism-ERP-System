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

interface ImportBody {
  id: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  reviewRows: number;
  importedRows: number;
  status: string;
  rows: Array<{ id: string; status: string }>;
}

describe('Batch 08 historical import and branches (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let managerToken: string;
  let importerToken: string;
  let approverToken: string;
  let outsiderToken: string;
  let managerId: string;
  let importerId: string;
  let approverId: string;
  let outsiderId: string;
  let customerId: string;
  let branchId: string;
  const suffix = Date.now();
  const password = 'Batch08History123!';
  const roleNames = [
    `B08_MANAGER_${suffix}`,
    `B08_IMPORTER_${suffix}`,
    `B08_APPROVER_${suffix}`,
    `B08_OUTSIDER_${suffix}`,
  ];
  const userIds: string[] = [];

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

    const codes = [
      'historical_import.view',
      'historical_import.create',
      'historical_import.approve',
      'historical_import.execute',
      'historical_import.source.download',
      'branch.view',
      'branch.view_all',
      'branch.manage',
      'branch.assign',
    ];
    for (const code of codes) {
      await prisma.permission.upsert({
        where: { code },
        create: { code },
        update: {},
      });
    }
    const permissions = await prisma.permission.findMany({
      where: { code: { in: codes } },
    });
    const createRole = (name: string, roleCodes: string[]) =>
      prisma.role.create({
        data: {
          name,
          permissions: {
            create: permissions
              .filter(({ code }) => roleCodes.includes(code))
              .map(({ id }) => ({ permissionId: id })),
          },
        },
      });
    const [managerRole, importerRole, approverRole, outsiderRole] =
      await Promise.all([
        createRole(roleNames[0], [
          'branch.view',
          'branch.view_all',
          'branch.manage',
          'branch.assign',
        ]),
        createRole(roleNames[1], [
          'branch.view',
          'historical_import.view',
          'historical_import.create',
          'historical_import.approve',
          'historical_import.execute',
          'historical_import.source.download',
        ]),
        createRole(roleNames[2], [
          'branch.view',
          'historical_import.view',
          'historical_import.approve',
          'historical_import.execute',
        ]),
        createRole(roleNames[3], [
          'branch.view',
          'historical_import.view',
          'historical_import.source.download',
        ]),
      ]);
    const passwordHash = await bcrypt.hash(password, 4);
    const createUser = (
      label: string,
      roleId: string,
      firstName: string,
      lastName: string,
    ) =>
      prisma.user.create({
        data: {
          email: `b08-${label}-${suffix}@example.com`,
          passwordHash,
          firstName,
          lastName,
          roles: { create: { roleId } },
        },
      });
    const [manager, importer, approver, outsider] = await Promise.all([
      createUser('manager', managerRole.id, 'Batch08', 'Manager'),
      createUser('importer', importerRole.id, 'History', 'Importer'),
      createUser('approver', approverRole.id, 'History', 'Approver'),
      createUser('outsider', outsiderRole.id, 'History', 'Outsider'),
    ]);
    [managerId, importerId, approverId, outsiderId] = [
      manager.id,
      importer.id,
      approver.id,
      outsider.id,
    ];
    userIds.push(managerId, importerId, approverId, outsiderId);
    const login = async (email: string) =>
      (
        await request(app.getHttpServer())
          .post('/auth/login')
          .send({ email, password })
          .expect(200)
      ).body as LoginBody;
    [managerToken, importerToken, approverToken, outsiderToken] = (
      await Promise.all([
        login(manager.email),
        login(importer.email),
        login(approver.email),
        login(outsider.email),
      ])
    ).map(({ accessToken }) => accessToken);

    const branch = (
      await request(app.getHttpServer())
        .post('/branches')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          code: `B08${String(suffix).slice(-8)}`,
          name: 'Batch 08 Synthetic UK',
          countryCode: 'GB',
          timeZone: 'Europe/London',
          operationalCurrency: 'GBP',
          reportingCurrency: 'GBP',
          isActive: true,
        })
        .expect(201)
    ).body as { id: string };
    branchId = branch.id;
    for (const [userId, isDefault] of [
      [importerId, true],
      [approverId, true],
    ] as Array<[string, boolean]>) {
      await request(app.getHttpServer())
        .post(`/branches/${branchId}/users`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ userId, isDefault })
        .expect(201);
    }
    const customer = await prisma.customer.create({
      data: {
        firstName: 'Synthetic',
        lastName: 'Historical',
        email: `b08-customer-${suffix}@example.com`,
        createdById: importerId,
        updatedById: importerId,
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    if (prisma) {
      const batches = await prisma.historicalImportBatch.findMany({
        where: { branchId },
        select: { id: true },
      });
      const batchIds = batches.map(({ id }) => id);
      await prisma.historicalFinancialSummary.deleteMany({
        where: { branchId },
      });
      await prisma.historicalBookingRecord.deleteMany({ where: { branchId } });
      await prisma.historicalImportRow.deleteMany({
        where: { batchId: { in: batchIds } },
      });
      await prisma.historicalImportBatch.deleteMany({ where: { branchId } });
      await prisma.userBranch.deleteMany({ where: { branchId } });
      await prisma.customer.deleteMany({ where: { id: customerId } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
      await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      const roles = await prisma.role.findMany({
        where: { name: { in: roleNames } },
        select: { id: true },
      });
      await prisma.rolePermission.deleteMany({
        where: { roleId: { in: roles.map(({ id }) => id) } },
      });
      await prisma.role.deleteMany({ where: { name: { in: roleNames } } });
    }
    if (app) await app.close();
  });

  const fixture = (folder: string) => {
    const canonical = String(Number(folder));
    const email = `b08-customer-${suffix}@example.com`;
    return Buffer.from(
      [
        'Folder Number,Customer Name,Customer Email,Agent Name,Date of Booking,Products Booked,Currency,Recorded Revenue,Supplier Cost,Surcharge,Profit',
        `${folder},Synthetic Historical,${email},History Importer,31/12/2025,Hotels,GBP,1000,700,20,280`,
        `${canonical},Synthetic Historical,${email},History Importer,31/12/2025,Hotels,GBP,1000,700,20,280`,
        `${Number(canonical) + 1},Synthetic Historical,${email},History Importer,31/12/2025,Car Hire,GBP,500,300,10,190`,
        `${Number(canonical) + 2},Synthetic Historical,${email},History Importer,31/12/2025,Hotels,GBP,invalid,200,5,50`,
      ].join('\r\n'),
    );
  };

  const upload = async (folder: string, dryRun: boolean) =>
    (
      await request(app.getHttpServer())
        .post('/historical-imports')
        .set('Authorization', `Bearer ${importerToken}`)
        .field('branchId', branchId)
        .field('headerRow', '1')
        .field('dateOrder', 'DMY')
        .field('dryRun', String(dryRun))
        .attach('file', fixture(folder), {
          filename: `synthetic-${folder}.csv`,
          contentType: 'text/csv',
        })
        .expect(201)
    ).body as ImportBody;

  it('supports explicit branch switching and rejects a non-member', async () => {
    await request(app.getHttpServer())
      .post(`/branches/${branchId}/switch`)
      .set('Authorization', `Bearer ${importerToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/branches/${branchId}/switch`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });

  it('previews a dry run without creating operational or historical records', async () => {
    const folder = `0${String(suffix).slice(-7)}`;
    const before = await prisma.historicalBookingRecord.count({
      where: { branchId },
    });
    const body = await upload(folder, true);

    expect(body).toMatchObject({
      totalRows: 4,
      validRows: 1,
      invalidRows: 1,
      duplicateRows: 1,
      reviewRows: 1,
      importedRows: 0,
      status: 'VALIDATED',
    });
    expect(
      await prisma.historicalBookingRecord.count({ where: { branchId } }),
    ).toBe(before);
    await request(app.getHttpServer())
      .post(`/historical-imports/${body.id}/request-approval`)
      .set('Authorization', `Bearer ${importerToken}`)
      .expect(409);
  });

  it('requires separate approval, imports once, and creates no payment transactions', async () => {
    const folder = `0${String(suffix + 10).slice(-7)}`;
    const beforePassengerPayments = await prisma.passengerPayment.count();
    const beforeSupplierPayments = await prisma.supplierPayment.count();
    const body = await upload(folder, false);
    const reviewRow = body.rows.find(
      ({ status }) => status === 'REQUIRES_REVIEW',
    );
    expect(reviewRow).toBeDefined();

    const reviewed = (
      await request(app.getHttpServer())
        .post(`/historical-imports/${body.id}/rows/${reviewRow!.id}/resolve`)
        .set('Authorization', `Bearer ${approverToken}`)
        .send({ note: 'Approved as a preserved unmatched historical product.' })
        .expect(201)
    ).body as ImportBody;
    expect(reviewed).toMatchObject({ validRows: 2, reviewRows: 0 });

    await request(app.getHttpServer())
      .get(`/historical-imports/${body.id}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/historical-imports/${body.id}/request-approval`)
      .set('Authorization', `Bearer ${importerToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/historical-imports/${body.id}/approve`)
      .set('Authorization', `Bearer ${importerToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/historical-imports/${body.id}/approve`)
      .set('Authorization', `Bearer ${approverToken}`)
      .expect(201);

    const results = await Promise.all([
      request(app.getHttpServer())
        .post(`/historical-imports/${body.id}/execute`)
        .set('Authorization', `Bearer ${approverToken}`),
      request(app.getHttpServer())
        .post(`/historical-imports/${body.id}/execute`)
        .set('Authorization', `Bearer ${approverToken}`),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const successful = results.find(({ status }) => status === 201)?.body as
      ImportBody | undefined;
    expect(successful?.importedRows).toBe(2);
    expect(
      await prisma.historicalBookingRecord.count({ where: { branchId } }),
    ).toBeGreaterThanOrEqual(2);
    const record = await prisma.historicalBookingRecord.findFirstOrThrow({
      where: { branchId, folderNumber: folder },
      include: { financialSummary: true },
    });
    expect(record.folderNumberCanonical).toBe(String(Number(folder)));
    expect(record.customerId).toBe(customerId);
    expect(record.financialSummary?.recordedRevenue.toFixed(2)).toBe('1000.00');
    expect(record.financialSummary?.calculatedProfit?.toFixed(2)).toBe(
      '280.00',
    );
    expect(await prisma.passengerPayment.count()).toBe(beforePassengerPayments);
    expect(await prisma.supplierPayment.count()).toBe(beforeSupplierPayments);

    const repeated = await upload(folder, false);
    expect(repeated.validRows).toBe(0);
    expect(
      repeated.rows.some(({ status }) => status === 'EXISTING_MATCH'),
    ).toBe(true);
  });
});

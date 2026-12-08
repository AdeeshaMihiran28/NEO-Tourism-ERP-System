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

interface CreateImportBody {
  duplicate: boolean;
  import: {
    id: string;
    parserAdapter: string;
    status: string;
    extraction: { tickets: unknown[]; itinerary: { segments: unknown[] } };
    attachments: Array<{ id: string }>;
    candidates: Array<{ bookingId: string; score: number }>;
  };
}

describe('Batch 05 supplier imports (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let operationsToken: string;
  let outsiderToken: string;
  let operationsUserId: string;
  let outsiderUserId: string;
  let customerId: string;
  let leadId: string;
  let saleId: string;
  let saleProductId: string;
  let bookingId: string;
  let bookingSupplierId: string;
  let supplierId: string;
  let passengerId: string;
  let importId: string;

  const suffix = Date.now();
  const password = 'Batch05Supplier123!';
  const roleNames = [`B05_OPERATIONS_${suffix}`, `B05_OUTSIDER_${suffix}`];

  const emailBody = `Brightsun Travel
Supplier Name: Brightsun
Supplier Account Code: SYNTHETIC-ACCOUNT
Supplier Booking Reference: BS-SYNTH-001
IBE Booking Reference: IBE-SYNTH-001
Airline PNR: SYNPNR
Booking Date: 2026-11-29
Supplier Amount: GBP 936.78
Passenger: MR SYNTHETIC/TRAVELLER (ADT)
E-Ticket: SYNTHETIC/TRAVELLER - 160-1234567890 CX ISSUED
Booking Status: Confirmed
Ticket Status: Issued
1.SYNTHETIC/TRAVELLER MR
2 CX 238 N 15DEC26 2 LHRHKG HK1 1200 0800 16DEC26 BAG:1PC
3 CX 919 N 16DEC26 3 HKGMNL HK1 1000 1215 16DEC26
4 CX 902 N 22DEC26 2 MNLHKG HK1 0700 0915 22DEC26
5 CX 257 N 22DEC26 2 HKGLHR HK1 1100 1700 22DEC26
Condition: Fare is subject to change until ticketed.`;

  const emlFixture = (messageKey = `batch05-${suffix}`) => {
    const pdf = Buffer.from('%PDF-1.4 synthetic e-ticket');
    return Buffer.from(
      `From: operations@brightsun.example.invalid\r\n` +
        `Message-ID: <${messageKey}@example.invalid>\r\n` +
        `Subject: Synthetic Brightsun confirmation\r\n` +
        `Content-Type: multipart/mixed; boundary="B05"\r\n\r\n` +
        `--B05\r\nContent-Type: text/plain\r\n\r\n${emailBody}\r\n` +
        `--B05\r\nContent-Type: application/pdf; name="synthetic-eticket.pdf"\r\n` +
        `Content-Disposition: attachment; filename="synthetic-eticket.pdf"\r\n` +
        `Content-Transfer-Encoding: base64\r\n\r\n${pdf.toString('base64')}\r\n` +
        `--B05--\r\n`,
    );
  };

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

    const operationsCodes = [
      'supplier_import.view',
      'supplier_import.create',
      'supplier_import.approve',
      'booking.view',
      'booking.view_all',
      'pnr.convert',
      'pnr.apply_booking',
    ];
    const outsiderCodes = ['booking.view'];
    const permissions = await prisma.permission.findMany({
      where: {
        code: { in: [...new Set([...operationsCodes, ...outsiderCodes])] },
      },
    });
    expect(permissions).toHaveLength(
      new Set([...operationsCodes, ...outsiderCodes]).size,
    );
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
    const [operationsRole, outsiderRole] = await Promise.all([
      createRole(roleNames[0], operationsCodes),
      createRole(roleNames[1], outsiderCodes),
    ]);
    const passwordHash = await bcrypt.hash(password, 4);
    const [operations, outsider] = await Promise.all([
      prisma.user.create({
        data: {
          email: `b05-operations-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch05',
          lastName: 'Operations',
          roles: { create: { roleId: operationsRole.id } },
        },
      }),
      prisma.user.create({
        data: {
          email: `b05-outsider-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch05',
          lastName: 'Outsider',
          roles: { create: { roleId: outsiderRole.id } },
        },
      }),
    ]);
    operationsUserId = operations.id;
    outsiderUserId = outsider.id;
    const login = async (email: string) =>
      (
        await request(app.getHttpServer())
          .post('/auth/login')
          .send({ email, password })
          .expect(200)
      ).body as LoginBody;
    [operationsToken, outsiderToken] = await Promise.all([
      login(operations.email),
      login(outsider.email),
    ]).then((responses) => responses.map((response) => response.accessToken));

    const customer = await prisma.customer.create({
      data: {
        firstName: 'Synthetic',
        lastName: 'Customer',
        email: `b05-customer-${suffix}@example.com`,
        createdById: operations.id,
        updatedById: operations.id,
      },
    });
    customerId = customer.id;
    const lead = await prisma.lead.create({
      data: {
        customerId: customer.id,
        assignedUserId: operations.id,
        status: 'SALE_MADE',
        destination: 'Manila',
        createdById: operations.id,
      },
    });
    leadId = lead.id;
    const sale = await prisma.saleSubmission.create({
      data: {
        leadId: lead.id,
        customerId: customer.id,
        submittedByUserId: operations.id,
        destination: 'Manila',
        travelStartDate: new Date('2026-12-15T00:00:00.000Z'),
        travelEndDate: new Date('2026-12-22T00:00:00.000Z'),
        sellingPrice: '960.00',
        estimatedCostOfSale: '900.00',
        currency: 'GBP',
        status: 'ADMIN_ACCEPTED',
        submittedAt: new Date(),
      },
    });
    saleId = sale.id;
    const saleProduct = await prisma.saleSubmissionProduct.create({
      data: {
        saleSubmissionId: sale.id,
        category: 'INTERNATIONAL_FLIGHT',
        description: 'Original Sales itinerary',
        pnrText: 'ORIGINAL SALES PNR',
        sellingPrice: '960.00',
        estimatedSupplierCost: '900.00',
        currency: 'GBP',
      },
    });
    saleProductId = saleProduct.id;
    const supplier = await prisma.supplier.create({
      data: { name: 'Brightsun', supplierType: 'AIRLINE' },
    });
    supplierId = supplier.id;
    const booking = await prisma.booking.create({
      data: {
        folderNumber: `03606-B05-${suffix}`,
        folderNumberCanonical: `03606B05${suffix}`,
        customerId: customer.id,
        leadId: lead.id,
        saleSubmissionId: sale.id,
        salesAdvisorId: operations.id,
        operationsOwnerId: operations.id,
        destination: 'Manila',
        travelStartDate: new Date('2026-12-15T00:00:00.000Z'),
        travelEndDate: new Date('2026-12-22T00:00:00.000Z'),
        sellingPrice: '960.00',
        supplierCost: '800.00',
        currency: 'GBP',
        createdById: operations.id,
      },
    });
    bookingId = booking.id;
    const passenger = await prisma.passenger.create({
      data: {
        bookingId: booking.id,
        title: 'MR',
        firstName: 'TRAVELLER',
        lastName: 'SYNTHETIC',
        passengerType: 'ADULT',
        isPrimaryPassenger: true,
      },
    });
    passengerId = passenger.id;
    const bookingSupplier = await prisma.bookingSupplier.create({
      data: {
        bookingId: booking.id,
        supplierId: supplier.id,
        sourceSaleProductId: saleProduct.id,
        category: 'INTERNATIONAL_FLIGHT',
        description: 'Cathay Pacific return flights',
        supplierReference: 'BS-SYNTH-001',
        serviceType: 'Flight',
        estimatedSupplierCost: '900.00',
        supplierCost: '800.00',
        sellingPrice: '960.00',
        currency: 'GBP',
      },
    });
    bookingSupplierId = bookingSupplier.id;
    await prisma.adminPcReply.create({
      data: {
        bookingId: booking.id,
        version: 1,
        status: 'DRAFT',
        snapshot: { beforeSupplierImport: true },
        preparedById: operations.id,
      },
    });
  });

  afterAll(async () => {
    const userIds = [operationsUserId, outsiderUserId].filter(Boolean);
    if (bookingId) {
      await prisma.eTicket.deleteMany({ where: { bookingId } });
      await prisma.supplierImport.deleteMany({
        where: { importedById: operationsUserId },
      });
      await prisma.pnrImport.deleteMany({ where: { bookingId } });
      await prisma.adminPcReply.deleteMany({ where: { bookingId } });
      await prisma.bookingDocument.deleteMany({ where: { bookingId } });
      await prisma.bookingReference.deleteMany({ where: { bookingId } });
      await prisma.bookingSupplier.deleteMany({ where: { bookingId } });
      await prisma.passenger.deleteMany({ where: { bookingId } });
      await prisma.booking.delete({ where: { id: bookingId } });
    }
    if (saleId) {
      await prisma.saleSubmissionProduct.deleteMany({
        where: { saleSubmissionId: saleId },
      });
      await prisma.saleSubmission.delete({ where: { id: saleId } });
    }
    if (leadId) await prisma.lead.delete({ where: { id: leadId } });
    if (customerId) await prisma.customer.delete({ where: { id: customerId } });
    if (supplierId) await prisma.supplier.delete({ where: { id: supplierId } });
    if (userIds.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
      await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    const roles = await prisma.role.findMany({
      where: { name: { in: roleNames } },
      select: { id: true },
    });
    const roleIds = roles.map((role) => role.id);
    await prisma.rolePermission.deleteMany({
      where: { roleId: { in: roleIds } },
    });
    await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
    await app.close();
  });

  it('imports, matches, reviews and applies a synthetic Brightsun EML exactly once', async () => {
    await request(app.getHttpServer())
      .post('/supplier-imports/text')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ content: emailBody, supplierId, referenceYear: 2026 })
      .expect(403);

    const createImport = (messageKey?: string) =>
      request(app.getHttpServer())
        .post('/supplier-imports/files')
        .set('Authorization', `Bearer ${operationsToken}`)
        .field('supplierId', supplierId)
        .field('referenceYear', '2026')
        .attach('files', emlFixture(messageKey), {
          filename: 'synthetic-brightsun.eml',
          contentType: 'message/rfc822',
        });
    const created = await createImport().expect(201);
    const createdBody = created.body as CreateImportBody;
    expect(createdBody.duplicate).toBe(false);
    const detail = createdBody.import;
    importId = detail.id;
    expect(detail.parserAdapter).toBe('BRIGHTSUN');
    expect(detail.extraction.tickets).toHaveLength(1);
    expect(detail.extraction.itinerary.segments).toHaveLength(4);
    expect(detail.attachments).toHaveLength(2);
    expect(detail.candidates[0]).toMatchObject({ bookingId });

    await request(app.getHttpServer())
      .get(
        `/supplier-imports/${importId}/attachments/${detail.attachments[0].id}`,
      )
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);

    const duplicate = await createImport().expect(201);
    const duplicateBody = duplicate.body as CreateImportBody;
    expect(duplicateBody.duplicate).toBe(true);
    expect(
      await prisma.supplierImport.count({
        where: { messageId: `<batch05-${suffix}@example.invalid>` },
      }),
    ).toBe(1);

    const concurrentKey = `batch05-concurrent-${suffix}`;
    const concurrent = await Promise.all([
      createImport(concurrentKey).expect(201),
      createImport(concurrentKey).expect(201),
    ]);
    expect(
      concurrent
        .map((response) => (response.body as CreateImportBody).duplicate)
        .sort(),
    ).toEqual([false, true]);
    expect(
      await prisma.supplierImport.count({
        where: { messageId: `<${concurrentKey}@example.invalid>` },
      }),
    ).toBe(1);

    await request(app.getHttpServer())
      .post(`/supplier-imports/${importId}/approve`)
      .set('Authorization', `Bearer ${operationsToken}`)
      .send({
        bookingId,
        bookingSupplierId,
        acceptedFields: [
          'SUPPLIER_REFERENCE',
          'IBE_REFERENCE',
          'AIRLINE_PNR',
          'ITINERARY',
          'REPORTED_AMOUNT',
          'TICKETS',
          'DOCUMENTS',
        ],
        ticketPassengerMatches: [
          { ticketNumber: '160-1234567890', passengerId },
        ],
        reviewNotes: 'Synthetic Batch 05 review.',
      })
      .expect(201);

    const [
      bookingSupplier,
      tickets,
      documents,
      payments,
      imported,
      draft,
      salesProduct,
    ] = await Promise.all([
      prisma.bookingSupplier.findUniqueOrThrow({
        where: { id: bookingSupplierId },
      }),
      prisma.eTicket.findMany({ where: { bookingId } }),
      prisma.bookingDocument.findMany({ where: { bookingId } }),
      prisma.supplierPayment.findMany({ where: { bookingId } }),
      prisma.supplierImport.findUniqueOrThrow({ where: { id: importId } }),
      prisma.adminPcReply.findFirstOrThrow({
        where: { bookingId, status: 'DRAFT' },
      }),
      prisma.saleSubmissionProduct.findUniqueOrThrow({
        where: { id: saleProductId },
      }),
    ]);
    expect(bookingSupplier.estimatedSupplierCost?.toString()).toBe('936.78');
    expect(bookingSupplier.supplierCost?.toString()).toBe('800');
    expect(tickets).toEqual([
      expect.objectContaining({
        ticketNumber: '160-1234567890',
        passengerId,
        saleSubmissionProductId: saleProductId,
        status: 'ISSUED',
      }),
    ]);
    expect(documents.map((document) => document.category)).toEqual(
      expect.arrayContaining(['E_TICKET', 'OTHER']),
    );
    expect(payments).toHaveLength(0);
    expect(imported.status).toBe('IMPORTED');
    expect(imported.saleSubmissionProductId).toBe(saleProductId);
    expect(salesProduct.pnrText).toBe('ORIGINAL SALES PNR');
    const snapshot = draft.snapshot as {
      sectionE: Array<{
        cost: string;
        supplierReportedAmount: string;
        supplierAmountProvisional: boolean;
      }>;
    };
    expect(snapshot.sectionE[0]).toMatchObject({
      cost: '800.00',
      supplierReportedAmount: '936.78',
      supplierAmountProvisional: true,
    });

    await request(app.getHttpServer())
      .post(`/supplier-imports/${importId}/approve`)
      .set('Authorization', `Bearer ${operationsToken}`)
      .send({
        bookingId,
        bookingSupplierId,
        acceptedFields: ['TICKETS', 'DOCUMENTS'],
        ticketPassengerMatches: [
          { ticketNumber: '160-1234567890', passengerId },
        ],
      })
      .expect(201);
    expect(await prisma.eTicket.count({ where: { bookingId } })).toBe(1);
    expect(await prisma.bookingDocument.count({ where: { bookingId } })).toBe(
      2,
    );
  });
});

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

interface PreviewBody {
  extraction: {
    pnr: string | null;
    passengers: Array<Record<string, unknown>>;
    segments: Array<Record<string, unknown>>;
  };
}

const initialPnr = `
RP/CMBNEO/ABC123
1.SMITH/JOHN MR
2 EK 653 Y 15DEC26 2 CMBDXB HK1 0350 0705 15DEC26 BAG:30KG
`;

const revisedPnr = `
RP/CMBNEO/ABC123
1.SMITH/JOHN MR
2 EK 653 Y 15DEC26 2 CMBDXB HK1 0450 0805 15DEC26 BAG:30KG
`;

const cancelledPnr = `
RP/CMBNEO/ABC123
1.SMITH/JOHN MR
2 EK 653 Y 15DEC26 2 CMBDXB XX1 0450 0805 15DEC26 BAG:30KG
`;

describe('Batch 04 PNR import workflow (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let salesToken: string;
  let operationsToken: string;
  let outsiderToken: string;
  let salesUserId: string;
  let operationsUserId: string;
  let outsiderUserId: string;
  let customerId: string;
  let leadId: string;
  let saleId: string;
  let productId: string;
  let customerPassengerId: string;
  let bookingId: string;
  let bookingSupplierId: string;
  let supplierId: string;

  const suffix = Date.now();
  const password = 'Batch04Pnr123!';
  const roleNames = [
    `B04_SALES_${suffix}`,
    `B04_OPERATIONS_${suffix}`,
    `B04_OUTSIDER_${suffix}`,
  ];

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

    const salesCodes = [
      'sale.view_own',
      'pnr.convert',
      'pnr.apply_sale',
      'booking.view',
    ];
    const operationsCodes = [
      'pnr.convert',
      'pnr.apply_booking',
      'booking.view',
      'booking.view_all',
    ];
    const outsiderCodes = ['pnr.convert', 'booking.view'];
    const allCodes = [
      ...new Set([...salesCodes, ...operationsCodes, ...outsiderCodes]),
    ];
    const permissions = await prisma.permission.findMany({
      where: { code: { in: allCodes } },
    });
    expect(permissions).toHaveLength(allCodes.length);
    const makeRole = (name: string, codes: string[]) =>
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
    const [salesRole, operationsRole, outsiderRole] = await Promise.all([
      makeRole(roleNames[0], salesCodes),
      makeRole(roleNames[1], operationsCodes),
      makeRole(roleNames[2], outsiderCodes),
    ]);
    const passwordHash = await bcrypt.hash(password, 4);
    const [sales, operations, outsider] = await Promise.all([
      prisma.user.create({
        data: {
          email: `b04-sales-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch04',
          lastName: 'Sales',
          roles: { create: { roleId: salesRole.id } },
        },
      }),
      prisma.user.create({
        data: {
          email: `b04-operations-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch04',
          lastName: 'Operations',
          roles: { create: { roleId: operationsRole.id } },
        },
      }),
      prisma.user.create({
        data: {
          email: `b04-outsider-${suffix}@example.com`,
          passwordHash,
          firstName: 'Batch04',
          lastName: 'Outsider',
          roles: { create: { roleId: outsiderRole.id } },
        },
      }),
    ]);
    salesUserId = sales.id;
    operationsUserId = operations.id;
    outsiderUserId = outsider.id;

    const login = async (email: string) =>
      (
        await request(app.getHttpServer())
          .post('/auth/login')
          .send({ email, password })
          .expect(200)
      ).body as LoginBody;
    [salesToken, operationsToken, outsiderToken] = await Promise.all([
      login(sales.email),
      login(operations.email),
      login(outsider.email),
    ]).then((responses) => responses.map((response) => response.accessToken));

    const customer = await prisma.customer.create({
      data: {
        firstName: 'John',
        lastName: 'Smith',
        email: `b04-customer-${suffix}@example.com`,
        createdById: sales.id,
        updatedById: sales.id,
      },
    });
    customerId = customer.id;
    const lead = await prisma.lead.create({
      data: {
        customerId: customer.id,
        assignedUserId: sales.id,
        status: 'GOING_TO_BOOK',
        destination: 'Dubai',
        createdById: sales.id,
      },
    });
    leadId = lead.id;
    const sale = await prisma.saleSubmission.create({
      data: {
        leadId: lead.id,
        customerId: customer.id,
        submittedByUserId: sales.id,
        status: 'DRAFT',
        sellingPrice: '900.00',
        estimatedCostOfSale: '700.00',
        currency: 'GBP',
      },
    });
    saleId = sale.id;
    const product = await prisma.saleSubmissionProduct.create({
      data: {
        saleSubmissionId: sale.id,
        category: 'INTERNATIONAL_FLIGHT',
        description: 'Manual flight product',
        sellingPrice: '900.00',
        estimatedSupplierCost: '700.00',
        currency: 'GBP',
      },
    });
    productId = product.id;
    const customerPassenger = await prisma.customerPassenger.create({
      data: {
        customerId: customer.id,
        title: 'MR',
        firstName: 'JOHN',
        lastName: 'SMITH',
        passengerType: 'ADULT',
      },
    });
    customerPassengerId = customerPassenger.id;
    await prisma.saleSubmissionPassenger.create({
      data: {
        saleSubmissionId: sale.id,
        customerPassengerId: customerPassenger.id,
        title: 'MR',
        firstName: 'JOHN',
        lastName: 'SMITH',
        passengerType: 'ADULT',
      },
    });

    const supplier = await prisma.supplier.create({
      data: {
        name: `Batch 04 Airline ${suffix}`,
        supplierType: 'AIRLINE',
      },
    });
    supplierId = supplier.id;
    const booking = await prisma.booking.create({
      data: {
        folderNumber: `B04-${suffix}`,
        folderNumberCanonical: `B04${suffix}`,
        customerId: customer.id,
        salesAdvisorId: sales.id,
        operationsOwnerId: operations.id,
        destination: 'Dubai',
        travelStartDate: new Date('2026-12-15T00:00:00.000Z'),
        travelEndDate: new Date('2026-12-15T00:00:00.000Z'),
        sellingPrice: '900.00',
        supplierCost: '700.00',
        currency: 'GBP',
        createdById: operations.id,
      },
    });
    bookingId = booking.id;
    await prisma.passenger.create({
      data: {
        bookingId: booking.id,
        customerPassengerId: customerPassenger.id,
        title: 'MR',
        firstName: 'JOHN',
        lastName: 'SMITH',
        passengerType: 'ADULT',
        isPrimaryPassenger: true,
      },
    });
    const bookingSupplier = await prisma.bookingSupplier.create({
      data: {
        bookingId: booking.id,
        supplierId: supplier.id,
        category: 'INTERNATIONAL_FLIGHT',
        description: 'CMB to DXB flight',
        serviceType: 'Flight',
        estimatedSupplierCost: '700.00',
        sellingPrice: '900.00',
        currency: 'GBP',
      },
    });
    bookingSupplierId = bookingSupplier.id;
  });

  afterAll(async () => {
    const userIds = [salesUserId, operationsUserId, outsiderUserId].filter(
      Boolean,
    );
    if (bookingId) {
      await prisma.bookingProductIssue.deleteMany({ where: { bookingId } });
      await prisma.bookingReference.deleteMany({ where: { bookingId } });
      await prisma.pnrImport.deleteMany({ where: { bookingId } });
      await prisma.bookingSupplier.deleteMany({ where: { bookingId } });
      await prisma.passenger.deleteMany({ where: { bookingId } });
      await prisma.booking.delete({ where: { id: bookingId } });
    }
    if (saleId) {
      await prisma.pnrImport.deleteMany({
        where: { saleSubmissionProductId: productId },
      });
      await prisma.saleProductPassenger.deleteMany({ where: { productId } });
      await prisma.saleProductReference.deleteMany({ where: { productId } });
      await prisma.saleSubmissionProduct.deleteMany({
        where: { saleSubmissionId: saleId },
      });
      await prisma.saleSubmissionPassenger.deleteMany({
        where: { saleSubmissionId: saleId },
      });
      await prisma.saleSubmission.delete({ where: { id: saleId } });
    }
    if (leadId) await prisma.lead.delete({ where: { id: leadId } });
    if (customerPassengerId)
      await prisma.customerPassenger.delete({
        where: { id: customerPassengerId },
      });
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

  const reviewedPayload = (rawText: string, preview: PreviewBody) => ({
    rawText,
    referenceYear: 2026,
    pnr: preview.extraction.pnr,
    passengers: preview.extraction.passengers.map((passenger) => ({
      sequence: passenger.sequence,
      title: passenger.title,
      firstName: passenger.firstName,
      middleName: passenger.middleName,
      lastName: passenger.lastName,
      passengerType: passenger.passengerType,
    })),
    segments: preview.extraction.segments.map((segment) => ({
      sequence: segment.sequence,
      marketingAirlineCode: segment.marketingAirlineCode,
      flightNumber: segment.flightNumber,
      reservationClass: segment.reservationClass,
      cabinClass: segment.cabinClass,
      departureAirportCode: segment.departureAirportCode,
      departureLocal: segment.departureLocal,
      departureTerminal: segment.departureTerminal,
      arrivalAirportCode: segment.arrivalAirportCode,
      arrivalLocal: segment.arrivalLocal,
      arrivalTerminal: segment.arrivalTerminal,
      operatingCarrierCode: segment.operatingCarrierCode,
      reservationStatus: segment.reservationStatus,
      bookedSeats: segment.bookedSeats,
      aircraft: segment.aircraft,
      baggageStatus: segment.baggageStatus,
      baggageAllowance: segment.baggageAllowance,
      handBaggage: segment.handBaggage,
      meal: segment.meal,
      additionalServices: segment.additionalServices,
    })),
  });

  it('previews, applies and deduplicates a draft Sales Payment Card PNR', async () => {
    await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/products/${productId}/pnr/preview`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ rawText: initialPnr, referenceYear: 2026 })
      .expect(403);

    const preview = (
      await request(app.getHttpServer())
        .post(`/sale-submissions/${saleId}/products/${productId}/pnr/preview`)
        .set('Authorization', `Bearer ${salesToken}`)
        .send({ rawText: initialPnr, referenceYear: 2026 })
        .expect(201)
    ).body as PreviewBody;
    expect(preview.extraction.passengers[0]).toMatchObject({
      matchStatus: 'MATCHED',
    });
    expect(preview.extraction.segments[0]).toMatchObject({
      departureAirportCode: 'CMB',
      arrivalAirportCode: 'DXB',
      durationMinutes: 285,
    });

    const payload = reviewedPayload(initialPnr, preview);
    const applied = await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/products/${productId}/pnr/apply`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send(payload)
      .expect(201);
    expect(applied.body).toMatchObject({ duplicate: false });

    const duplicate = await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/products/${productId}/pnr/apply`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send(payload)
      .expect(201);
    expect(duplicate.body).toMatchObject({ duplicate: true });
    expect(
      await prisma.pnrImport.count({
        where: { saleSubmissionProductId: productId },
      }),
    ).toBe(1);
    const product = await prisma.saleSubmissionProduct.findUniqueOrThrow({
      where: { id: productId },
      include: { passengers: true, references: true },
    });
    expect(product.pnrText).toContain('ABC123');
    expect(product.sellingPrice?.toString()).toBe('900');
    expect(product.estimatedSupplierCost?.toString()).toBe('700');
    expect(product.passengers).toHaveLength(1);
    expect(product.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'PNR', value: 'ABC123' }),
      ]),
    );

    await prisma.saleSubmission.update({
      where: { id: saleId },
      data: { status: 'SUBMITTED_TO_ADMIN', submittedAt: new Date() },
    });
    await request(app.getHttpServer())
      .post(`/sale-submissions/${saleId}/products/${productId}/pnr/apply`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send(payload)
      .expect(409);
  });

  it('preserves booking PNR revisions, schedule changes and cancellation history', async () => {
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/pnr/preview`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ rawText: initialPnr, referenceYear: 2026, bookingSupplierId })
      .expect(403);

    const initialPreview = (
      await request(app.getHttpServer())
        .post(`/bookings/${bookingId}/pnr/preview`)
        .set('Authorization', `Bearer ${operationsToken}`)
        .send({ rawText: initialPnr, referenceYear: 2026, bookingSupplierId })
        .expect(201)
    ).body as PreviewBody;
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/pnr/apply`)
      .set('Authorization', `Bearer ${operationsToken}`)
      .send({
        ...reviewedPayload(initialPnr, initialPreview),
        bookingSupplierId,
        reviewNotes: 'Initial reviewed PNR.',
      })
      .expect(201);

    const revisedPreview = (
      await request(app.getHttpServer())
        .post(`/bookings/${bookingId}/pnr/preview`)
        .set('Authorization', `Bearer ${operationsToken}`)
        .send({ rawText: revisedPnr, referenceYear: 2026, bookingSupplierId })
        .expect(201)
    ).body as PreviewBody;
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/pnr/apply`)
      .set('Authorization', `Bearer ${operationsToken}`)
      .send({
        ...reviewedPayload(revisedPnr, revisedPreview),
        bookingSupplierId,
        reviewNotes: 'Airline moved the flight by one hour.',
      })
      .expect(201);

    const cancellationPreview = (
      await request(app.getHttpServer())
        .post(`/bookings/${bookingId}/pnr/preview`)
        .set('Authorization', `Bearer ${operationsToken}`)
        .send({ rawText: cancelledPnr, referenceYear: 2026, bookingSupplierId })
        .expect(201)
    ).body as PreviewBody;
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/pnr/apply`)
      .set('Authorization', `Bearer ${operationsToken}`)
      .send({
        ...reviewedPayload(cancelledPnr, cancellationPreview),
        bookingSupplierId,
        reviewNotes: 'Cancelled segment retained for operational review.',
      })
      .expect(201);

    const imports = await prisma.pnrImport.findMany({
      where: { bookingId },
      orderBy: { importedAt: 'asc' },
      include: { segments: true },
    });
    expect(imports).toHaveLength(3);
    expect(imports.map((item) => item.status)).toEqual([
      'SUPERSEDED',
      'SUPERSEDED',
      'APPLIED',
    ]);
    expect(imports[0].rawText).toContain('0350 0705');
    expect(imports[1].rawText).toContain('0450 0805');
    expect(imports[2].segments[0].reservationStatus).toBe('XX');
    expect(
      await prisma.bookingProductIssue.count({
        where: { bookingId, bookingSupplierId },
      }),
    ).toBe(2);
    const booking = await prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
    });
    expect(booking.status).toBe('NEW');
    expect(booking.sellingPrice.toString()).toBe('900');
    expect(booking.supplierCost?.toString()).toBe('700');

    const salesProduct = await prisma.saleSubmissionProduct.findUniqueOrThrow({
      where: { id: productId },
    });
    expect(salesProduct.pnrText).toContain('0350 0705');

    const bookingLevelPreview = (
      await request(app.getHttpServer())
        .post(`/bookings/${bookingId}/pnr/preview`)
        .set('Authorization', `Bearer ${operationsToken}`)
        .send({ rawText: initialPnr, referenceYear: 2026 })
        .expect(201)
    ).body as PreviewBody;
    await request(app.getHttpServer())
      .post(`/bookings/${bookingId}/pnr/apply`)
      .set('Authorization', `Bearer ${operationsToken}`)
      .send({
        ...reviewedPayload(initialPnr, bookingLevelPreview),
        reviewNotes: 'Independent Booking-level PNR.',
      })
      .expect(201);
    const currentImports = await prisma.pnrImport.findMany({
      where: { bookingId, isCurrent: true },
      select: { bookingSupplierId: true },
    });
    expect(currentImports).toEqual(
      expect.arrayContaining([
        { bookingSupplierId },
        { bookingSupplierId: null },
      ]),
    );
    expect(currentImports).toHaveLength(2);
  });
});

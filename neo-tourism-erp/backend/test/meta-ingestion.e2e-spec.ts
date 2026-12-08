import {
  MetaChannel,
  MetaMessageDeliveryStatus,
  MetaMessageDirection,
} from '../generated/prisma/client';
import { AuditService } from '../src/audit/audit.service';
import {
  MetaGraphClient,
  type MetaLeadDetails,
} from '../src/integrations/meta/meta-graph.client';
import { MetaIngestionService } from '../src/integrations/meta/meta-ingestion.service';
import type {
  MetaLeadWebhookEvent,
  MetaMessageWebhookEvent,
} from '../src/integrations/meta/meta-ingestion.types';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Meta ingestion storage (database integration)', () => {
  const suffix = Date.now().toString();
  const originalSystemUser = process.env.INTEGRATION_SYSTEM_USER_EMAIL;
  const getLead = jest.fn<Promise<MetaLeadDetails>, [string]>();
  let prisma: PrismaService;
  let ingestion: MetaIngestionService;
  let systemUserId: string;

  const leadEvent = (externalLeadId: string): MetaLeadWebhookEvent => ({
    kind: 'LEAD_FORM',
    eventType: 'META_LEAD_FORM',
    externalReference: externalLeadId,
    externalLeadId,
    channel: MetaChannel.FACEBOOK,
    formId: `form-${suffix}`,
    pageId: `page-${suffix}`,
  });
  const messageEvent = (
    externalMessageId: string,
    participantExternalId: string,
    sentAt: Date,
  ): MetaMessageWebhookEvent => ({
    kind: 'MESSAGE',
    eventType: 'META_MESSENGER_MESSAGE',
    externalReference: externalMessageId,
    channel: MetaChannel.MESSENGER,
    externalMessageId,
    externalConversationId: participantExternalId,
    senderExternalId: participantExternalId,
    participantExternalId,
    direction: MetaMessageDirection.INBOUND,
    text: 'Mock customer message',
    sentAt,
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const systemUser = await prisma.user.create({
      data: {
        email: `meta-system-${suffix}@test.local`,
        passwordHash: 'not-used-by-this-test',
        firstName: 'Meta',
        lastName: 'Integration',
      },
    });
    systemUserId = systemUser.id;
    process.env.INTEGRATION_SYSTEM_USER_EMAIL = systemUser.email;
    ingestion = new MetaIngestionService(
      prisma,
      { getLead } as unknown as MetaGraphClient,
      new AuditService(prisma),
    );
  });

  afterAll(async () => {
    if (originalSystemUser === undefined)
      delete process.env.INTEGRATION_SYSTEM_USER_EMAIL;
    else process.env.INTEGRATION_SYSTEM_USER_EMAIL = originalSystemUser;
    await prisma.$disconnect();
  });

  beforeEach(() => jest.clearAllMocks());

  it('creates an unassigned Pending CRM lead with original Meta details', async () => {
    const externalLeadId = `lead-create-${suffix}`;
    const sourceCreatedAt = new Date('2026-11-20T07:30:00.000Z');
    getLead.mockResolvedValue({
      externalLeadId,
      channel: MetaChannel.FACEBOOK,
      formId: `graph-form-${suffix}`,
      adId: `ad-${suffix}`,
      externalUserId: `meta-user-${suffix}`,
      createdAt: sourceCreatedAt,
      fields: {
        first_name: 'Mock',
        last_name: 'Customer',
        email: `meta-customer-${suffix}@test.local`,
        phone_number: `+9477${suffix.slice(-7)}`,
        destination: 'Paris',
      },
    });

    const result = await ingestion.process(leadEvent(externalLeadId));
    const imported = await prisma.metaLeadImport.findUniqueOrThrow({
      where: { externalLeadId },
      include: { lead: true, customer: true },
    });

    expect(result).toEqual({
      status: 'SUCCESS',
      entityType: 'Lead',
      entityId: imported.leadId,
    });
    expect(imported.lead).toMatchObject({
      assignedUserId: null,
      status: 'NEW',
      source: 'Facebook Lead Form',
      destination: 'Paris',
      receivedAt: sourceCreatedAt,
    });
    expect(imported.customer.email).toBe(`meta-customer-${suffix}@test.local`);
    expect(
      await prisma.leadActivity.count({ where: { leadId: imported.leadId } }),
    ).toBe(1);
  });

  it('links by exact contact data, never by name alone, and prevents duplicate lead IDs', async () => {
    const actor = systemUserId;
    const email = `existing-meta-${suffix}@test.local`;
    const existingCustomer = await prisma.customer.create({
      data: {
        firstName: 'Existing',
        lastName: 'Customer',
        email,
        createdById: actor,
        updatedById: actor,
      },
    });
    const externalLeadId = `lead-link-${suffix}`;
    getLead.mockResolvedValue({
      externalLeadId,
      channel: MetaChannel.FACEBOOK,
      createdAt: new Date('2026-11-20T08:00:00.000Z'),
      fields: {
        first_name: 'Different',
        last_name: 'Name',
        email,
      },
    });

    await ingestion.process(leadEvent(externalLeadId));
    await ingestion.process(leadEvent(externalLeadId));

    const imported = await prisma.metaLeadImport.findUniqueOrThrow({
      where: { externalLeadId },
    });
    expect(imported.customerId).toBe(existingCustomer.id);
    expect(
      await prisma.metaLeadImport.count({ where: { externalLeadId } }),
    ).toBe(1);
    expect(await prisma.lead.count({ where: { id: imported.leadId } })).toBe(1);
    expect(getLead).toHaveBeenCalledTimes(1);

    const sameNameCustomer = await prisma.customer.create({
      data: {
        firstName: 'Name',
        lastName: 'Only',
        createdById: actor,
        updatedById: actor,
      },
    });
    const nameOnlyLeadId = `lead-name-only-${suffix}`;
    getLead.mockResolvedValueOnce({
      externalLeadId: nameOnlyLeadId,
      channel: MetaChannel.FACEBOOK,
      createdAt: new Date('2026-11-20T08:30:00.000Z'),
      fields: { first_name: 'Name', last_name: 'Only' },
    });
    await ingestion.process(leadEvent(nameOnlyLeadId));
    const nameOnlyImport = await prisma.metaLeadImport.findUniqueOrThrow({
      where: { externalLeadId: nameOnlyLeadId },
    });
    expect(nameOnlyImport.customerId).not.toBe(sameNameCustomer.id);
  });

  it('persists and deduplicates messages with confident Customer and Lead links', async () => {
    const externalUserId = `meta-user-${suffix}`;
    const sentAt = new Date('2026-11-20T09:00:00.000Z');
    const event = messageEvent(`message-${suffix}`, externalUserId, sentAt);

    await ingestion.process(event);
    await ingestion.process(event);

    const conversation = await prisma.metaConversation.findUniqueOrThrow({
      where: {
        channel_externalConversationId: {
          channel: MetaChannel.MESSENGER,
          externalConversationId: externalUserId,
        },
      },
      include: { messages: true },
    });
    const imported = await prisma.metaLeadImport.findFirstOrThrow({
      where: { externalUserId },
    });
    expect(conversation).toMatchObject({
      customerId: imported.customerId,
      leadId: imported.leadId,
      firstMessageAt: sentAt,
      lastMessageAt: sentAt,
    });
    expect(conversation.messages).toHaveLength(1);
    expect(conversation.messages[0]).toMatchObject({
      externalMessageId: `message-${suffix}`,
      senderExternalId: externalUserId,
      direction: MetaMessageDirection.INBOUND,
      text: 'Mock customer message',
      sentAt,
    });
  });

  it('links an out-of-order conversation when the matching lead arrives later', async () => {
    const externalUserId = `out-of-order-user-${suffix}`;
    const externalLeadId = `out-of-order-lead-${suffix}`;
    await ingestion.process(
      messageEvent(
        `out-of-order-message-${suffix}`,
        externalUserId,
        new Date('2026-11-20T06:00:00.000Z'),
      ),
    );
    getLead.mockResolvedValueOnce({
      externalLeadId,
      channel: MetaChannel.FACEBOOK,
      externalUserId,
      createdAt: new Date('2026-11-20T07:00:00.000Z'),
      fields: {
        first_name: 'Out',
        last_name: 'Of Order',
        email: `out-of-order-${suffix}@test.local`,
      },
    });

    await ingestion.process(leadEvent(externalLeadId));

    const imported = await prisma.metaLeadImport.findUniqueOrThrow({
      where: { externalLeadId },
    });
    const conversation = await prisma.metaConversation.findUniqueOrThrow({
      where: {
        channel_externalConversationId: {
          channel: MetaChannel.MESSENGER,
          externalConversationId: externalUserId,
        },
      },
    });
    expect(conversation.customerId).toBe(imported.customerId);
    expect(conversation.leadId).toBe(imported.leadId);
  });

  it('reconciles an out-of-order outbound delivery receipt without duplicates', async () => {
    const externalUserId = `meta-user-${suffix}`;
    const externalMessageId = `outbound-delivery-${suffix}`;
    const deliveredAt = new Date('2026-11-20T10:00:00.000Z');
    const base: MetaMessageWebhookEvent = {
      kind: 'MESSAGE',
      eventType: 'META_MESSENGER_DELIVERY',
      externalReference: externalMessageId,
      channel: MetaChannel.MESSENGER,
      externalMessageId,
      externalConversationId: externalUserId,
      senderExternalId: 'page-1',
      participantExternalId: externalUserId,
      direction: MetaMessageDirection.OUTBOUND,
      deliveryStatus: MetaMessageDeliveryStatus.DELIVERED,
      sentAt: deliveredAt,
    };

    await ingestion.process(base);
    await ingestion.process({
      ...base,
      eventType: 'META_MESSENGER_MESSAGE',
      deliveryStatus: undefined,
      text: 'ERP reply',
      sentAt: new Date('2026-11-20T09:59:00.000Z'),
    });

    const messages = await prisma.metaMessage.findMany({
      where: { externalMessageId },
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      direction: MetaMessageDirection.OUTBOUND,
      deliveryStatus: MetaMessageDeliveryStatus.DELIVERED,
      deliveredAt,
    });
  });

  it('retains an imported ERP lead when Meta becomes unavailable', async () => {
    const imported = await prisma.metaLeadImport.findFirstOrThrow({
      where: { externalLeadId: `lead-create-${suffix}` },
    });
    getLead.mockRejectedValue(new Error('Meta lead expired'));

    await expect(
      ingestion.process(leadEvent(imported.externalLeadId)),
    ).resolves.toEqual({
      status: 'SUCCESS',
      entityType: 'Lead',
      entityId: imported.leadId,
    });
    expect(getLead).not.toHaveBeenCalled();
    expect(await prisma.lead.count({ where: { id: imported.leadId } })).toBe(1);
  });
});

import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import {
  IntegrationEventStatus,
  Prisma,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphApiError } from './meta-graph.client';
import { MetaIngestionService } from './meta-ingestion.service';
import type {
  MetaIngestionResult,
  MetaWebhookEvent,
} from './meta-ingestion.types';
import { MetaService } from './meta.service';
import { MetaWebhookService } from './meta-webhook.service';

describe('MetaWebhookService', () => {
  type CreateEventCall = {
    data: {
      eventType: string;
      externalReference: string;
      status: string;
    };
  };
  const originalEnv = { ...process.env };
  const createEvent = jest.fn<Promise<{ id: string }>, [CreateEventCall]>();
  const updateEvent = jest.fn().mockResolvedValue({ id: 'event-1' });
  const updateProvider = jest.fn().mockResolvedValue({ id: 'provider-1' });
  const findEvent = jest.fn();
  const claimExisting = jest.fn();
  const transaction = jest.fn().mockResolvedValue([]);
  const ingest = jest.fn<Promise<MetaIngestionResult>, [MetaWebhookEvent]>();
  const meta = {
    ensureProvider: jest.fn().mockResolvedValue({ id: 'provider-1' }),
  } as unknown as MetaService;
  const service = new MetaWebhookService(
    {
      integrationEvent: {
        create: createEvent,
        update: updateEvent,
        findFirstOrThrow: findEvent,
        updateMany: claimExisting,
      },
      integrationProvider: { update: updateProvider },
      $transaction: transaction,
    } as unknown as PrismaService,
    meta,
    { process: ingest } as unknown as MetaIngestionService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.META_APP_SECRET = 'test-app-secret';
    process.env.META_VERIFY_TOKEN = 'test-verify-token';
    createEvent.mockResolvedValue({ id: 'event-1' });
    ingest.mockResolvedValue({
      status: 'SUCCESS',
      entityType: 'Lead',
      entityId: 'entity-1',
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  const body = (value: unknown) => Buffer.from(JSON.stringify(value));
  const signature = (value: Buffer) =>
    `sha256=${createHmac('sha256', 'test-app-secret').update(value).digest('hex')}`;

  it('returns the verification challenge only for the configured token', () => {
    expect(
      service.verifyChallenge(
        'subscribe',
        'test-verify-token',
        'challenge-123',
      ),
    ).toBe('challenge-123');
    expect(() =>
      service.verifyChallenge('subscribe', 'wrong-token', 'challenge-123'),
    ).toThrow(ForbiddenException);
  });

  it('reports missing webhook configuration without accepting a token', () => {
    delete process.env.META_VERIFY_TOKEN;
    expect(() =>
      service.verifyChallenge(
        'subscribe',
        'test-verify-token',
        'challenge-123',
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it('rejects webhook events when the App Secret is missing', async () => {
    delete process.env.META_APP_SECRET;
    const rawBody = body({ object: 'page', entry: [] });

    await expect(
      service.receive('sha256=unused', rawBody),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('validates the signature and separates Lead Form and Messenger events', async () => {
    const rawBody = body({
      object: 'page',
      entry: [
        {
          id: 'page-1',
          time: 1_700_000_000,
          changes: [{ field: 'leadgen', value: { leadgen_id: 'lead-1' } }],
          messaging: [
            {
              sender: { id: 'sender-1' },
              recipient: { id: 'page-1' },
              message: { mid: 'message-1', text: 'Private text' },
            },
          ],
        },
      ],
    });

    await expect(service.receive(signature(rawBody), rawBody)).resolves.toEqual(
      {
        received: true,
        accepted: 2,
        duplicates: 0,
        failed: 0,
        deferred: false,
      },
    );
    expect(createEvent.mock.calls[0][0].data.eventType).toBe('META_LEAD_FORM');
    expect(createEvent.mock.calls[0][0].data.externalReference).toBe('lead-1');
    expect(createEvent.mock.calls[0][0].data.status).toBe('PENDING');
    expect(createEvent.mock.calls[1][0].data.eventType).toBe(
      'META_MESSENGER_MESSAGE',
    );
    expect(createEvent.mock.calls[1][0].data.externalReference).toBe(
      'message-1',
    );
    expect(JSON.stringify(createEvent.mock.calls)).not.toContain(
      'Private text',
    );
    expect(ingest.mock.calls[1][0]).toMatchObject({
      kind: 'MESSAGE',
      text: 'Private text',
      participantExternalId: 'sender-1',
    });
  });

  it('separates Instagram message events', async () => {
    const rawBody = body({
      object: 'instagram',
      entry: [
        {
          messaging: [
            {
              sender: { id: 'instagram-user' },
              message: { mid: 'instagram-1' },
            },
          ],
        },
      ],
    });

    await service.receive(signature(rawBody), rawBody);

    expect(createEvent.mock.calls[0][0].data.eventType).toBe(
      'META_INSTAGRAM_MESSAGE',
    );
    expect(ingest.mock.calls[0][0]).toMatchObject({
      channel: 'INSTAGRAM',
      externalReference: 'instagram-1',
    });
  });

  it('records supported delivery receipts without logging message content', async () => {
    const rawBody = body({
      object: 'page',
      entry: [
        {
          messaging: [
            {
              sender: { id: 'page-1' },
              recipient: { id: 'customer-1' },
              delivery: {
                mids: ['message-delivered'],
                watermark: 1_700_000_000,
              },
            },
          ],
        },
      ],
    });

    await service.receive(signature(rawBody), rawBody);

    expect(createEvent.mock.calls[0][0].data.eventType).toBe(
      'META_MESSENGER_DELIVERY',
    );
    expect(ingest.mock.calls[0][0]).toMatchObject({
      externalMessageId: 'message-delivered',
      participantExternalId: 'customer-1',
      deliveryStatus: 'DELIVERED',
    });
  });

  it('rejects invalid signatures before parsing or storing payloads', async () => {
    const rawBody = body({ object: 'page', entry: [] });

    await expect(
      service.receive(`sha256=${'0'.repeat(64)}`, rawBody),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('rejects malformed signed payloads', async () => {
    const rawBody = body({ object: 'page' });

    await expect(
      service.receive(signature(rawBody), rawBody),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('treats a successful repeated external event reference as a duplicate', async () => {
    const rawBody = body({
      object: 'page',
      entry: [{ messaging: [{ message: { mid: 'message-duplicate' } }] }],
    });
    createEvent.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '7.9.1',
      }),
    );
    findEvent.mockResolvedValue({
      id: 'existing-event',
      status: IntegrationEventStatus.SUCCESS,
    });

    await expect(service.receive(signature(rawBody), rawBody)).resolves.toEqual(
      {
        received: true,
        accepted: 0,
        duplicates: 1,
        failed: 0,
        deferred: false,
      },
    );
    expect(ingest).not.toHaveBeenCalled();
  });

  it('marks transient Graph API failures for a safe webhook retry', async () => {
    const rawBody = body({
      object: 'page',
      entry: [
        {
          changes: [{ field: 'leadgen', value: { leadgen_id: 'lead-retry' } }],
        },
      ],
    });
    ingest.mockRejectedValue(
      new MetaGraphApiError('Meta Graph API request failed.', true),
    );

    await expect(
      service.receive(signature(rawBody), rawBody),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});

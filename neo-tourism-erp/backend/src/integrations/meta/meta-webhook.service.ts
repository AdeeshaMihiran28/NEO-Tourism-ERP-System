import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  IntegrationEventDirection,
  IntegrationEventStatus,
  IntegrationStatus,
  MetaChannel,
  MetaMessageDirection,
  MetaMessageDeliveryStatus,
} from '../../../generated/prisma/client';
import { isUniqueConstraintError } from '../../common/prisma-errors';
import type { RequestMetadata } from '../../common/request-metadata';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphApiError } from './meta-graph.client';
import { MetaIngestionService } from './meta-ingestion.service';
import type { MetaWebhookEvent } from './meta-ingestion.types';
import { metaConfiguration } from './meta.config';
import { MetaService } from './meta.service';

type JsonObject = Record<string, unknown>;

@Injectable()
export class MetaWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly meta: MetaService,
    private readonly ingestion: MetaIngestionService,
  ) {}

  verifyChallenge(
    mode: string | undefined,
    token: string | undefined,
    challenge: string | undefined,
  ) {
    const expected = metaConfiguration().verifyToken;
    if (!expected)
      throw new ServiceUnavailableException('Meta webhook is not configured.');
    if (
      mode !== 'subscribe' ||
      !token ||
      !challenge ||
      !this.safeEqual(token, expected)
    )
      throw new ForbiddenException('Meta webhook verification failed.');
    return challenge;
  }

  async receive(
    signature: string | undefined,
    rawBody: Buffer | undefined,
    requestMetadata?: RequestMetadata,
  ) {
    const secret = metaConfiguration().appSecret;
    if (!secret)
      throw new ServiceUnavailableException('Meta webhook is not configured.');
    if (!rawBody?.length)
      throw new BadRequestException('Meta webhook body is required.');
    if (!this.validSignature(signature, rawBody, secret))
      throw new ForbiddenException('Meta webhook signature is invalid.');

    const events = this.eventsFrom(rawBody);
    const provider = await this.meta.ensureProvider();
    let accepted = 0;
    let duplicates = 0;
    let failed = 0;
    for (const event of events) {
      const integrationEvent = await this.claimEvent(provider.id, event);
      if (!integrationEvent) {
        duplicates += 1;
        continue;
      }
      try {
        const result = await this.ingestion.process(event, requestMetadata);
        await this.prisma.integrationEvent.update({
          where: { id: integrationEvent.id },
          data: {
            status:
              result.status === 'SUCCESS'
                ? IntegrationEventStatus.SUCCESS
                : IntegrationEventStatus.IGNORED,
            internalEntityType: result.entityType,
            internalEntityId: result.entityId,
            errorMessage: null,
          },
        });
        accepted += 1;
      } catch (error) {
        await this.recordFailure(provider.id, integrationEvent.id);
        if (!(error instanceof MetaGraphApiError) || error.retryable)
          throw new ServiceUnavailableException(
            'Meta webhook event processing is temporarily unavailable.',
          );
        failed += 1;
      }
    }
    if (accepted)
      await this.prisma.integrationProvider.update({
        where: { id: provider.id },
        data: {
          status: IntegrationStatus.CONNECTED,
          isEnabled: true,
          lastCheckedAt: new Date(),
          lastSuccessAt: new Date(),
          lastErrorMessage: null,
        },
      });
    return {
      received: true,
      accepted,
      duplicates,
      failed,
      deferred: false,
    };
  }

  private async claimEvent(providerId: string, event: MetaWebhookEvent) {
    try {
      return await this.prisma.integrationEvent.create({
        data: {
          providerId,
          direction: IntegrationEventDirection.INBOUND,
          eventType: event.eventType,
          externalReference: event.externalReference,
          status: IntegrationEventStatus.PENDING,
        },
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const existing = await this.prisma.integrationEvent.findFirstOrThrow({
        where: {
          providerId,
          eventType: event.eventType,
          externalReference: event.externalReference,
        },
      });
      if (
        existing.status === IntegrationEventStatus.SUCCESS ||
        existing.status === IntegrationEventStatus.PENDING ||
        (existing.status === IntegrationEventStatus.IGNORED &&
          event.kind === 'UNSUPPORTED')
      )
        return null;
      const claimed = await this.prisma.integrationEvent.updateMany({
        where: {
          id: existing.id,
          status: {
            in: [IntegrationEventStatus.FAILED, IntegrationEventStatus.IGNORED],
          },
        },
        data: { status: IntegrationEventStatus.PENDING, errorMessage: null },
      });
      return claimed.count === 1 ? existing : null;
    }
  }

  private async recordFailure(providerId: string, eventId: string) {
    await this.prisma.$transaction([
      this.prisma.integrationEvent.update({
        where: { id: eventId },
        data: {
          status: IntegrationEventStatus.FAILED,
          errorMessage: 'Meta event processing failed.',
        },
      }),
      this.prisma.integrationProvider.update({
        where: { id: providerId },
        data: {
          status: IntegrationStatus.ERROR,
          lastCheckedAt: new Date(),
          lastErrorAt: new Date(),
          lastErrorMessage: 'Meta event processing failed.',
        },
      }),
    ]);
  }

  private eventsFrom(rawBody: Buffer) {
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as unknown;
    } catch {
      throw new BadRequestException('Meta webhook payload is invalid.');
    }
    if (!this.isObject(payload) || !Array.isArray(payload.entry))
      throw new BadRequestException('Meta webhook payload is invalid.');

    const events: MetaWebhookEvent[] = [];
    for (const entry of payload.entry) {
      if (!this.isObject(entry))
        throw new BadRequestException('Meta webhook payload is invalid.');
      const before = events.length;
      this.handleLeadForms(entry, events);
      if (payload.object === 'instagram')
        this.handleMessages(entry, events, MetaChannel.INSTAGRAM);
      else this.handleMessages(entry, events, MetaChannel.MESSENGER);
      if (events.length === before)
        events.push({
          kind: 'UNSUPPORTED',
          eventType: 'META_UNSUPPORTED_EVENT',
          externalReference: this.eventHash(entry),
        });
    }
    return events;
  }

  private handleLeadForms(entry: JsonObject, events: MetaWebhookEvent[]) {
    if (!Array.isArray(entry.changes)) return;
    for (const change of entry.changes) {
      if (!this.isObject(change) || change.field !== 'leadgen') continue;
      const value = this.isObject(change.value) ? change.value : {};
      const externalLeadId = this.stringValue(value.leadgen_id);
      if (!externalLeadId) continue;
      events.push({
        kind: 'LEAD_FORM',
        eventType: 'META_LEAD_FORM',
        externalReference: externalLeadId,
        externalLeadId,
        channel:
          this.stringValue(value.platform)?.toLowerCase() === 'instagram'
            ? MetaChannel.INSTAGRAM
            : MetaChannel.FACEBOOK,
        formId: this.stringValue(value.form_id),
        adId: this.stringValue(value.ad_id),
        pageId: this.stringValue(entry.id),
      });
    }
  }

  private handleMessages(
    entry: JsonObject,
    events: MetaWebhookEvent[],
    channel: 'MESSENGER' | 'INSTAGRAM',
  ) {
    if (!Array.isArray(entry.messaging)) return;
    for (const delivery of entry.messaging) {
      if (!this.isObject(delivery)) continue;
      const sender = this.isObject(delivery.sender)
        ? this.stringValue(delivery.sender.id)
        : undefined;
      const recipient = this.isObject(delivery.recipient)
        ? this.stringValue(delivery.recipient.id)
        : undefined;
      const conversation = this.isObject(delivery.conversation)
        ? this.stringValue(delivery.conversation.id)
        : undefined;
      if (this.isObject(delivery.delivery)) {
        const mids = Array.isArray(delivery.delivery.mids)
          ? delivery.delivery.mids.filter(
              (mid): mid is string => typeof mid === 'string' && mid.length > 0,
            )
          : [];
        for (const mid of mids) {
          events.push({
            kind: 'MESSAGE',
            eventType:
              channel === MetaChannel.INSTAGRAM
                ? 'META_INSTAGRAM_DELIVERY'
                : 'META_MESSENGER_DELIVERY',
            externalReference: mid,
            channel,
            externalMessageId: mid,
            externalConversationId: conversation ?? recipient ?? mid,
            senderExternalId: sender,
            participantExternalId: recipient,
            direction: MetaMessageDirection.OUTBOUND,
            deliveryStatus: MetaMessageDeliveryStatus.DELIVERED,
            sentAt: this.eventDate(
              delivery.delivery.watermark ?? delivery.timestamp ?? entry.time,
            ),
          });
        }
      }
      if (!this.isObject(delivery.message)) continue;
      const externalMessageId = this.stringValue(delivery.message.mid);
      if (!externalMessageId) continue;
      const isEcho = delivery.message.is_echo === true;
      const participantExternalId = isEcho ? recipient : sender;
      events.push({
        kind: 'MESSAGE',
        eventType:
          channel === MetaChannel.INSTAGRAM
            ? 'META_INSTAGRAM_MESSAGE'
            : 'META_MESSENGER_MESSAGE',
        externalReference: externalMessageId,
        channel,
        externalMessageId,
        externalConversationId:
          conversation ?? participantExternalId ?? externalMessageId,
        senderExternalId: sender,
        participantExternalId,
        direction: isEcho
          ? MetaMessageDirection.OUTBOUND
          : MetaMessageDirection.INBOUND,
        text: this.cleanText(delivery.message.text),
        sentAt: this.eventDate(delivery.timestamp ?? entry.time),
      });
    }
  }

  private eventDate(value: unknown) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return new Date();
    return new Date(value < 1_000_000_000_000 ? value * 1000 : value);
  }

  private cleanText(value: unknown) {
    return typeof value === 'string' && value.trim()
      ? value.trim().slice(0, 20_000)
      : undefined;
  }

  private validSignature(
    signature: string | undefined,
    body: Buffer,
    secret: string,
  ) {
    if (!signature?.startsWith('sha256=')) return false;
    const supplied = signature.slice(7);
    if (!/^[a-f0-9]{64}$/i.test(supplied)) return false;
    const expected = createHmac('sha256', secret).update(body).digest('hex');
    return this.safeEqual(supplied.toLowerCase(), expected);
  }

  private safeEqual(left: string, right: string) {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return (
      leftBuffer.length === rightBuffer.length &&
      timingSafeEqual(leftBuffer, rightBuffer)
    );
  }

  private eventHash(value: JsonObject) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }

  private isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private stringValue(value: unknown) {
    return typeof value === 'string' && value ? value : undefined;
  }
}

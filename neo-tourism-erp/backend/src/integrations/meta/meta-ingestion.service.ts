import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  LeadActivityType,
  MetaChannel,
  MetaMessageDeliveryStatus,
  MetaMessageDirection,
  type Prisma,
} from '../../../generated/prisma/client';
import { AuditService } from '../../audit/audit.service';
import type { RequestMetadata } from '../../common/request-metadata';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphClient, type MetaLeadDetails } from './meta-graph.client';
import type {
  MetaIngestionResult,
  MetaLeadWebhookEvent,
  MetaMessageWebhookEvent,
  MetaWebhookEvent,
} from './meta-ingestion.types';

@Injectable()
export class MetaIngestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
  ) {}

  async process(
    event: MetaWebhookEvent,
    requestMetadata?: RequestMetadata,
  ): Promise<MetaIngestionResult> {
    if (event.kind === 'UNSUPPORTED') return { status: 'IGNORED' };
    if (event.kind === 'MESSAGE')
      return this.persistMessage(event, requestMetadata);
    const existing = await this.prisma.metaLeadImport.findUnique({
      where: { externalLeadId: event.externalLeadId },
      select: { leadId: true },
    });
    if (existing)
      return {
        status: 'SUCCESS',
        entityType: 'Lead',
        entityId: existing.leadId,
      };
    const details = await this.graph.getLead(event.externalLeadId);
    return this.persistLead(event, details, requestMetadata);
  }

  private async persistLead(
    event: MetaLeadWebhookEvent,
    details: MetaLeadDetails,
    requestMetadata?: RequestMetadata,
  ): Promise<MetaIngestionResult> {
    const existing = await this.prisma.metaLeadImport.findUnique({
      where: { externalLeadId: event.externalLeadId },
      select: { leadId: true },
    });
    if (existing)
      return {
        status: 'SUCCESS',
        entityType: 'Lead',
        entityId: existing.leadId,
      };

    const actor = await this.systemUser();
    return this.prisma.$transaction(async (tx) => {
      const imported = await tx.metaLeadImport.findUnique({
        where: { externalLeadId: event.externalLeadId },
        select: { leadId: true },
      });
      if (imported)
        return {
          status: 'SUCCESS',
          entityType: 'Lead',
          entityId: imported.leadId,
        };

      const contact = this.contact(details);
      const customer = await this.findOrCreateCustomer(tx, contact, actor.id);
      const channel =
        event.channel === MetaChannel.INSTAGRAM ||
        details.channel === MetaChannel.INSTAGRAM
          ? MetaChannel.INSTAGRAM
          : MetaChannel.FACEBOOK;
      const source =
        channel === MetaChannel.INSTAGRAM
          ? 'Instagram Lead Form'
          : 'Facebook Lead Form';
      const lead = await tx.lead.create({
        data: {
          customerId: customer.id,
          source,
          receivedAt: details.createdAt,
          destination: this.field(details, 'destination', 'travel_destination'),
          summary: this.field(details, 'message', 'travel_requirements'),
          createdById: actor.id,
        },
      });
      await tx.metaLeadImport.create({
        data: {
          externalLeadId: event.externalLeadId,
          channel,
          formId: details.formId ?? event.formId,
          adId: details.adId ?? event.adId,
          pageId: details.pageId ?? event.pageId,
          externalUserId: details.externalUserId,
          customerId: customer.id,
          leadId: lead.id,
          sourceCreatedAt: details.createdAt,
          lastRetrievedAt: new Date(),
        },
      });
      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          userId: actor.id,
          type: LeadActivityType.LEAD_CREATED,
          description: `Lead received from ${source}.`,
          metadata: {
            source,
            externalLeadId: event.externalLeadId,
            sourceCreatedAt: details.createdAt.toISOString(),
          },
        },
      });
      if (details.externalUserId)
        await this.linkIdentity(
          tx,
          channel === MetaChannel.INSTAGRAM
            ? MetaChannel.INSTAGRAM
            : MetaChannel.MESSENGER,
          details.externalUserId,
          customer.id,
          lead.id,
        );
      await this.audit.log(
        {
          actorUserId: actor.id,
          entityType: 'Lead',
          entityId: lead.id,
          action: 'META_LEAD_IMPORTED',
          newValues: {
            customerId: customer.id,
            externalLeadId: event.externalLeadId,
            source,
            receivedAt: details.createdAt.toISOString(),
          },
          requestMetadata,
        },
        tx,
      );
      return { status: 'SUCCESS', entityType: 'Lead', entityId: lead.id };
    });
  }

  private async persistMessage(
    event: MetaMessageWebhookEvent,
    requestMetadata?: RequestMetadata,
  ): Promise<MetaIngestionResult> {
    const actor = await this.systemUser();
    return this.prisma.$transaction(async (tx) => {
      const identity = event.participantExternalId
        ? await this.resolveIdentity(
            tx,
            event.channel,
            event.participantExternalId,
          )
        : null;
      const conversation = await tx.metaConversation.findUnique({
        where: {
          channel_externalConversationId: {
            channel: event.channel,
            externalConversationId: event.externalConversationId,
          },
        },
      });
      const firstMessageAt =
        conversation && conversation.firstMessageAt < event.sentAt
          ? conversation.firstMessageAt
          : event.sentAt;
      const lastMessageAt =
        conversation && conversation.lastMessageAt > event.sentAt
          ? conversation.lastMessageAt
          : event.sentAt;
      const thread = conversation
        ? await tx.metaConversation.update({
            where: { id: conversation.id },
            data: {
              firstMessageAt,
              lastMessageAt,
              ...(!conversation.identityId &&
                identity && { identityId: identity.id }),
              ...(!conversation.customerId &&
                identity?.customerId && { customerId: identity.customerId }),
              ...(!conversation.leadId &&
                identity?.leadId && {
                  leadId: identity.leadId,
                }),
            },
          })
        : await tx.metaConversation.create({
            data: {
              channel: event.channel,
              externalConversationId: event.externalConversationId,
              identityId: identity?.id,
              customerId: identity?.customerId,
              leadId: identity?.leadId,
              firstMessageAt: event.sentAt,
              lastMessageAt: event.sentAt,
            },
          });
      const message = await tx.metaMessage.upsert({
        where: {
          conversationId_externalMessageId: {
            conversationId: thread.id,
            externalMessageId: event.externalMessageId,
          },
        },
        create: {
          conversationId: thread.id,
          externalMessageId: event.externalMessageId,
          senderExternalId: event.senderExternalId,
          direction: event.direction,
          deliveryStatus:
            event.deliveryStatus ??
            (event.direction === MetaMessageDirection.INBOUND
              ? MetaMessageDeliveryStatus.RECEIVED
              : MetaMessageDeliveryStatus.SENT),
          text: event.text,
          sentAt: event.sentAt,
          ...(event.deliveryStatus === MetaMessageDeliveryStatus.DELIVERED && {
            deliveredAt: event.sentAt,
          }),
        },
        update:
          event.deliveryStatus === MetaMessageDeliveryStatus.DELIVERED
            ? {
                deliveryStatus: MetaMessageDeliveryStatus.DELIVERED,
                deliveredAt: event.sentAt,
              }
            : {},
      });
      await this.audit.log(
        {
          actorUserId: actor.id,
          entityType: 'MetaMessage',
          entityId: message.id,
          action:
            event.deliveryStatus === MetaMessageDeliveryStatus.DELIVERED
              ? 'META_MESSAGE_DELIVERED'
              : 'META_MESSAGE_RECEIVED',
          newValues: {
            channel: event.channel,
            direction: event.direction,
            conversationId: thread.id,
            customerId: thread.customerId,
            leadId: thread.leadId,
          },
          requestMetadata,
        },
        tx,
      );
      return {
        status: 'SUCCESS',
        entityType: 'MetaMessage',
        entityId: message.id,
      };
    });
  }

  private async resolveIdentity(
    tx: Prisma.TransactionClient,
    channel: MetaChannel,
    externalUserId: string,
  ) {
    const existing = await tx.metaIdentity.findUnique({
      where: { channel_externalUserId: { channel, externalUserId } },
    });
    const imported = await tx.metaLeadImport.findFirst({
      where: {
        externalUserId,
        channel:
          channel === MetaChannel.INSTAGRAM
            ? MetaChannel.INSTAGRAM
            : MetaChannel.FACEBOOK,
      },
      select: { customerId: true, leadId: true },
      orderBy: [{ sourceCreatedAt: 'desc' }, { id: 'desc' }],
    });
    if (existing) {
      if (existing.customerId || !imported)
        return {
          ...existing,
          leadId:
            imported?.customerId === existing.customerId
              ? imported.leadId
              : undefined,
        };
      const linked = await tx.metaIdentity.update({
        where: { id: existing.id },
        data: { customerId: imported.customerId },
      });
      return { ...linked, leadId: imported.leadId };
    }
    const identity = await tx.metaIdentity.create({
      data: {
        channel,
        externalUserId,
        customerId: imported?.customerId,
      },
    });
    return { ...identity, leadId: imported?.leadId };
  }

  private async linkIdentity(
    tx: Prisma.TransactionClient,
    channel: MetaChannel,
    externalUserId: string,
    customerId: string,
    leadId: string,
  ) {
    const identity = await tx.metaIdentity.upsert({
      where: { channel_externalUserId: { channel, externalUserId } },
      create: { channel, externalUserId, customerId },
      update: {},
    });
    if (!identity.customerId) {
      await tx.metaIdentity.update({
        where: { id: identity.id },
        data: { customerId },
      });
    }
    if (identity.customerId && identity.customerId !== customerId) return;
    await tx.metaConversation.updateMany({
      where: { identityId: identity.id, customerId: null, leadId: null },
      data: { customerId, leadId },
    });
  }

  private async findOrCreateCustomer(
    tx: Prisma.TransactionClient,
    contact: {
      firstName: string;
      lastName: string;
      email?: string;
      phone?: string;
    },
    actorId: string,
  ) {
    const matches =
      contact.email || contact.phone
        ? await tx.customer.findMany({
            where: {
              OR: [
                ...(contact.email
                  ? [
                      { email: contact.email },
                      { secondaryEmail: contact.email },
                    ]
                  : []),
                ...(contact.phone
                  ? [
                      { phone: contact.phone },
                      { secondaryPhone: contact.phone },
                    ]
                  : []),
              ],
            },
            take: 2,
            orderBy: { createdAt: 'asc' },
          })
        : [];
    if (matches.length === 1) return matches[0];
    return tx.customer.create({
      data: {
        ...contact,
        createdById: actorId,
        updatedById: actorId,
      },
    });
  }

  private contact(details: MetaLeadDetails) {
    const fullName = this.field(details, 'full_name')?.split(/\s+/) ?? [];
    const firstName = this.clean(
      this.field(details, 'first_name') ?? fullName.shift() ?? 'Meta',
      100,
    );
    const lastName = this.clean(
      this.field(details, 'last_name') ?? fullName.join(' ') ?? 'Lead',
      100,
    );
    const rawEmail = this.field(details, 'email')?.trim().toLowerCase();
    const email =
      rawEmail && rawEmail.length <= 320 && rawEmail.includes('@')
        ? rawEmail
        : undefined;
    const phone = this.clean(this.field(details, 'phone_number', 'phone'), 50);
    return {
      firstName: firstName || 'Meta',
      lastName: lastName || 'Lead',
      email,
      phone: phone || undefined,
    };
  }

  private field(details: MetaLeadDetails, ...names: string[]) {
    for (const name of names) {
      const value = details.fields[name];
      if (value?.trim()) return this.clean(value, 2000);
    }
    return undefined;
  }

  private clean(value: string | undefined, length: number) {
    return value?.trim().slice(0, length);
  }

  private async systemUser() {
    const email = (
      process.env.INTEGRATION_SYSTEM_USER_EMAIL ?? process.env.SEED_ADMIN_EMAIL
    )
      ?.trim()
      .toLowerCase();
    const user = email
      ? await this.prisma.user.findUnique({ where: { email, isActive: true } })
      : await this.prisma.user.findFirst({
          where: {
            isActive: true,
            roles: { some: { role: { name: 'SUPER_ADMIN' } } },
          },
          orderBy: { createdAt: 'asc' },
        });
    if (!user)
      throw new ServiceUnavailableException(
        'Integration system user is not configured.',
      );
    return user;
  }
}

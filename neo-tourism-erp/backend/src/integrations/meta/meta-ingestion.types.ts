import type {
  MetaMessageDeliveryStatus,
  MetaMessageDirection,
} from '../../../generated/prisma/client';

export type MetaLeadWebhookEvent = {
  kind: 'LEAD_FORM';
  eventType: 'META_LEAD_FORM';
  externalReference: string;
  externalLeadId: string;
  channel: 'FACEBOOK' | 'INSTAGRAM';
  formId?: string;
  adId?: string;
  pageId?: string;
};

export type MetaMessageWebhookEvent = {
  kind: 'MESSAGE';
  eventType:
    | 'META_MESSENGER_MESSAGE'
    | 'META_INSTAGRAM_MESSAGE'
    | 'META_MESSENGER_DELIVERY'
    | 'META_INSTAGRAM_DELIVERY';
  externalReference: string;
  channel: 'MESSENGER' | 'INSTAGRAM';
  externalMessageId: string;
  externalConversationId: string;
  senderExternalId?: string;
  participantExternalId?: string;
  direction: MetaMessageDirection;
  deliveryStatus?: MetaMessageDeliveryStatus;
  text?: string;
  sentAt: Date;
};

export type MetaUnsupportedWebhookEvent = {
  kind: 'UNSUPPORTED';
  eventType: 'META_UNSUPPORTED_EVENT';
  externalReference: string;
};

export type MetaWebhookEvent =
  MetaLeadWebhookEvent | MetaMessageWebhookEvent | MetaUnsupportedWebhookEvent;

export type MetaIngestionResult = {
  status: 'SUCCESS' | 'IGNORED';
  entityType?: 'Lead' | 'MetaMessage';
  entityId?: string;
};

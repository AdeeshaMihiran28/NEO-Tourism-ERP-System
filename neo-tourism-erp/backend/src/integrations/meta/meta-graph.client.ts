import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { MetaChannel } from '../../../generated/prisma/client';
import { integrationHttpTimeoutMs } from '../integration-http.config';
import { metaConfiguration } from './meta.config';

type JsonObject = Record<string, unknown>;

export type MetaLeadDetails = {
  externalLeadId: string;
  channel: 'FACEBOOK' | 'INSTAGRAM';
  formId?: string;
  adId?: string;
  pageId?: string;
  externalUserId?: string;
  createdAt: Date;
  fields: Record<string, string>;
};

export class MetaGraphApiError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export class MetaMessageSendError extends Error {
  constructor(
    readonly deliveryStatus: 'FAILED' | 'UNKNOWN',
    readonly code: string,
  ) {
    super('Meta message could not be sent.');
  }
}

@Injectable()
export class MetaGraphClient {
  async getLead(externalLeadId: string): Promise<MetaLeadDetails> {
    const config = metaConfiguration();
    if (config.mock) return this.mockLead(externalLeadId);
    if (!config.pageAccessToken || !config.graphApiVersion)
      throw new MetaGraphApiError('Meta Graph API is not configured.', false);

    let response: Response;
    try {
      const version = encodeURIComponent(config.graphApiVersion);
      const leadId = encodeURIComponent(externalLeadId);
      response = await fetch(
        `https://graph.facebook.com/${version}/${leadId}?fields=id,created_time,field_data,form_id,ad_id,platform,platform_id`,
        {
          headers: { Authorization: `Bearer ${config.pageAccessToken}` },
          signal: AbortSignal.timeout(integrationHttpTimeoutMs()),
        },
      );
    } catch {
      throw new MetaGraphApiError('Meta Graph API request failed.', true);
    }
    if (!response.ok)
      throw new MetaGraphApiError(
        'Meta Graph API request failed.',
        response.status === 429 || response.status >= 500,
      );

    return this.parseLead((await response.json()) as unknown, externalLeadId);
  }

  async sendMessage(
    channel: 'MESSENGER' | 'INSTAGRAM',
    recipientId: string,
    text: string,
  ) {
    const config = metaConfiguration();
    if (config.mock)
      return {
        externalMessageId: `mock-${randomUUID()}`,
        acceptedAt: new Date(),
      };
    const accountId =
      channel === MetaChannel.INSTAGRAM
        ? config.instagramAccountId
        : config.pageId;
    if (!config.pageAccessToken || !config.graphApiVersion || !accountId)
      throw new MetaMessageSendError('FAILED', 'NOT_CONFIGURED');

    let response: Response;
    try {
      response = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(config.graphApiVersion)}/${encodeURIComponent(accountId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.pageAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipient: { id: recipientId },
            messaging_type: 'RESPONSE',
            message: { text },
          }),
          signal: AbortSignal.timeout(integrationHttpTimeoutMs()),
        },
      );
    } catch {
      throw new MetaMessageSendError('UNKNOWN', 'REQUEST_INTERRUPTED');
    }

    if (!response.ok) {
      throw new MetaMessageSendError(
        response.status >= 500 ? 'UNKNOWN' : 'FAILED',
        `HTTP_${response.status}`,
      );
    }
    const payload = (await response.json().catch(() => null)) as unknown;
    const externalMessageId = this.isObject(payload)
      ? this.stringValue(payload.message_id)
      : undefined;
    if (!externalMessageId)
      throw new MetaMessageSendError('UNKNOWN', 'INVALID_RESPONSE');
    return { externalMessageId, acceptedAt: new Date() };
  }

  private mockLead(externalLeadId: string): MetaLeadDetails {
    const suffix = createHash('sha256')
      .update(externalLeadId)
      .digest('hex')
      .slice(0, 12);
    return {
      externalLeadId,
      channel: MetaChannel.FACEBOOK,
      createdAt: new Date(),
      fields: {
        first_name: 'Mock',
        last_name: 'Meta Lead',
        email: `meta-${suffix}@example.invalid`,
      },
    };
  }

  private parseLead(payload: unknown, requestedId: string): MetaLeadDetails {
    if (!this.isObject(payload))
      throw new MetaGraphApiError(
        'Meta Graph API returned invalid data.',
        false,
      );
    const id = this.stringValue(payload.id);
    const createdTime = this.stringValue(payload.created_time);
    const createdAt = createdTime ? new Date(createdTime) : null;
    if (
      !id ||
      id !== requestedId ||
      !createdAt ||
      Number.isNaN(createdAt.valueOf())
    )
      throw new MetaGraphApiError(
        'Meta Graph API returned invalid data.',
        false,
      );

    const fields: Record<string, string> = {};
    if (Array.isArray(payload.field_data)) {
      for (const field of payload.field_data) {
        if (!this.isObject(field) || !Array.isArray(field.values)) continue;
        const name = this.stringValue(field.name);
        const value = field.values.find(
          (item): item is string => typeof item === 'string' && item.length > 0,
        );
        if (name && value) fields[name] = value;
      }
    }
    return {
      externalLeadId: id,
      channel:
        this.stringValue(payload.platform)?.toLowerCase() === 'instagram'
          ? MetaChannel.INSTAGRAM
          : MetaChannel.FACEBOOK,
      formId: this.stringValue(payload.form_id),
      adId: this.stringValue(payload.ad_id),
      externalUserId: this.stringValue(payload.platform_id),
      createdAt,
      fields,
    };
  }

  private isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private stringValue(value: unknown) {
    return typeof value === 'string' && value ? value : undefined;
  }
}

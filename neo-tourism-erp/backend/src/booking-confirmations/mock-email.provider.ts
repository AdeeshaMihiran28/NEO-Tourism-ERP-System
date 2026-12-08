import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { outlookConfiguration } from '../integrations/outlook/outlook.config';

export type MockOutcome = 'SUCCESS' | 'FAILURE' | 'EXPIRED_AUTH';

@Injectable()
export class MockEmailProvider {
  status() {
    const config = outlookConfiguration();
    if (config.mode === 'MOCK')
      return {
        provider: 'MOCK' as const,
        state: 'MOCK_ONLY' as const,
        configured: true,
        liveVerified: false,
        canSend: true,
      };
    return {
      provider: config.mode === 'LIVE' ? ('MICROSOFT_GRAPH' as const) : null,
      state:
        config.mode === 'LIVE' && config.configured
          ? ('CONFIGURED_NOT_AUTHORIZED' as const)
          : ('NOT_CONFIGURED' as const),
      configured: config.mode === 'LIVE' && config.configured,
      liveVerified: false,
      canSend: false,
    };
  }

  send(input: {
    recipient: string;
    outcome?: MockOutcome;
    conversationId?: string | null;
  }) {
    if (this.status().provider !== 'MOCK')
      throw new ServiceUnavailableException(
        'Live mailbox sending is not configured or authorized.',
      );
    if (input.outcome === 'FAILURE')
      throw new ServiceUnavailableException(
        'Mock provider rejected the message.',
      );
    if (input.outcome === 'EXPIRED_AUTH')
      throw new ServiceUnavailableException(
        'Mock provider authentication expired.',
      );
    return {
      providerMessageId: `mock-${randomUUID()}`,
      conversationId:
        input.conversationId ?? `mock-conversation-${randomUUID()}`,
      acceptedAt: new Date(),
    };
  }
}

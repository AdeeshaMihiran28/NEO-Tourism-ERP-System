import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

// This adapter never makes a network request. A live adapter requires a
// separately verified company provider, mailbox consent and authorization.
@Injectable()
export class NeoMailMockProvider {
  send() {
    return {
      providerMessageId: `neo-mail-mock-${randomUUID()}`,
      acceptedAt: new Date(),
    };
  }
}

import { ServiceUnavailableException } from '@nestjs/common';
import { MockEmailProvider } from './mock-email.provider';

describe('MockEmailProvider', () => {
  const originalProvider = process.env.BOOKING_EMAIL_PROVIDER;

  afterEach(() => {
    if (originalProvider === undefined)
      delete process.env.BOOKING_EMAIL_PROVIDER;
    else process.env.BOOKING_EMAIL_PROVIDER = originalProvider;
  });

  it('never sends unless explicitly configured in mock mode', () => {
    process.env.BOOKING_EMAIL_PROVIDER = 'disabled';
    const provider = new MockEmailProvider();

    expect(provider.status().canSend).toBe(false);
    expect(() => provider.send({ recipient: 'customer@example.com' })).toThrow(
      ServiceUnavailableException,
    );
  });

  it('returns synthetic identifiers and no delivery claim in mock mode', () => {
    process.env.BOOKING_EMAIL_PROVIDER = 'mock';
    const provider = new MockEmailProvider();

    const result = provider.send({ recipient: 'customer@example.com' });
    expect(provider.status()).toMatchObject({
      state: 'MOCK_ONLY',
      liveVerified: false,
      canSend: true,
    });
    expect(result.providerMessageId).toMatch(/^mock-/);
    expect(result.conversationId).toMatch(/^mock-conversation-/);
  });

  it('simulates provider and authentication failures', () => {
    process.env.BOOKING_EMAIL_PROVIDER = 'mock';
    const provider = new MockEmailProvider();

    expect(() =>
      provider.send({ recipient: 'customer@example.com', outcome: 'FAILURE' }),
    ).toThrow(ServiceUnavailableException);
    expect(() =>
      provider.send({
        recipient: 'customer@example.com',
        outcome: 'EXPIRED_AUTH',
      }),
    ).toThrow(ServiceUnavailableException);
  });
});

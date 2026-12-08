import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { IntegrationsService } from './integrations.service';

describe('IntegrationsService provider readiness', () => {
  const originalEnv = { ...process.env };
  const provider = {
    id: 'provider',
    name: 'Provider',
    status: 'CONNECTED',
    isEnabled: true,
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorMessage: null,
  };
  const upsert = jest.fn().mockResolvedValue(provider);
  const update = jest.fn().mockResolvedValue(provider);
  const service = new IntegrationsService(
    { integrationProvider: { upsert, update } } as unknown as PrismaService,
    { log: jest.fn() } as unknown as AuditService,
  );

  beforeEach(() => {
    process.env.META_MOCK_ENABLED = 'true';
    process.env.WISE_MODE = 'mock';
    process.env.AMADEUS_MODE = 'mock';
    process.env.BOOKING_EMAIL_PROVIDER = 'mock';
    process.env.WHATSAPP_INTEGRATION_MODE = 'mock';
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('reports distinct providers without returning credentials', async () => {
    const status = await service.status();
    expect(Object.keys(status)).toEqual(
      expect.arrayContaining([
        'meta',
        'outlook',
        'amadeus',
        'wise',
        'whatsapp',
      ]),
    );
    expect(status).not.toHaveProperty('META_APP_SECRET');
    expect(status).not.toHaveProperty('WISE_API_TOKEN');
    expect(upsert).toHaveBeenCalledTimes(7);
    expect(status.whatsapp).toMatchObject({
      mode: 'MOCK',
      liveVerified: false,
      capabilities: { messaging: false, calling: false },
    });
  });

  it('rejects enabling the unfinished WhatsApp adapter', async () => {
    await expect(service.update('whatsapp', true, 'actor')).rejects.toThrow(
      'WhatsApp messaging and calling are not implemented yet.',
    );
    expect(update).not.toHaveBeenCalled();
  });
});

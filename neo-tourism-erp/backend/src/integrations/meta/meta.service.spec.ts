import {
  IntegrationProviderType,
  IntegrationStatus,
} from '../../../generated/prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { MetaMarketingProvider } from './meta-adapter.interface';
import { MetaService } from './meta.service';

describe('MetaService status', () => {
  const originalEnv = { ...process.env };
  const provider = {
    id: 'provider-1',
    type: IntegrationProviderType.META,
    name: 'Meta Business Suite',
    status: IntegrationStatus.DEGRADED,
    lastSuccessAt: null,
  };
  const upsertProvider = jest.fn().mockResolvedValue(provider);
  const updateProvider = jest.fn().mockResolvedValue(provider);
  const findVerification = jest.fn();
  const service = new MetaService(
    {
      integrationProvider: {
        upsert: upsertProvider,
        update: updateProvider,
      },
      integrationEvent: { findFirst: findVerification },
    } as unknown as PrismaService,
    {} as AuditService,
    {} as MetaMarketingProvider,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.META_MOCK_ENABLED = 'false';
    process.env.META_APP_ID = 'app-id';
    process.env.META_APP_SECRET = 'app-secret';
    process.env.META_VERIFY_TOKEN = 'verify-token';
    process.env.META_PAGE_ACCESS_TOKEN = 'page-token';
    process.env.META_PAGE_ID = 'page-id';
    process.env.META_INSTAGRAM_ACCOUNT_ID = 'instagram-id';
    process.env.META_GRAPH_API_VERSION = 'v27.0';
    findVerification.mockResolvedValue(null);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('reports configured but unverified without exposing credentials', async () => {
    const status = await service.status();

    expect(status.configurationState).toBe('CONFIGURED');
    expect(status.verificationState).toBe('UNVERIFIED');
    expect(status.webhookConfigured).toBe(true);
    expect(status).not.toHaveProperty('appSecret');
    expect(status).not.toHaveProperty('pageAccessToken');
  });

  it('reports live verification only from an explicit successful marker', async () => {
    findVerification.mockResolvedValue({ id: 'verification-event' });

    await expect(service.status()).resolves.toMatchObject({
      configurationState: 'CONFIGURED',
      verificationState: 'LIVE_VERIFIED',
    });
  });

  it('reports missing credential names without querying live verification', async () => {
    delete process.env.META_PAGE_ACCESS_TOKEN;

    const status = await service.status();

    expect(status.configurationState).toBe('MISSING_CREDENTIALS');
    expect(status.verificationState).toBe('UNVERIFIED');
    expect(status.missingCredentials).toContain('META_PAGE_ACCESS_TOKEN');
    expect(findVerification).not.toHaveBeenCalled();
  });
});

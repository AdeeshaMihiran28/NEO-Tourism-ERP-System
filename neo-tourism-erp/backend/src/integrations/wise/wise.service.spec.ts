import { NotImplementedException } from '@nestjs/common';
import { BankingService } from '../../accounts/services/banking.service';
import { PrismaService } from '../../prisma/prisma.service';
import { WiseService } from './wise.service';

describe('WiseService', () => {
  const originalEnv = { ...process.env };
  const importRows = jest
    .fn()
    .mockResolvedValue([{ id: 'one' }, { id: 'two' }]);
  const findUnique = jest.fn().mockResolvedValue({
    id: '11111111-1111-4111-8111-111111111111',
    periodStart: new Date('2026-01-01T00:00:00.000Z'),
    transactions: [],
  });
  const service = new WiseService(
    {
      bankStatement: { findUnique },
      integrationProvider: {
        findUnique: jest.fn().mockResolvedValue({ isEnabled: true }),
      },
    } as unknown as PrismaService,
    { importStatementRows: importRows } as unknown as BankingService,
  );

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  it('imports deterministic mock statement rows through existing reconciliation', async () => {
    process.env.WISE_MODE = 'mock';
    await expect(
      service.syncStatement(
        '11111111-1111-4111-8111-111111111111',
        { id: 'user' } as never,
        {},
      ),
    ).resolves.toMatchObject({ mode: 'MOCK', imported: 2 });
    expect(importRows).toHaveBeenCalledTimes(1);
  });

  it('does not pretend configured live access is implemented', async () => {
    process.env.WISE_MODE = 'live';
    process.env.WISE_API_TOKEN = 'token';
    process.env.WISE_PROFILE_ID = 'profile';
    process.env.WISE_BALANCE_ID = 'balance';
    await expect(
      service.syncStatement(
        '11111111-1111-4111-8111-111111111111',
        { id: 'user' } as never,
        {},
      ),
    ).rejects.toBeInstanceOf(NotImplementedException);
  });
});

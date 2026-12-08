import type { AuditService } from '../audit/audit.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { LeadsService } from './leads.service';
import type { LeadAttentionService } from './services/lead-attention.service';

describe('LeadsService authenticated update feed', () => {
  type FindFirstInput = {
    where: { updatedAt: { gt: Date; lte: Date } };
    select: { id: boolean };
  };
  const findFirst = jest.fn<Promise<{ id: string } | null>, [FindFirstInput]>();
  const service = new LeadsService(
    { lead: { findFirst } } as unknown as PrismaService,
    {} as AuditService,
    {} as NotificationsService,
    {} as LeadAttentionService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('returns only a change signal and server cursor', async () => {
    findFirst.mockResolvedValue({ id: 'private-lead-id' });
    const since = '2026-11-21T09:00:00.000Z';

    const result = await service.findUpdates({ since });

    expect(result.changed).toBe(true);
    expect(Number.isNaN(new Date(result.cursor).valueOf())).toBe(false);
    expect(Object.keys(result).sort()).toEqual(['changed', 'cursor']);
    const input = findFirst.mock.calls[0][0];
    expect(input.where.updatedAt.gt).toEqual(new Date(since));
    expect(input.where.updatedAt.lte).toBeInstanceOf(Date);
    expect(input.select).toEqual({ id: true });
  });

  it('reports no change without returning any lead data', async () => {
    findFirst.mockResolvedValue(null);

    await expect(
      service.findUpdates({ since: '2026-11-21T09:00:00.000Z' }),
    ).resolves.toMatchObject({ changed: false });
  });
});

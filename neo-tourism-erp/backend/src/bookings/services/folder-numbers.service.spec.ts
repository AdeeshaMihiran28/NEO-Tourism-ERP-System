import type { AuditService } from '../../audit/audit.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { FolderNumbersService } from './folder-numbers.service';

describe('FolderNumbersService historical reservations', () => {
  it('skips a canonical number reserved by a historical import', async () => {
    const prisma = {
      folderNumberScheme: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'scheme-1',
          name: 'Approved',
          prefix: '',
          padding: 5,
          startNumber: 3606,
          nextNumber: 3606,
          maxNumber: null,
          isActive: true,
          notes: null,
          createdById: 'user-1',
          branchId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
      folderNumberAllocation: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      booking: { findFirst: jest.fn().mockResolvedValue(null) },
      historicalBookingRecord: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ id: 'historical-1' })
          .mockResolvedValueOnce(null),
      },
    };
    const service = new FolderNumbersService(
      prisma as unknown as PrismaService,
      {} as AuditService,
    );

    await expect(service.previewNext()).resolves.toMatchObject({
      folderNumber: '03607',
      sequence: 3607,
    });
  });
});

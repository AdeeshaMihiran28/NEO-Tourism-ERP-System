import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../auth/auth.types';
import type { PrismaService } from '../../prisma/prisma.service';
import { TelephonyService } from './telephony.service';

describe('TelephonyService lead ownership', () => {
  it('rejects calls against another Sales Advisor lead', async () => {
    const prisma = {
      lead: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'lead-1',
          assignedUserId: 'agent-2',
          status: 'FOLLOW_UP',
          customer: { phone: '+94112233445' },
        }),
      },
    } as unknown as PrismaService;
    const user: AuthenticatedUser = {
      id: 'agent-1',
      email: 'agent@example.com',
      firstName: 'Agent',
      lastName: 'One',
      isActive: true,
      department: 'Sales',
      roles: ['SALES'],
      permissions: ['lead.view'],
    };

    await expect(
      new TelephonyService(prisma).makeCall('lead-1', user),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

import { PrismaService } from './src/prisma/prisma.service';

const employeeId = '3d255129-268e-4a7f-93b7-9acdcd16371c';
const expectedEmployeeNumber = 'NEO-EMP-0290';
const expectedUserId = '453e0ee5-d6c0-443b-9b2c-fa67f3416ba2';
const prisma = new PrismaService();

async function main() {
  await prisma.$connect();
  try {
    const result = await prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: {
          employeeNumber: true,
          firstName: true,
          lastName: true,
          userId: true,
        },
      });
      if (
        employee.employeeNumber !== expectedEmployeeNumber ||
        employee.userId !== expectedUserId
      )
        throw new Error('Employee identity guard failed.');

      const invitationCount = await tx.accountInvitation.count({
        where: { userId: expectedUserId },
      });
      const removed = {
        leavePolicies: (
          await tx.employeeLeavePolicy.deleteMany({ where: { employeeId } })
        ).count,
        leaveBalances: (
          await tx.leaveBalance.deleteMany({ where: { employeeId } })
        ).count,
        employmentHistory: (
          await tx.employmentHistory.deleteMany({ where: { employeeId } })
        ).count,
        accountInvitations: invitationCount,
      };
      await tx.employee.delete({ where: { id: employeeId } });
      await tx.user.delete({ where: { id: expectedUserId } });

      return {
        employee: `${employee.employeeNumber} ${employee.firstName} ${employee.lastName}`,
        removed,
      };
    });

    const [employeesRemaining, usersRemaining, invitationsRemaining] =
      await Promise.all([
        prisma.employee.count({
          where: {
            OR: [{ id: employeeId }, { employeeNumber: expectedEmployeeNumber }],
          },
        }),
        prisma.user.count({ where: { id: expectedUserId } }),
        prisma.accountInvitation.count({ where: { userId: expectedUserId } }),
      ]);
    if (employeesRemaining || usersRemaining || invitationsRemaining)
      throw new Error('Post-delete verification failed.');
    console.log(JSON.stringify({ ...result, verifiedDeleted: true }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

void main();

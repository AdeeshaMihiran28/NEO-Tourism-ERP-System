import { Prisma } from '../../../generated/prisma/client';
import { OperationalProfitService } from './operational-profit.service';

describe('OperationalProfitService', () => {
  const service = new OperationalProfitService();

  it.each([
    ['960', '936.78', '0', '23.22', '2.42'],
    ['20', '10', '2', '8', '40'],
    ['10', '10', '0', '0', '0'],
    ['10', '12', '1', '-3', '-30'],
  ])(
    'calculates revenue %s minus cost %s minus surcharge %s',
    (revenue, costOfSale, cardProcessingSurcharge, totalProfit, margin) => {
      expect(
        service.calculate({
          revenue: new Prisma.Decimal(revenue),
          costOfSale: new Prisma.Decimal(costOfSale),
          cardProcessingSurcharge: new Prisma.Decimal(cardProcessingSurcharge),
        }),
      ).toMatchObject({
        totalProfit: new Prisma.Decimal(totalProfit),
        marginPercentage: new Prisma.Decimal(margin),
        marginAvailable: true,
      });
    },
  );

  it('does not divide by zero revenue', () => {
    expect(
      service.calculate({
        revenue: new Prisma.Decimal(0),
        costOfSale: new Prisma.Decimal(10),
        cardProcessingSurcharge: new Prisma.Decimal(2),
      }),
    ).toMatchObject({
      totalProfit: new Prisma.Decimal(-12),
      marginPercentage: new Prisma.Decimal(0),
      marginAvailable: false,
    });
  });
});

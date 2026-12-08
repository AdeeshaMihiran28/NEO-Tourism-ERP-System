import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';

export interface OperationalProfitInput {
  revenue: Prisma.Decimal;
  costOfSale: Prisma.Decimal;
  cardProcessingSurcharge: Prisma.Decimal;
}

@Injectable()
export class OperationalProfitService {
  calculate(input: OperationalProfitInput) {
    const totalProfit = input.revenue
      .minus(input.costOfSale)
      .minus(input.cardProcessingSurcharge)
      .toDecimalPlaces(2);
    const marginPercentage = input.revenue.isZero()
      ? new Prisma.Decimal(0)
      : totalProfit.div(input.revenue).mul(100).toDecimalPlaces(2);

    return {
      totalProfit,
      marginPercentage,
      marginAvailable: !input.revenue.isZero(),
    };
  }
}

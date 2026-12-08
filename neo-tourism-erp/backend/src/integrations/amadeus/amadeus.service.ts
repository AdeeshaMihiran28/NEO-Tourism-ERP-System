import {
  BadRequestException,
  Injectable,
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IntegrationProviderType } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { amadeusConfiguration } from './amadeus.config';

@Injectable()
export class AmadeusService {
  constructor(private readonly prisma: PrismaService) {}

  async retrieveReservation(pnrValue: string) {
    const pnr = pnrValue.trim().toUpperCase();
    if (!/^[A-Z0-9]{5,8}$/.test(pnr))
      throw new BadRequestException(
        'PNR must contain 5 to 8 letters or numbers.',
      );
    const config = amadeusConfiguration();
    if (!config.configured)
      throw new ServiceUnavailableException(
        'Amadeus reservation retrieval is not configured.',
      );
    const provider = await this.prisma.integrationProvider.findUnique({
      where: {
        type_name: {
          type: IntegrationProviderType.OTHER,
          name: 'Amadeus Reservations',
        },
      },
      select: { isEnabled: true },
    });
    if (!provider?.isEnabled)
      throw new ServiceUnavailableException(
        'Amadeus reservation retrieval is disabled.',
      );
    if (config.mode !== 'MOCK')
      throw new NotImplementedException(
        'Live Amadeus reservation retrieval requires a verified agency product and contract.',
      );

    return {
      mode: config.mode,
      liveVerified: false,
      providerReference: `mock-amadeus-${pnr}`,
      pnr,
      rawText: `PNR: ${pnr}\n1.TEST/TRAVELLER MR\n2 UL 503 Y 10JUN27 4 CMBLHR HK1 1200 1900 10JUN27 BAG:30KG`,
      retrievedAt: new Date(),
    };
  }
}

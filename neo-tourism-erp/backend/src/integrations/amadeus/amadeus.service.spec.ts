import {
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AmadeusService } from './amadeus.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('AmadeusService', () => {
  const originalEnv = { ...process.env };
  const findUnique = jest.fn().mockResolvedValue({ isEnabled: true });
  const service = new AmadeusService({
    integrationProvider: { findUnique },
  } as unknown as PrismaService);

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('retrieves deterministic mock text without claiming live access', async () => {
    process.env.AMADEUS_MODE = 'mock';
    await expect(service.retrieveReservation('abc123')).resolves.toMatchObject({
      mode: 'MOCK',
      liveVerified: false,
      pnr: 'ABC123',
    });
  });

  it('fails closed when disabled or live retrieval is unimplemented', async () => {
    process.env.AMADEUS_MODE = 'disabled';
    await expect(service.retrieveReservation('ABC123')).rejects.toThrow(
      ServiceUnavailableException,
    );
    process.env.AMADEUS_MODE = 'live';
    process.env.AMADEUS_API_KEY = 'key';
    process.env.AMADEUS_API_SECRET = 'secret';
    process.env.AMADEUS_RESERVATION_RETRIEVAL_ENABLED = 'true';
    await expect(service.retrieveReservation('ABC123')).rejects.toThrow(
      NotImplementedException,
    );
  });
});

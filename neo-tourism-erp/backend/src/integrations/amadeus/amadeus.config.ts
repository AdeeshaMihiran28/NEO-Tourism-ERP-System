export type AmadeusMode = 'DISABLED' | 'MOCK' | 'SANDBOX' | 'LIVE';

export function amadeusConfiguration() {
  const requested = (process.env.AMADEUS_MODE ?? 'disabled').toUpperCase();
  const mode: AmadeusMode = ['MOCK', 'SANDBOX', 'LIVE'].includes(requested)
    ? (requested as AmadeusMode)
    : 'DISABLED';
  const apiKey = process.env.AMADEUS_API_KEY?.trim();
  const apiSecret = process.env.AMADEUS_API_SECRET?.trim();
  const retrievalApproved =
    process.env.AMADEUS_RESERVATION_RETRIEVAL_ENABLED === 'true';
  const missingConfiguration = [
    ...(!apiKey && mode !== 'MOCK' && mode !== 'DISABLED'
      ? ['AMADEUS_API_KEY']
      : []),
    ...(!apiSecret && mode !== 'MOCK' && mode !== 'DISABLED'
      ? ['AMADEUS_API_SECRET']
      : []),
    ...(mode !== 'MOCK' && mode !== 'DISABLED' && !retrievalApproved
      ? ['AMADEUS_RESERVATION_RETRIEVAL_ENABLED']
      : []),
  ];
  return {
    mode,
    configured:
      mode === 'MOCK' ||
      (mode !== 'DISABLED' && missingConfiguration.length === 0),
    liveVerified: false,
    missingConfiguration,
    capabilities: {
      reservationRetrieval: mode === 'MOCK',
      manualPnrImport: true,
      reservationChanges: false,
      ticketing: false,
    },
  };
}

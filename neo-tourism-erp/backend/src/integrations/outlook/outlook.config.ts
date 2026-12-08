export function outlookConfiguration() {
  const provider = (
    process.env.BOOKING_EMAIL_PROVIDER ?? 'disabled'
  ).toLowerCase();
  const mode =
    provider === 'mock'
      ? 'MOCK'
      : provider === 'microsoft_graph'
        ? 'LIVE'
        : 'DISABLED';
  const required = [
    ['MICROSOFT_TENANT_ID', process.env.MICROSOFT_TENANT_ID?.trim()],
    ['MICROSOFT_CLIENT_ID', process.env.MICROSOFT_CLIENT_ID?.trim()],
    ['MICROSOFT_CLIENT_SECRET', process.env.MICROSOFT_CLIENT_SECRET?.trim()],
    [
      'MICROSOFT_MAILBOX_ADDRESS',
      process.env.MICROSOFT_MAILBOX_ADDRESS?.trim(),
    ],
  ] as const;
  const missingConfiguration =
    mode === 'LIVE'
      ? required.filter(([, value]) => !value).map(([name]) => name)
      : [];
  return {
    mode,
    configured:
      mode === 'MOCK' || (mode === 'LIVE' && !missingConfiguration.length),
    liveVerified: false,
    missingConfiguration,
    capabilities: {
      mockSend: mode === 'MOCK',
      liveSend: false,
      incomingDeltaSync: false,
      changeNotifications: false,
    },
  };
}

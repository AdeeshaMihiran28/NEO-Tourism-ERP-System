export type WhatsAppMode = 'DISABLED' | 'MOCK' | 'TEST' | 'LIVE';

export function whatsappConfiguration() {
  const requested = (process.env.WHATSAPP_INTEGRATION_MODE ?? 'disabled')
    .trim()
    .toUpperCase();
  const mode: WhatsAppMode = ['MOCK', 'TEST', 'LIVE'].includes(requested)
    ? (requested as WhatsAppMode)
    : 'DISABLED';
  const required = [
    ['META_APP_SECRET', process.env.META_APP_SECRET?.trim()],
    [
      'WHATSAPP_BUSINESS_ACCOUNT_ID',
      process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim(),
    ],
    ['WHATSAPP_PHONE_NUMBER_ID', process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()],
    ['WHATSAPP_ACCESS_TOKEN', process.env.WHATSAPP_ACCESS_TOKEN?.trim()],
    ['WHATSAPP_VERIFY_TOKEN', process.env.WHATSAPP_VERIFY_TOKEN?.trim()],
    [
      'WHATSAPP_GRAPH_API_VERSION',
      process.env.WHATSAPP_GRAPH_API_VERSION?.trim(),
    ],
  ] as const;
  const missingConfiguration =
    mode === 'LIVE' || mode === 'TEST'
      ? required.filter(([, value]) => !value).map(([name]) => name)
      : [];
  return {
    mode,
    configured:
      mode === 'MOCK' ||
      ((mode === 'LIVE' || mode === 'TEST') &&
        missingConfiguration.length === 0),
    liveVerified: false,
    missingConfiguration,
    capabilities: {
      messaging: false,
      media: false,
      calling: false,
    },
  };
}

import { MetaGraphClient, MetaMessageSendError } from './meta-graph.client';

describe('MetaGraphClient outbound messages', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();
  const client = new MetaGraphClient();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.META_MOCK_ENABLED = 'false';
    process.env.META_PAGE_ACCESS_TOKEN = 'secret-page-token';
    process.env.META_PAGE_ID = 'page-123';
    process.env.META_INSTAGRAM_ACCOUNT_ID = 'instagram-456';
    process.env.META_GRAPH_API_VERSION = 'v27.0';
    global.fetch = fetchMock as typeof fetch;
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it.each([
    ['MESSENGER', 'page-123'],
    ['INSTAGRAM', 'instagram-456'],
  ] as const)(
    'sends %s replies through the configured account',
    async (channel, accountId) => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ message_id: `message-${channel}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      await expect(
        client.sendMessage(channel, 'recipient-1', 'Hello'),
      ).resolves.toMatchObject({ externalMessageId: `message-${channel}` });

      const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        `https://graph.facebook.com/v27.0/${accountId}/messages`,
      );
      expect(url).not.toContain('secret-page-token');
      expect(request.headers).toMatchObject({
        Authorization: 'Bearer secret-page-token',
      });
      expect(typeof request.body).toBe('string');
      expect(JSON.parse(request.body as string)).toEqual({
        recipient: { id: 'recipient-1' },
        messaging_type: 'RESPONSE',
        message: { text: 'Hello' },
      });
    },
  );

  it('records a rejected request as safely retryable', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 400 }));

    await expect(
      client.sendMessage('MESSENGER', 'recipient-1', 'Hello'),
    ).rejects.toMatchObject<Partial<MetaMessageSendError>>({
      deliveryStatus: 'FAILED',
      code: 'HTTP_400',
    });
  });

  it('records interrupted and server responses as unknown', async () => {
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await expect(
      client.sendMessage('MESSENGER', 'recipient-1', 'Hello'),
    ).rejects.toMatchObject<Partial<MetaMessageSendError>>({
      deliveryStatus: 'UNKNOWN',
      code: 'REQUEST_INTERRUPTED',
    });

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    await expect(
      client.sendMessage('MESSENGER', 'recipient-1', 'Hello'),
    ).rejects.toMatchObject<Partial<MetaMessageSendError>>({
      deliveryStatus: 'UNKNOWN',
      code: 'HTTP_503',
    });
  });
});

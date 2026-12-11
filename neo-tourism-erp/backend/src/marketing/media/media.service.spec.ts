import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MediaService } from './media.service';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO2tS0cAAAAASUVORK5CYII=',
  'base64',
);
const file = {
  originalname: 'travel.png',
  mimetype: 'image/png',
  size: png.length,
  buffer: png,
};

describe('marketing media storage', () => {
  const asset = {
    id: 'asset-id',
    fileName: 'travel.png',
    mimeType: 'image/png',
    fileSize: png.length,
  };
  const prisma = {
    branch: { findMany: jest.fn() },
    userBranch: { findMany: jest.fn() },
    marketingAsset: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const audit = { log: jest.fn() };
  const service = new MediaService(prisma as never, audit as never);
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.branch.findMany.mockResolvedValue([]);
    prisma.marketingAsset.findUnique.mockResolvedValue(null);
    prisma.marketingAsset.create.mockResolvedValue(asset);
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
  });
  it('stores bytes once and reuses an identical upload', async () => {
    let write: unknown;
    prisma.marketingAsset.create.mockImplementation((input: unknown) => {
      write = input;
      return asset;
    });
    const first = await service.upload(file, {}, 'user-id');
    expect(first).toMatchObject({ id: asset.id, reused: false });
    expect(write).toMatchObject({ data: { scopeKey: 'legacy' } });
    prisma.marketingAsset.findUnique.mockResolvedValue(asset);
    const second = await service.upload(file, {}, 'user-id');
    expect(second).toMatchObject({ id: asset.id, reused: true });
    expect(prisma.marketingAsset.create).toHaveBeenCalledTimes(1);
  });
  it('requires membership when an active branch exists', async () => {
    prisma.branch.findMany.mockResolvedValue([{ id: 'uk' }]);
    prisma.userBranch.findMany.mockResolvedValue([]);
    await expect(service.upload(file, {}, 'outsider')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.marketingAsset.create).not.toHaveBeenCalled();
  });
  it("does not return another scope's file", async () => {
    prisma.marketingAsset.findFirst.mockResolvedValue(null);
    await expect(service.file('other-id', 'user-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.marketingAsset.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'other-id', scopeKey: 'legacy' },
      }),
    );
  });
});

import { BadRequestException } from '@nestjs/common';
import { validateMarketingUpload } from './media-validation';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO2tS0cAAAAASUVORK5CYII=',
  'base64',
);
const file = (
  overrides: Partial<{
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  }> = {},
) => ({
  originalname: 'travel.png',
  mimetype: 'image/png',
  size: png.length,
  buffer: png,
  ...overrides,
});

describe('marketing media validation', () => {
  it('accepts an image with detected MIME and dimensions', () => {
    expect(validateMarketingUpload(file())).toEqual({
      fileName: 'travel.png',
      mimeType: 'image/png',
      fileSize: png.length,
      width: 1,
      height: 1,
    });
  });
  it('rejects extension, MIME and path mismatch', () => {
    expect(() =>
      validateMarketingUpload(file({ originalname: 'travel.jpg' })),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMarketingUpload(file({ mimetype: 'image/jpeg' })),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMarketingUpload(file({ originalname: '../travel.png' })),
    ).toThrow(BadRequestException);
  });
  it('rejects incomplete and oversized files', () => {
    expect(() =>
      validateMarketingUpload(file({ size: png.length - 1 })),
    ).toThrow(BadRequestException);
    expect(() =>
      validateMarketingUpload(file({ size: 10 * 1024 * 1024 + 1 })),
    ).toThrow(BadRequestException);
  });
  it('recognizes lossless WebP dimensions', () => {
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0);
    webp.write('WEBP', 8);
    webp.write('VP8L', 12);
    webp[20] = 0x2f;
    expect(
      validateMarketingUpload(
        file({
          originalname: 'image.webp',
          mimetype: 'image/webp',
          size: webp.length,
          buffer: webp,
        }),
      ),
    ).toMatchObject({ mimeType: 'image/webp', width: 1, height: 1 });
  });
});

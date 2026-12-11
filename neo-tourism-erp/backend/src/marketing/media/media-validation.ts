import { BadRequestException } from '@nestjs/common';

export type MarketingUpload = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

const maximum = 10 * 1024 * 1024;

export function validateMarketingUpload(file?: MarketingUpload) {
  if (!file?.buffer?.length || file.size !== file.buffer.length)
    throw new BadRequestException('A complete media file is required.');
  if (file.size > maximum)
    throw new BadRequestException('Marketing media is limited to 10 MB.');
  const name = file.originalname.trim();
  if (
    !name ||
    name.length > 180 ||
    /[\\/]/.test(name) ||
    [...name].some((char) => char.charCodeAt(0) < 32) ||
    name.includes('..')
  )
    throw new BadRequestException('Invalid media filename.');
  const lower = name.toLowerCase();
  const b = file.buffer;
  let mimeType: string;
  let width: number | undefined;
  let height: number | undefined;
  if (
    b.length >= 24 &&
    b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  ) {
    mimeType = 'image/png';
    width = b.readUInt32BE(16);
    height = b.readUInt32BE(20);
    if (!lower.endsWith('.png'))
      throw new BadRequestException(
        'Media extension does not match file content.',
      );
  } else if (b.length >= 16 && b[0] === 0xff && b[1] === 0xd8) {
    mimeType = 'image/jpeg';
    if (!/\.(jpe?g)$/.test(lower))
      throw new BadRequestException(
        'Media extension does not match file content.',
      );
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        i += 2;
        continue;
      }
      if (marker === 0xda) break;
      const length = b.readUInt16BE(i + 2);
      if (length < 2 || i + 2 + length > b.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker)) {
        height = b.readUInt16BE(i + 5);
        width = b.readUInt16BE(i + 7);
        break;
      }
      i += 2 + length;
    }
  } else if (
    b.length >= 30 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  ) {
    mimeType = 'image/webp';
    if (!lower.endsWith('.webp'))
      throw new BadRequestException(
        'Media extension does not match file content.',
      );
    const webpChunk = b.toString('ascii', 12, 16);
    if (webpChunk === 'VP8X') {
      width = 1 + b.readUIntLE(24, 3);
      height = 1 + b.readUIntLE(27, 3);
    } else if (
      webpChunk === 'VP8 ' &&
      b[23] === 0x9d &&
      b[24] === 0x01 &&
      b[25] === 0x2a
    ) {
      width = b.readUInt16LE(26) & 0x3fff;
      height = b.readUInt16LE(28) & 0x3fff;
    } else if (webpChunk === 'VP8L' && b[20] === 0x2f) {
      width = 1 + b[21] + ((b[22] & 0x3f) << 8);
      height = 1 + (b[22] >> 6) + (b[23] << 2) + ((b[24] & 0x0f) << 10);
    }
  } else if (b.length >= 16 && b.toString('ascii', 4, 8) === 'ftyp') {
    mimeType = 'video/mp4';
    if (!lower.endsWith('.mp4'))
      throw new BadRequestException(
        'Media extension does not match file content.',
      );
  } else {
    throw new BadRequestException(
      'Only JPEG, PNG, WebP and MP4 media are accepted.',
    );
  }
  if (file.mimetype.toLowerCase() !== mimeType)
    throw new BadRequestException(
      'Declared media type does not match file content.',
    );
  if (
    mimeType.startsWith('image/') &&
    (!width || !height || width * height > 40_000_000)
  )
    throw new BadRequestException(
      'Image dimensions are missing or exceed 40 megapixels.',
    );
  return { fileName: name, mimeType, fileSize: file.size, width, height };
}

import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  ParsedEmail,
  ParsedEmailAttachment,
} from './supplier-import.types';

interface MimePart {
  headers: Record<string, string>;
  body: string;
}

@Injectable()
export class EmlParser {
  parse(content: Buffer): ParsedEmail {
    if (!content.length || content.length > 5 * 1024 * 1024)
      throw new BadRequestException(
        'EML file must be between 1 byte and 5 MB.',
      );
    if (content.includes(0))
      throw new BadRequestException('Binary MSG files are not supported.');
    const source = content.toString('utf8').replace(/\r\n?/g, '\n');
    const root = this.part(source);
    if (
      !root.headers.from &&
      !root.headers.subject &&
      !root.headers['message-id']
    )
      throw new BadRequestException(
        'The file is not a supported RFC 822 email.',
      );
    const leaves = this.leaves(root);
    const attachments: ParsedEmailAttachment[] = [];
    let plain = '';
    let html = '';
    const warnings: string[] = [];
    for (const leaf of leaves) {
      const type = this.mediaType(leaf.headers['content-type']);
      const disposition = leaf.headers['content-disposition'] ?? '';
      const fileName = this.fileName(disposition, leaf.headers['content-type']);
      const decoded = this.decode(
        leaf.body,
        leaf.headers['content-transfer-encoding'],
      );
      if (fileName || /attachment/i.test(disposition)) {
        if (!fileName) {
          warnings.push('An unnamed attachment was ignored.');
          continue;
        }
        attachments.push({ fileName, fileType: type, content: decoded });
      } else if (type === 'text/plain') {
        plain += `${decoded.toString('utf8')}\n`;
      } else if (type === 'text/html') {
        html += `${decoded.toString('utf8')}\n`;
      }
    }
    const normalizedText = this.normalizeText(plain || this.htmlText(html));
    if (!normalizedText)
      warnings.push('No readable plain-text or HTML email body was found.');
    return {
      messageId: this.cleanHeader(root.headers['message-id']),
      subject: this.cleanHeader(root.headers.subject),
      sender: this.cleanHeader(root.headers.from),
      normalizedText,
      attachments,
      warnings,
    };
  }

  normalizeText(value: string) {
    return value
      .replaceAll(String.fromCharCode(0), '')
      .replace(/[\t ]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  private part(source: string): MimePart {
    const split = source.search(/\n\s*\n/);
    const headerText = split >= 0 ? source.slice(0, split) : source;
    const body = split >= 0 ? source.slice(split).replace(/^\n\s*\n/, '') : '';
    const unfolded = headerText.replace(/\n[\t ]+/g, ' ');
    const headers: Record<string, string> = {};
    for (const line of unfolded.split('\n')) {
      const separator = line.indexOf(':');
      if (separator <= 0) continue;
      headers[line.slice(0, separator).trim().toLowerCase()] = line
        .slice(separator + 1)
        .trim();
    }
    return { headers, body };
  }

  private leaves(part: MimePart): MimePart[] {
    const boundary = part.headers['content-type']?.match(
      /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i,
    );
    const value = boundary?.[1] ?? boundary?.[2];
    if (!value) return [part];
    return part.body
      .split(`--${value}`)
      .slice(1)
      .filter((item) => !item.trim().startsWith('--'))
      .flatMap((item) => this.leaves(this.part(item.replace(/^\n|\n$/g, ''))));
  }

  private decode(body: string, encoding = '') {
    if (/base64/i.test(encoding))
      return Buffer.from(body.replace(/\s+/g, ''), 'base64');
    if (/quoted-printable/i.test(encoding)) {
      const value = body
        .replace(/=\n/g, '')
        .replace(/=([0-9A-F]{2})/gi, (_, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16)),
        );
      return Buffer.from(value, 'utf8');
    }
    return Buffer.from(body, 'utf8');
  }

  private mediaType(value = 'text/plain') {
    return (
      value.split(';')[0].trim().toLowerCase() || 'application/octet-stream'
    );
  }

  private fileName(...values: Array<string | undefined>) {
    for (const value of values) {
      const match = value?.match(
        /(?:filename|name)\s*=\s*(?:"([^"]+)"|([^;\s]+))/i,
      );
      if (match)
        return (match[1] ?? match[2]).split(/[\\/]/).pop()!.slice(0, 255);
    }
    return null;
  }

  private htmlText(value: string) {
    return value
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<(?:br|\/p|\/div|\/tr|\/li)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'");
  }

  private cleanHeader(value?: string) {
    return (
      value
        ?.replace(/[\r\n]/g, ' ')
        .trim()
        .slice(0, 500) || null
    );
  }
}

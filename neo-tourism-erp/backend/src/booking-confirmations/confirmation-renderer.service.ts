import { BadRequestException, Injectable } from '@nestjs/common';

export const BOOKING_CONFIRMATION_PLACEHOLDERS = [
  'customerName',
  'bookingReference',
  'agentName',
  'agentTeam',
  'companyName',
  'passengerTable',
  'passengerText',
  'itineraryHtml',
  'itineraryText',
  'rawGdsText',
  'servicesHtml',
  'servicesText',
  'bookingStatus',
  'ticketStatus',
  'paymentStatus',
  'customerConfirmationStatus',
  'priceSummaryHtml',
  'priceSummaryText',
  'paymentInstructions',
  'financialProtection',
  'travelRequirements',
  'customerAction',
  'additionalNotes',
  'agentSignature',
] as const;

type Placeholder = (typeof BOOKING_CONFIRMATION_PLACEHOLDERS)[number];

const allowed = new Set<string>(BOOKING_CONFIRMATION_PLACEHOLDERS);
const placeholderPattern = /{{\s*([A-Za-z][A-Za-z0-9]*)\s*}}/g;

@Injectable()
export class ConfirmationRendererService {
  validate(subject: string, html: string, text: string) {
    const values = [subject, html, text];
    const invalid = new Set<string>();
    for (const value of values) {
      for (const match of value.matchAll(placeholderPattern)) {
        if (!allowed.has(match[1])) invalid.add(match[1]);
      }
    }
    if (invalid.size)
      throw new BadRequestException(
        `Unsupported template placeholders: ${[...invalid].join(', ')}.`,
      );
  }

  sanitizeHtml(value: string) {
    return value
      .replace(
        /<(script|style|iframe|object|embed|form|svg|math)[^>]*>[\s\S]*?<\/\1\s*>/gi,
        '',
      )
      .replace(
        /<(script|style|iframe|object|embed|form|input|button|link|meta|base)[^>]*\/?\s*>/gi,
        '',
      )
      .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(
        /\s+(href|src)\s*=\s*(["'])\s*(?:javascript|data):[^"']*\2/gi,
        '',
      );
  }

  render(
    subject: string,
    html: string,
    text: string,
    values: Record<Placeholder, string>,
  ) {
    this.validate(subject, html, text);
    const apply = (source: string) =>
      source.replace(
        placeholderPattern,
        (_, name: string) => values[name as Placeholder] ?? '',
      );
    const rendered = {
      subject: decodeTextEntities(apply(subject)).trim(),
      html: this.sanitizeHtml(apply(html)).trim(),
      text: decodeTextEntities(apply(text)).trim(),
    };
    const unresolved = [rendered.subject, rendered.html, rendered.text].flatMap(
      (value) =>
        [...value.matchAll(placeholderPattern)].map((match) => match[1]),
    );
    if (unresolved.length)
      throw new BadRequestException(
        `Unresolved template placeholders: ${[...new Set(unresolved)].join(', ')}.`,
      );
    return rendered;
  }
}

function decodeTextEntities(value: string) {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#039;', "'")
    .replaceAll('&amp;', '&');
}

export function escapeHtml(
  value: string | number | boolean | null | undefined,
) {
  const text = value == null ? '' : String(value);
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

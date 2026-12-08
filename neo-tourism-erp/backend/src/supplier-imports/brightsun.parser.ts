import { Injectable } from '@nestjs/common';
import { AmadeusPnrParser } from '../pnr/amadeus-pnr.parser';
import type {
  SupplierExtraction,
  SupplierPassenger,
  SupplierTicket,
} from './supplier-import.types';

export const BRIGHTSUN_PARSER_VERSION = 'brightsun-text-1.0.0';

@Injectable()
export class BrightsunParser {
  constructor(private readonly pnrParser: AmadeusPnrParser) {}

  supports(text: string) {
    return (
      /\bBrightsun\b/i.test(text) &&
      /\b(?:IBE|Supplier)\s+(?:Booking\s+)?Reference\b/i.test(text)
    );
  }

  parse(text: string, referenceYear?: number): SupplierExtraction {
    const normalized = text.replace(/\r\n?/g, '\n').trim();
    const warnings: string[] = [];
    const supplierName =
      this.value(normalized, /Supplier(?: Name)?\s*:\s*([^\n]+)/i) ??
      (/\bBrightsun\b/i.test(normalized) ? 'Brightsun' : null);
    if (!this.supports(normalized))
      warnings.push(
        'Supplier format was not confidently identified as Brightsun.',
      );
    const passengers = this.passengers(normalized);
    const tickets = this.tickets(normalized);
    let itinerary = null;
    try {
      const parsed = this.pnrParser.parse(normalized, referenceYear);
      if (parsed.segments.length) itinerary = parsed;
      warnings.push(...parsed.warnings);
    } catch {
      warnings.push('No supported Amadeus-style itinerary block was found.');
    }
    const amount = normalized.match(
      /(?:Supplier(?:-reported)? Amount|Booking Amount|Total)\s*:\s*([A-Z]{3})\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
    );
    const provisional =
      /\b(?:provisional|subject to change|not guaranteed)\b/i.test(normalized);
    return {
      supplierName,
      supplierAccountCode: this.value(
        normalized,
        /(?:Supplier )?(?:Account|Company) Code\s*:\s*([A-Z0-9_-]+)/i,
      ),
      supplierBookingReference: this.value(
        normalized,
        /Supplier(?: Booking)? Reference\s*:\s*([A-Z0-9_-]+)/i,
      ),
      ibeReference: this.value(
        normalized,
        /IBE(?: Booking)? Reference\s*:\s*([A-Z0-9_-]+)/i,
      ),
      airlinePnr:
        this.value(normalized, /(?:Airline )?PNR\s*:\s*([A-Z0-9]{5,8})/i) ??
        itinerary?.pnr ??
        null,
      bookingDate: this.date(
        this.value(normalized, /Booking Date\s*:\s*([^\n]+)/i),
      ),
      reportedAmount: amount?.[2] ?? null,
      reportedCurrency: amount?.[1]?.toUpperCase() ?? null,
      amountProvisional: provisional,
      passengers,
      tickets,
      itinerary,
      bookingStatus: this.value(normalized, /Booking Status\s*:\s*([^\n]+)/i),
      ticketIssuanceStatus: this.value(
        normalized,
        /Ticket(?: Issuance)? Status\s*:\s*([^\n]+)/i,
      ),
      conditions: this.lines(
        normalized,
        /^(?:Condition|Terms?)\s*:\s*(.+)$/gim,
      ),
      remarks: this.lines(normalized, /^(?:Remark|Note)\s*:\s*(.+)$/gim),
      warnings: [...new Set(warnings)],
    };
  }

  private passengers(text: string): SupplierPassenger[] {
    const result: SupplierPassenger[] = [];
    const pattern =
      /^(?:Passenger|Pax)\s*:\s*(?:(MR|MRS|MS|MISS|MSTR|MASTER|DR)\s+)?([A-Z][A-Z '-]+)\/([A-Z][A-Z '-]+)(?:\s*\((ADT|CHD|INF)\))?/gim;
    for (const match of text.matchAll(pattern)) {
      const given = match[3].trim().split(/\s+/);
      result.push({
        title: match[1]?.toUpperCase() ?? null,
        firstName: given[0],
        middleName: given.slice(1).join(' ') || null,
        lastName: match[2].trim(),
        passengerType:
          match[4]?.toUpperCase() === 'CHD'
            ? 'CHILD'
            : match[4]?.toUpperCase() === 'INF'
              ? 'INFANT'
              : 'ADULT',
      });
    }
    return result;
  }

  private tickets(text: string): SupplierTicket[] {
    const result: SupplierTicket[] = [];
    const pattern =
      /^(?:E-?Ticket|Ticket)\s*:\s*(?:(.+?)\s+-\s+)?([0-9]{3}-?[0-9]{10}|[A-Z0-9-]{8,20})(?:\s+([A-Z]{2}))?(?:\s+(ISSUED|VOIDED|CANCELLED|REPLACED))?$/gim;
    for (const match of text.matchAll(pattern)) {
      result.push({
        passengerName: match[1]?.trim() ?? null,
        ticketNumber: match[2].trim(),
        airlineCode: match[3]?.toUpperCase() ?? null,
        issuedAt: null,
        status:
          (match[4]?.toUpperCase() as SupplierTicket['status']) ?? 'ISSUED',
      });
    }
    return result;
  }

  private value(text: string, pattern: RegExp) {
    return text.match(pattern)?.[1]?.trim() || null;
  }

  private lines(text: string, pattern: RegExp) {
    return [...text.matchAll(pattern)].map((match) => match[1].trim());
  }

  private date(value: string | null) {
    if (!value) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
}

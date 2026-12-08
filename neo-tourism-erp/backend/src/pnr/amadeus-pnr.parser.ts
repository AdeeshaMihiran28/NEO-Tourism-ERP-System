import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AIRLINES, AIRPORTS, CABIN_BY_CLASS } from './reference-data';
import type {
  ParsedFlightSegment,
  ParsedPnr,
  ParsedPnrPassenger,
} from './pnr.types';

export const PNR_PARSER_VERSION = 'amadeus-cryptic-1.0.0';
const MONTHS: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

interface DateParts {
  year: number;
  month: number;
  day: number;
}

@Injectable()
export class AmadeusPnrParser {
  parse(rawText: string, referenceYear?: number): ParsedPnr {
    const text = rawText.replace(/\r\n?/g, '\n').trim();
    if (text.length < 8)
      throw new BadRequestException('PNR text is incomplete.');
    const lines = text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const warnings: string[] = [];
    const passengers = this.passengers(lines);
    const segments = this.segments(lines, referenceYear, warnings);
    if (!passengers.length)
      warnings.push('No passenger names were recognized.');
    if (!segments.length)
      warnings.push('No supported Amadeus flight segments were recognized.');
    const pnr = this.pnr(lines);
    if (!pnr) warnings.push('Booking reference was not recognized.');
    if (!referenceYear && segments.some((segment) => !segment.departureUtc))
      warnings.push(
        'Select and review the travel year before applying this PNR.',
      );
    return {
      format: 'AMADEUS_CRYPTOGRAPHIC',
      parserVersion: PNR_PARSER_VERSION,
      pnr,
      bookingCreationDate: null,
      passengers,
      segments: this.groupJourneys(segments),
      warnings: [...new Set(warnings)],
      requiresReview:
        warnings.length > 0 ||
        passengers.some((passenger) => passenger.warnings.length > 0) ||
        segments.some((segment) => segment.warnings.length > 0),
    };
  }

  fingerprint(rawText: string) {
    return createHash('sha256')
      .update(rawText.replace(/\s+/g, ' ').trim().toUpperCase())
      .digest('hex');
  }

  recalculate(segments: ParsedFlightSegment[]) {
    const warnings: string[] = [];
    for (const segment of segments) {
      segment.marketingAirlineCode = segment.marketingAirlineCode.toUpperCase();
      segment.marketingAirlineName =
        AIRLINES[segment.marketingAirlineCode] ?? null;
      if (segment.operatingCarrierCode) {
        segment.operatingCarrierCode =
          segment.operatingCarrierCode.toUpperCase();
        segment.operatingCarrierName =
          AIRLINES[segment.operatingCarrierCode] ?? null;
      }
      segment.departureAirportCode = segment.departureAirportCode.toUpperCase();
      segment.arrivalAirportCode = segment.arrivalAirportCode.toUpperCase();
      const departure = AIRPORTS[segment.departureAirportCode];
      const arrival = AIRPORTS[segment.arrivalAirportCode];
      segment.departureAirportName = departure?.name ?? null;
      segment.departureCity = departure?.city ?? null;
      segment.departureCountry = departure?.country ?? null;
      segment.departureTimeZone = departure?.timeZone ?? null;
      segment.arrivalAirportName = arrival?.name ?? null;
      segment.arrivalCity = arrival?.city ?? null;
      segment.arrivalCountry = arrival?.country ?? null;
      segment.arrivalTimeZone = arrival?.timeZone ?? null;
      segment.warnings = [];
      if (!departure)
        segment.warnings.push(
          `Unknown departure airport ${segment.departureAirportCode}.`,
        );
      if (!arrival)
        segment.warnings.push(
          `Unknown arrival airport ${segment.arrivalAirportCode}.`,
        );
      if (!segment.marketingAirlineName)
        segment.warnings.push(
          `Unknown airline ${segment.marketingAirlineCode}.`,
        );
      segment.departureUtc = departure
        ? this.toUtc(
            segment.departureLocal,
            departure.timeZone,
            segment.warnings,
          )
        : null;
      segment.arrivalUtc = arrival
        ? this.toUtc(segment.arrivalLocal, arrival.timeZone, segment.warnings)
        : null;
      segment.durationMinutes =
        segment.departureUtc && segment.arrivalUtc
          ? Math.round(
              (Date.parse(segment.arrivalUtc) -
                Date.parse(segment.departureUtc)) /
                60_000,
            )
          : null;
      if (segment.durationMinutes !== null && segment.durationMinutes <= 0) {
        segment.warnings.push(
          'Arrival does not follow departure; review dates and time zones.',
        );
        segment.durationMinutes = null;
      }
      segment.overnightDayOffset = Math.round(
        (Date.parse(`${segment.arrivalLocal}:00Z`) -
          Date.parse(`${segment.departureLocal}:00Z`)) /
          86_400_000,
      );
      warnings.push(...segment.warnings);
    }
    return {
      segments: this.groupJourneys(segments),
      warnings: [...new Set(warnings)],
    };
  }

  private pnr(lines: string[]) {
    for (const line of lines) {
      const labelled = line.match(
        /\b(?:PNR|RECORD LOCATOR)\s*[:/-]?\s*([A-Z0-9]{5,8})\b/i,
      );
      if (labelled) return labelled[1].toUpperCase();
      if (line.startsWith('RP/')) {
        const candidate = line.match(/(?:\s|\/)([A-Z0-9]{6})\s*$/);
        if (candidate) return candidate[1].toUpperCase();
      }
    }
    return null;
  }

  private passengers(lines: string[]): ParsedPnrPassenger[] {
    const result: ParsedPnrPassenger[] = [];
    const pattern =
      /(?:^|\s)(\d+)\.\s*([A-Z][A-Z '-]+)\/([A-Z][A-Z '-]*?)(?:\s+(MR|MRS|MS|MISS|MSTR|MASTER|DR))?(?:\((CHD|INF)[^)]*\))?(?=\s+\d+\.|$)/gi;
    for (const line of lines) {
      if (/^\d+\s+[A-Z0-9]{2}\s*\d/.test(line)) continue;
      for (const match of line.matchAll(pattern)) {
        const given = match[3].trim().split(/\s+/);
        result.push({
          sequence: Number(match[1]),
          title: match[4]?.toUpperCase() ?? null,
          firstName: given[0],
          middleName: given.slice(1).join(' ') || null,
          lastName: match[2].trim(),
          passengerType:
            match[5] === 'INF'
              ? 'INFANT'
              : match[5] === 'CHD'
                ? 'CHILD'
                : 'ADULT',
          warnings: match[4] ? [] : ['Passenger title was not present.'],
        });
      }
    }
    return result.sort((left, right) => left.sequence - right.sequence);
  }

  private segments(
    lines: string[],
    referenceYear: number | undefined,
    globalWarnings: string[],
  ) {
    const result: ParsedFlightSegment[] = [];
    const pattern =
      /^(\d+)\s+([A-Z0-9]{2})\s*(\d{1,4}[A-Z]?)\s+([A-Z])\s+(\d{1,2}[A-Z]{3}(?:\d{2}|\d{4})?)\s+(?:\d\s+)?([A-Z]{3})([A-Z]{3})\s+([A-Z]{2})(\d)\s+(\d{4})\s+(\d{4})(?:\s+(\d{1,2}[A-Z]{3}(?:\d{2}|\d{4})?))?(.*)$/i;
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(pattern);
      if (!match) continue;
      const segmentWarnings: string[] = [];
      const departureDate = this.date(match[5], referenceYear, segmentWarnings);
      const arrivalDate = match[12]
        ? this.date(match[12], referenceYear, segmentWarnings)
        : departureDate;
      const departureAirport = AIRPORTS[match[6].toUpperCase()];
      const arrivalAirport = AIRPORTS[match[7].toUpperCase()];
      if (!departureAirport)
        segmentWarnings.push(
          `Unknown departure airport ${match[6].toUpperCase()}.`,
        );
      if (!arrivalAirport)
        segmentWarnings.push(
          `Unknown arrival airport ${match[7].toUpperCase()}.`,
        );
      const departureLocal = this.local(departureDate, match[10]);
      const arrivalLocal = this.local(arrivalDate, match[11]);
      const departureUtc =
        departureAirport && departureDate
          ? this.toUtc(
              departureLocal,
              departureAirport.timeZone,
              segmentWarnings,
            )
          : null;
      const arrivalUtc =
        arrivalAirport && arrivalDate
          ? this.toUtc(arrivalLocal, arrivalAirport.timeZone, segmentWarnings)
          : null;
      const durationMinutes =
        departureUtc && arrivalUtc
          ? Math.round(
              (Date.parse(arrivalUtc) - Date.parse(departureUtc)) / 60_000,
            )
          : null;
      if (durationMinutes !== null && durationMinutes <= 0)
        segmentWarnings.push(
          'Arrival does not follow departure; review dates and time zones.',
        );
      const airlineCode = match[2].toUpperCase();
      const tail = match[13] ?? '';
      const operating = `${tail} ${lines[index + 1] ?? ''}`.match(
        /OPERATED BY\s+([A-Z0-9]{2})(?:\s|$)/i,
      );
      const baggage = `${tail} ${lines[index + 1] ?? ''}`.match(
        /(?:BAG|BAGGAGE|BG)\s*[:/-]?\s*(\d+\s*(?:PC|KG|K))/i,
      );
      const additionalServices = lines
        .filter((line) => /^SSR\s+/i.test(line))
        .map((line) => line.slice(0, 250));
      const segment: ParsedFlightSegment = {
        sequence: Number(match[1]),
        journeyIndex: 1,
        journeyType: 'OUTBOUND',
        marketingAirlineCode: airlineCode,
        marketingAirlineName: AIRLINES[airlineCode] ?? null,
        operatingCarrierCode: operating?.[1]?.toUpperCase() ?? null,
        operatingCarrierName: operating
          ? (AIRLINES[operating[1].toUpperCase()] ?? null)
          : null,
        flightNumber: match[3].toUpperCase(),
        reservationClass: match[4].toUpperCase(),
        cabinClass: CABIN_BY_CLASS[match[4].toUpperCase()] ?? null,
        departureAirportCode: match[6].toUpperCase(),
        departureAirportName: departureAirport?.name ?? null,
        departureCity: departureAirport?.city ?? null,
        departureCountry: departureAirport?.country ?? null,
        departureTimeZone: departureAirport?.timeZone ?? null,
        departureLocal,
        departureUtc,
        departureTerminal: this.terminal(tail, 'DEP'),
        arrivalAirportCode: match[7].toUpperCase(),
        arrivalAirportName: arrivalAirport?.name ?? null,
        arrivalCity: arrivalAirport?.city ?? null,
        arrivalCountry: arrivalAirport?.country ?? null,
        arrivalTimeZone: arrivalAirport?.timeZone ?? null,
        arrivalLocal,
        arrivalUtc,
        arrivalTerminal: this.terminal(tail, 'ARR'),
        durationMinutes:
          durationMinutes && durationMinutes > 0 ? durationMinutes : null,
        layoverMinutes: null,
        overnightDayOffset:
          departureDate && arrivalDate
            ? Math.round(
                (Date.UTC(
                  arrivalDate.year,
                  arrivalDate.month - 1,
                  arrivalDate.day,
                ) -
                  Date.UTC(
                    departureDate.year,
                    departureDate.month - 1,
                    departureDate.day,
                  )) /
                  86_400_000,
              )
            : null,
        reservationStatus: match[8].toUpperCase(),
        bookedSeats: Number(match[9]),
        aircraft:
          tail.match(/\b(?:AIRCRAFT|EQP)\s*[:/-]?\s*([A-Z0-9]{2,5})\b/i)?.[1] ??
          null,
        baggageStatus: baggage ? 'INCLUDED' : 'UNKNOWN',
        baggageAllowance: baggage?.[1].replace(/\s+/g, '') ?? null,
        handBaggage: null,
        meal:
          tail
            .match(
              /\bMEAL\s*[:/-]?\s*([A-Z0-9 ]{1,20}?)(?=\s+(?:BAG|BAGGAGE|BG|OPERATED|EQP|AIRCRAFT|DEP|ARR)\b|$)/i,
            )?.[1]
            ?.trim() ?? null,
        additionalServices,
        warnings: segmentWarnings,
      };
      if (!AIRLINES[airlineCode])
        segmentWarnings.push(`Unknown airline ${airlineCode}.`);
      result.push(segment);
      globalWarnings.push(...segmentWarnings);
    }
    return result.sort((left, right) => left.sequence - right.sequence);
  }

  private date(
    token: string,
    referenceYear: number | undefined,
    warnings: string[],
  ): DateParts | null {
    const match = token
      .toUpperCase()
      .match(/^(\d{1,2})([A-Z]{3})(\d{2}|\d{4})?$/);
    if (!match || !MONTHS[match[2]]) {
      warnings.push(`Invalid travel date ${token}.`);
      return null;
    }
    const parsedYear = match[3]
      ? match[3].length === 2
        ? 2000 + Number(match[3])
        : Number(match[3])
      : referenceYear;
    if (!parsedYear) return null;
    return { year: parsedYear, month: MONTHS[match[2]], day: Number(match[1]) };
  }

  private local(date: DateParts | null, time: string) {
    if (!date) return `UNRESOLVED-${time}`;
    return `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}T${time.slice(0, 2)}:${time.slice(2)}`;
  }

  private toUtc(local: string, timeZone: string, warnings: string[]) {
    const match = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!match) return null;
    const wanted = match.slice(1).map(Number);
    let instant = Date.UTC(
      wanted[0],
      wanted[1] - 1,
      wanted[2],
      wanted[3],
      wanted[4],
    );
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(new Date(instant));
        const values = Object.fromEntries(
          parts.map((part) => [part.type, part.value]),
        );
        const represented = Date.UTC(
          Number(values.year),
          Number(values.month) - 1,
          Number(values.day),
          Number(values.hour),
          Number(values.minute),
        );
        instant +=
          Date.UTC(
            ...([wanted[0], wanted[1] - 1, wanted[2], wanted[3], wanted[4]] as [
              number,
              number,
              number,
              number,
              number,
            ]),
          ) - represented;
      }
      return new Date(instant).toISOString();
    } catch {
      warnings.push(`Time zone ${timeZone} could not be evaluated.`);
      return null;
    }
  }

  private terminal(tail: string, direction: 'DEP' | 'ARR') {
    return (
      tail.match(
        new RegExp(
          `${direction}(?:ARTURE|IVAL)?\\s+T(?:ERMINAL)?\\s*([A-Z0-9]+)`,
          'i',
        ),
      )?.[1] ?? null
    );
  }

  private groupJourneys(segments: ParsedFlightSegment[]) {
    let journeyIndex = 1;
    segments.forEach((segment, index) => {
      if (index > 0) {
        const previous = segments[index - 1];
        const layover =
          previous.arrivalUtc && segment.departureUtc
            ? Math.round(
                (Date.parse(segment.departureUtc) -
                  Date.parse(previous.arrivalUtc)) /
                  60_000,
              )
            : null;
        segment.layoverMinutes =
          layover !== null && layover >= 0 ? layover : null;
        if (
          previous.arrivalAirportCode !== segment.departureAirportCode ||
          layover === null ||
          layover > 24 * 60
        )
          journeyIndex += 1;
      }
      segment.journeyIndex = journeyIndex;
    });
    const origin = segments[0]?.departureAirportCode;
    segments.forEach((segment) => {
      segment.journeyType =
        segment.journeyIndex === 1
          ? 'OUTBOUND'
          : segment.arrivalAirportCode === origin
            ? 'RETURN'
            : 'MULTI_CITY';
    });
    return segments;
  }
}

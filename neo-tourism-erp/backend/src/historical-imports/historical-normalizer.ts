import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { OperationalProfitService } from '../accounts/services/operational-profit.service';
import {
  HEADER_ALIASES,
  HISTORICAL_FIELDS,
  type DateOrder,
  type HistoricalField,
  type HistoricalMapping,
} from './historical-import.types';

export interface NormalizedHistoricalRow {
  folderNumber?: string;
  folderNumberCanonical?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerReference?: string;
  leadPassengerName?: string;
  additionalPassengers?: string[];
  salesAgentName?: string;
  adminAgentName?: string;
  monthOfSale?: string;
  bookingDate?: string;
  monthCompleted?: string;
  travelDate?: string;
  returnDate?: string;
  destination?: string;
  marketingDestination?: string;
  repeatReferral?: string;
  reservationDetails?: string;
  productsBooked?: string[];
  supplierNames?: string[];
  bookingReference?: string;
  pnr?: string;
  paymentMethod?: string;
  currency?: string;
  chargingAmount?: string;
  recordedRevenue?: string;
  supplierCost?: string;
  adminFee?: string;
  cardProcessingSurcharge?: string;
  passengerCreditNote?: string;
  importedProfit?: string;
  calculatedProfit?: string;
  profitDifference?: string;
  requiresFinancialReview?: boolean;
}

@Injectable()
export class HistoricalNormalizer {
  constructor(private readonly profit: OperationalProfitService) {}

  mapping(headers: string[], supplied?: string): HistoricalMapping {
    if (supplied) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(supplied);
      } catch {
        throw new BadRequestException('Column mapping must be valid JSON.');
      }
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
        throw new BadRequestException('Column mapping must be a JSON object.');
      }
      const allowedFields = new Set<string>(HISTORICAL_FIELDS);
      const result: HistoricalMapping = {};
      for (const [target, source] of Object.entries(parsed)) {
        if (!allowedFields.has(target) || typeof source !== 'string') {
          throw new BadRequestException(
            `Invalid column mapping for ${target}.`,
          );
        }
        if (!headers.includes(source)) {
          throw new BadRequestException(
            `Mapped column was not found: ${source}.`,
          );
        }
        result[target as HistoricalField] = source;
      }
      return result;
    }

    const normalizedHeaders = headers.map((header) => this.key(header));
    const result: HistoricalMapping = {};
    for (const target of HISTORICAL_FIELDS) {
      const aliases = HEADER_ALIASES[target].map((alias) => this.key(alias));
      const matches = normalizedHeaders
        .map((header, index) => (aliases.includes(header) ? index : -1))
        .filter((index) => index >= 0);
      if (matches.length === 1) result[target] = headers[matches[0]];
    }
    return result;
  }

  normalize(
    values: Record<string, unknown>,
    mapping: HistoricalMapping,
    dateOrder?: DateOrder,
  ) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const result: NormalizedHistoricalRow = {};
    const source = (field: HistoricalField) =>
      mapping[field] ? values[mapping[field]] : undefined;

    const folder = this.text(source('folderNumber'));
    if (!folder) errors.push('Folder number is required.');
    else {
      result.folderNumber = folder;
      result.folderNumberCanonical = this.canonicalFolder(folder);
    }

    for (const field of [
      'customerName',
      'customerEmail',
      'customerPhone',
      'customerReference',
      'leadPassengerName',
      'salesAgentName',
      'adminAgentName',
      'monthOfSale',
      'monthCompleted',
      'destination',
      'marketingDestination',
      'repeatReferral',
      'reservationDetails',
      'bookingReference',
      'pnr',
      'paymentMethod',
    ] as const) {
      const value = this.text(source(field));
      if (value) result[field] = value;
    }

    for (const field of ['bookingDate', 'travelDate', 'returnDate'] as const) {
      const parsed = this.date(source(field), dateOrder);
      if (parsed.error) errors.push(`${this.label(field)}: ${parsed.error}`);
      else if (parsed.value) result[field] = parsed.value;
    }

    const currency = this.text(source('currency'))?.toUpperCase();
    if (currency) {
      if (/^[A-Z]{3}$/.test(currency)) result.currency = currency;
      else errors.push('Currency must be an explicit three-letter code.');
    }

    for (const field of [
      'chargingAmount',
      'recordedRevenue',
      'supplierCost',
      'adminFee',
      'cardProcessingSurcharge',
      'passengerCreditNote',
      'importedProfit',
    ] as const) {
      const parsed = this.money(source(field));
      if (parsed.error) errors.push(`${this.label(field)}: ${parsed.error}`);
      else if (parsed.value) result[field] = parsed.value;
    }

    const products = this.products(source('productsBooked'));
    if (products.values.length > 0) result.productsBooked = products.values;
    warnings.push(...products.warnings);

    const additionalPassengers = this.list(source('additionalPassengers'));
    if (additionalPassengers.length > 0) {
      result.additionalPassengers = additionalPassengers;
    }
    const supplierNames = this.list(source('supplierNames'));
    if (supplierNames.length > 0) {
      result.supplierNames = supplierNames;
      warnings.push('Supplier names require authorized matching review.');
    }

    if (result.recordedRevenue && result.supplierCost) {
      const calculated = this.profit.calculate({
        revenue: new Prisma.Decimal(result.recordedRevenue),
        costOfSale: new Prisma.Decimal(result.supplierCost),
        cardProcessingSurcharge: new Prisma.Decimal(
          result.cardProcessingSurcharge ?? 0,
        ),
      }).totalProfit;
      result.calculatedProfit = calculated.toFixed(2);
      if (result.importedProfit) {
        const difference = new Prisma.Decimal(result.importedProfit)
          .minus(calculated)
          .toDecimalPlaces(2);
        result.profitDifference = difference.toFixed(2);
        result.requiresFinancialReview = !difference.isZero();
        if (!difference.isZero()) {
          warnings.push('Imported profit differs from calculated profit.');
        }
      }
    } else if (result.importedProfit) {
      warnings.push(
        'Profit could not be recalculated without explicit revenue and supplier cost.',
      );
    }

    if (!result.customerName && !result.leadPassengerName) {
      warnings.push('No customer or lead passenger name is available.');
    }
    if (!result.currency && this.hasMoney(result)) {
      warnings.push('Currency is missing and was not inferred.');
    }

    const fingerprint = createHash('sha256')
      .update(JSON.stringify(this.sorted(result)))
      .digest('hex');
    return { normalized: result, errors, warnings, fingerprint };
  }

  private canonicalFolder(value: string) {
    const trimmed = value.trim().toUpperCase();
    const match = trimmed.match(/^(.*?)(\d+)$/);
    if (!match) return trimmed;
    return `${match[1]}${match[2].replace(/^0+(?=\d)/, '')}`;
  }

  private date(value: unknown, order?: DateOrder) {
    if (value === null || value === undefined || value === '') return {};
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value < 1 || value > 2_958_465) {
        return { error: 'invalid Excel serial date.' };
      }
      const date = new Date(
        Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000,
      );
      return { value: date.toISOString().slice(0, 10) };
    }
    const text = this.scalarString(value).trim();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
    if (iso) return this.validDate(+iso[1], +iso[2], +iso[3]);
    const parts = text.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/);
    if (!parts) return { error: 'unsupported or incomplete date.' };
    const numbers = parts.slice(1).map(Number);
    let year: number;
    let month: number;
    let day: number;
    if (numbers[0] > 999) [year, month, day] = numbers;
    else {
      if (!order && numbers[0] <= 12 && numbers[1] <= 12) {
        return { error: 'ambiguous date; select DMY, MDY or YMD.' };
      }
      const resolved = order ?? (numbers[0] > 12 ? 'DMY' : 'MDY');
      if (resolved === 'DMY') [day, month, year] = numbers;
      else if (resolved === 'MDY') [month, day, year] = numbers;
      else [year, month, day] = numbers;
    }
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    return this.validDate(year, month, day);
  }

  private validDate(year: number, month: number, day: number) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return { error: 'invalid calendar date.' };
    }
    return { value: date.toISOString().slice(0, 10) };
  }

  private money(value: unknown) {
    if (value === null || value === undefined || value === '') return {};
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return { error: 'invalid number.' };
      return { value: new Prisma.Decimal(value).toFixed(2) };
    }
    let text = this.scalarString(value).trim();
    const negative = /^\(.*\)$/.test(text);
    text = text.replace(/[()£$€\s]/g, '');
    if (text.includes(',') && !text.includes('.')) {
      const decimalComma = /^-?\d+,\d{1,2}$/.test(text);
      text = decimalComma ? text.replace(',', '.') : text.replace(/,/g, '');
    } else text = text.replace(/,/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(text)) return { error: 'invalid amount.' };
    try {
      const amount = new Prisma.Decimal(text);
      return { value: (negative ? amount.negated() : amount).toFixed(2) };
    } catch {
      return { error: 'invalid amount.' };
    }
  }

  private products(value: unknown) {
    const text = this.text(value);
    if (!text) return { values: [], warnings: [] };
    const values = text
      .split(/[,;|\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const known = [
      'international flight',
      'international flights',
      'budget carrier',
      'budget carriers',
      'hotel',
      'hotels',
      'transfer',
      'transfers',
      'tour',
      'tours',
    ];
    const unknown = values.filter(
      (item) => !known.includes(item.toLowerCase()),
    );
    return {
      values,
      warnings: unknown.length
        ? [
            `Unmatched product categories require review: ${unknown.join(', ')}.`,
          ]
        : [],
    };
  }

  private list(value: unknown) {
    const text = this.text(value);
    return text
      ? text
          .split(/[,;|\n]+/)
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
  }

  private text(value: unknown) {
    if (value === null || value === undefined) return undefined;
    const text = this.scalarString(value).trim();
    return text || undefined;
  }

  private scalarString(value: unknown) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (value instanceof Date) return value.toISOString();
    return '';
  }

  private hasMoney(value: NormalizedHistoricalRow) {
    return [
      value.chargingAmount,
      value.recordedRevenue,
      value.supplierCost,
      value.adminFee,
      value.cardProcessingSurcharge,
      value.passengerCreditNote,
      value.importedProfit,
    ].some((item) => item !== undefined);
  }

  private key(value: string) {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  private label(value: string) {
    return value.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  }

  private sorted(value: NormalizedHistoricalRow) {
    return Object.fromEntries(
      Object.entries(value).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    );
  }
}

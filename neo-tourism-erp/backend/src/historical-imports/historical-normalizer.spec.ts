import { OperationalProfitService } from '../accounts/services/operational-profit.service';
import { HistoricalNormalizer } from './historical-normalizer';

describe('HistoricalNormalizer', () => {
  const normalizer = new HistoricalNormalizer(new OperationalProfitService());

  it('auto-maps approved aliases and preserves display folder leading zeros', () => {
    const mapping = normalizer.mapping([
      'Folder No',
      'Date of Booking',
      'Revenue',
      'Supplier Cost',
      'Surcharge',
      'Profit',
    ]);
    const result = normalizer.normalize(
      {
        'Folder No': '03606',
        'Date of Booking': '31/12/2025',
        Revenue: '£1,000.00',
        'Supplier Cost': '700',
        Surcharge: '20',
        Profit: '275',
      },
      mapping,
      'DMY',
    );

    expect(result.normalized.folderNumber).toBe('03606');
    expect(result.normalized.folderNumberCanonical).toBe('3606');
    expect(result.normalized.bookingDate).toBe('2025-12-31');
    expect(result.normalized.calculatedProfit).toBe('280.00');
    expect(result.normalized.importedProfit).toBe('275.00');
    expect(result.normalized.profitDifference).toBe('-5.00');
    expect(result.normalized.requiresFinancialReview).toBe(true);
  });

  it('rejects ambiguous dates instead of silently choosing a locale', () => {
    const result = normalizer.normalize(
      { Folder: '101', 'Booking Date': '04/05/2024' },
      { folderNumber: 'Folder', bookingDate: 'Booking Date' },
    );

    expect(result.errors).toContain(
      'booking date: ambiguous date; select DMY, MDY or YMD.',
    );
  });

  it('preserves month-only fields and does not infer missing currency', () => {
    const result = normalizer.normalize(
      { Folder: 'ABC-0007', Month: 'March 2023', Amount: '125,50' },
      {
        folderNumber: 'Folder',
        monthOfSale: 'Month',
        chargingAmount: 'Amount',
      },
    );

    expect(result.normalized.monthOfSale).toBe('March 2023');
    expect(result.normalized.chargingAmount).toBe('125.50');
    expect(result.warnings).toContain(
      'Currency is missing and was not inferred.',
    );
  });
});

import { PassportOcrService } from './passport-ocr.service';

describe('PassportOcrService MRZ parsing', () => {
  const service = new PassportOcrService();
  const validMrz = [
    'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<',
    'L898902C36UTO7408122F1204159ZE184226B<<<<<10',
  ].join('\n');

  it('extracts a synthetic TD3 passport MRZ and validates all check digits', () => {
    const result = service.parseMrz(validMrz, 96.5);

    expect(result).toMatchObject({
      surname: 'ERIKSSON',
      givenNames: 'ANNA MARIA',
      passportNumber: 'L898902C3',
      nationality: 'UTO',
      dateOfBirth: '1974-08-12',
      passportExpiryDate: '2012-04-15',
      confidence: 96.5,
      mrzChecksumValid: true,
    });
    expect(result.warnings).toContain(
      'Manual verification is required before these values are saved.',
    );
  });

  it('flags invalid check digits and low OCR confidence', () => {
    const result = service.parseMrz(
      validMrz.replace('L898902C36', 'L898902C30'),
      60,
    );

    expect(result.mrzChecksumValid).toBe(false);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('check digits are invalid'),
        expect.stringContaining('OCR confidence is low'),
      ]),
    );
  });

  it('does not invent values when a complete MRZ is unavailable', () => {
    expect(service.parseMrz('NOT A PASSPORT', 0)).toEqual({
      confidence: 0,
      mrzChecksumValid: null,
      warnings: [
        'A complete two-line passport MRZ was not detected. Enter the missing fields manually.',
      ],
    });
  });
});

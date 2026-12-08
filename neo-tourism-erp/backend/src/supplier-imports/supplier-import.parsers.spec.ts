import { BadRequestException } from '@nestjs/common';
import { AmadeusPnrParser } from '../pnr/amadeus-pnr.parser';
import { BrightsunParser } from './brightsun.parser';
import { EmlParser } from './eml.parser';

const brightSunText = `
Brightsun Travel
Supplier Name: Brightsun
Supplier Account Code: SYNTHETIC-ACCOUNT
Supplier Booking Reference: BS-SYNTH-001
IBE Booking Reference: IBE-SYNTH-001
Airline PNR: SYNPNR
Booking Date: 2026-11-29
Supplier Amount: GBP 936.78
Passenger: MR SYNTHETIC/TRAVELLER (ADT)
E-Ticket: SYNTHETIC/TRAVELLER - 160-1234567890 CX ISSUED
Booking Status: Confirmed
Ticket Status: Issued
1.SYNTHETIC/TRAVELLER MR
2 CX 238 N 15DEC26 2 LHRHKG HK1 1200 0800 16DEC26 BAG:1PC
3 CX 919 N 16DEC26 3 HKGMNL HK1 1000 1215 16DEC26
4 CX 902 N 22DEC26 2 MNLHKG HK1 0700 0915 22DEC26
5 CX 257 N 22DEC26 2 HKGLHR HK1 1100 1700 22DEC26
Condition: Fare is subject to change until ticketed.
Remark: Synthetic fixture only.
`;

describe('Supplier import parsers', () => {
  const eml = new EmlParser();
  const parser = new BrightsunParser(new AmadeusPnrParser());

  it('extracts the synthetic Brightsun confirmation without inventing finance state', () => {
    const result = parser.parse(brightSunText, 2026);
    expect(parser.supports(brightSunText)).toBe(true);
    expect(result).toMatchObject({
      supplierName: 'Brightsun',
      supplierAccountCode: 'SYNTHETIC-ACCOUNT',
      supplierBookingReference: 'BS-SYNTH-001',
      ibeReference: 'IBE-SYNTH-001',
      airlinePnr: 'SYNPNR',
      reportedAmount: '936.78',
      reportedCurrency: 'GBP',
      amountProvisional: true,
      bookingStatus: 'Confirmed',
      ticketIssuanceStatus: 'Issued',
    });
    expect(result.passengers).toEqual([
      expect.objectContaining({
        firstName: 'TRAVELLER',
        lastName: 'SYNTHETIC',
        passengerType: 'ADULT',
      }),
    ]);
    expect(result.tickets).toEqual([
      expect.objectContaining({ ticketNumber: '160-1234567890' }),
    ]);
    expect(result.itinerary?.segments).toHaveLength(4);
  });

  it('normalizes HTML EML, strips active content and decodes safe attachments', () => {
    const pdf = Buffer.from('%PDF-1.4 synthetic ticket');
    const source = Buffer.from(
      `From: supplier@example.invalid\r\n` +
        `Message-ID: <synthetic-1@example.invalid>\r\n` +
        `Subject: Synthetic booking\r\n` +
        `Content-Type: multipart/mixed; boundary="SAFE"\r\n\r\n` +
        `--SAFE\r\nContent-Type: text/html\r\n\r\n` +
        `<html><script>steal()</script><body><b>Brightsun</b><br>IBE Booking Reference: IBE-SYNTH-001<img src="https://remote.invalid/pixel"></body></html>\r\n` +
        `--SAFE\r\nContent-Type: application/pdf; name="synthetic-eticket.pdf"\r\n` +
        `Content-Disposition: attachment; filename="synthetic-eticket.pdf"\r\n` +
        `Content-Transfer-Encoding: base64\r\n\r\n${pdf.toString('base64')}\r\n` +
        `--SAFE--\r\n`,
    );
    const result = eml.parse(source);
    expect(result.messageId).toBe('<synthetic-1@example.invalid>');
    expect(result.normalizedText).toContain('Brightsun');
    expect(result.normalizedText).not.toContain('steal()');
    expect(result.normalizedText).not.toContain('remote.invalid');
    expect(result.attachments).toEqual([
      expect.objectContaining({
        fileName: 'synthetic-eticket.pdf',
        fileType: 'application/pdf',
        content: pdf,
      }),
    ]);
  });

  it('rejects binary MSG content rather than claiming unsupported parsing', () => {
    expect(() => eml.parse(Buffer.from([0xd0, 0xcf, 0x11, 0x00]))).toThrow(
      BadRequestException,
    );
  });

  it('keeps missing values null and flags unknown suppliers for review', () => {
    const result = parser.parse('Unknown supplier\nPassenger: TEST/USER (ADT)');
    expect(result.supplierBookingReference).toBeNull();
    expect(result.reportedAmount).toBeNull();
    expect(result.itinerary).toBeNull();
    expect(result.warnings.join(' ')).toContain('not confidently identified');
  });
});

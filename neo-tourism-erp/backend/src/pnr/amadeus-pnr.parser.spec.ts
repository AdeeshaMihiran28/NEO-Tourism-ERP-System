import { BadRequestException } from '@nestjs/common';
import { AmadeusPnrParser } from './amadeus-pnr.parser';

describe('AmadeusPnrParser', () => {
  const parser = new AmadeusPnrParser();

  it('extracts multiple passengers and a one-way flight with timezone duration', () => {
    const parsed = parser.parse(`
RP/CMBNEO/ABC123
1.SMITH/JOHN MR 2.SMITH/JANE MRS(CHD)
2 EK 653 Y 15DEC26 2 CMBDXB HK2 0350 0705 15DEC26 BAG:30KG
`);
    expect(parsed.pnr).toBe('ABC123');
    expect(parsed.passengers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          firstName: 'JOHN',
          lastName: 'SMITH',
          passengerType: 'ADULT',
        }),
        expect.objectContaining({
          firstName: 'JANE',
          lastName: 'SMITH',
          passengerType: 'CHILD',
        }),
      ]),
    );
    expect(parsed.segments[0]).toEqual(
      expect.objectContaining({
        marketingAirlineName: 'Emirates',
        departureAirportCode: 'CMB',
        arrivalAirportCode: 'DXB',
        durationMinutes: 285,
        baggageAllowance: '30KG',
      }),
    );
  });

  it('groups connections, return and multi-city journeys and calculates layovers', () => {
    const parsed = parser.parse(`
PNR: RTN789
1.TEST/TRAVELLER MS
2 UL 503 Y 10JUN26 3 CMBLHR HK1 1200 1900 10JUN26
3 BA 117 Y 10JUN26 3 LHRJFK HK1 2200 0100 11JUN26
4 AA 100 Y 20JUN26 6 JFKLAX HK1 0900 1200 20JUN26
5 QF 12 Y 25JUN26 4 LAXSYD HK1 2200 0700 27JUN26
`);
    expect(parsed.segments.map((segment) => segment.journeyIndex)).toEqual([
      1, 1, 2, 3,
    ]);
    expect(parsed.segments[1].layoverMinutes).toBe(180);
    expect(parsed.segments[2].journeyType).toBe('MULTI_CITY');
  });

  it('handles explicit year boundaries and international date-line crossings', () => {
    const parsed = parser.parse(`
PNR: DATE99
1.DATE/LINE MR
2 QF 12 Y 30DEC26 3 LAXSYD HK1 2200 0700 01JAN27
`);
    expect(parsed.segments[0].departureUtc).toContain('2026-12');
    expect(parsed.segments[0].arrivalUtc).toContain('2026-12-31');
    expect(parsed.segments[0].durationMinutes).toBeGreaterThan(600);
    expect(parsed.segments[0].overnightDayOffset).toBe(2);
  });

  it('marks a later journey returning to the original airport as RETURN', () => {
    const parsed = parser.parse(`
PNR: RETURN1
1.RETURN/TRAVELLER MR
2 EK 653 Y 15DEC26 2 CMBDXB HK1 0350 0705 15DEC26
3 EK 654 Y 22DEC26 2 DXBCMB HK1 0900 1500 22DEC26
`);
    expect(parsed.segments.map((segment) => segment.journeyType)).toEqual([
      'OUTBOUND',
      'RETURN',
    ]);
  });

  it('extracts codeshare, terminal, aircraft and service details when present', () => {
    const parsed = parser.parse(`
PNR: SHARE1
1.SHARE/TEST MR
2 BA 117 J 29MAR26 7 LHRJFK HK1 1000 1300 29MAR26 DEP T5 ARR T8 EQP:789 MEAL:VGML BAG:2PC OPERATED BY AA
SSR WCHR BA HK1/P1
`);
    expect(parsed.segments[0]).toMatchObject({
      operatingCarrierCode: 'AA',
      departureTerminal: '5',
      arrivalTerminal: '8',
      aircraft: '789',
      meal: 'VGML',
      baggageAllowance: '2PC',
      baggageStatus: 'INCLUDED',
    });
    expect(parsed.segments[0].additionalServices).toEqual([
      'SSR WCHR BA HK1/P1',
    ]);
  });

  it('keeps absent terminal and baggage values explicitly unknown', () => {
    const parsed = parser.parse(`
PNR: MIN123
1.MINIMUM/TEST MR
2 UL 503 Y 10JUN26 3 CMBLHR HK1 1200 1900 10JUN26
`);
    expect(parsed.segments[0]).toMatchObject({
      departureTerminal: null,
      arrivalTerminal: null,
      baggageStatus: 'UNKNOWN',
      baggageAllowance: null,
    });
  });

  it('uses IANA rules for daylight-saving dates', () => {
    const parsed = parser.parse(`
PNR: DST123
1.CLOCK/TEST MR
2 BA 117 Y 29MAR26 7 LHRJFK HK1 1000 1300 29MAR26
`);
    expect(parsed.segments[0].durationMinutes).toBe(480);
  });

  it('flags unknown references and requires a year when dates are ambiguous', () => {
    const parsed = parser.parse(`
1.UNKNOWN/PERSON
2 ZZ 999 Y 15DEC 2 XXXYYY HK1 0900 1200
`);
    expect(parsed.requiresReview).toBe(true);
    expect(parsed.segments[0].departureUtc).toBeNull();
    expect(parsed.warnings.join(' ')).toContain(
      'Select and review the travel year',
    );
    expect(parsed.segments[0].warnings.join(' ')).toContain(
      'Unknown departure airport XXX',
    );
  });

  it('rejects incomplete text', () => {
    expect(() => parser.parse('ABC')).toThrow(BadRequestException);
  });
});

import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { HistoricalFileParser } from './historical-file.parser';

describe('HistoricalFileParser', () => {
  const parser = new HistoricalFileParser();

  it('parses quoted semicolon CSV values and preserves leading zeros', async () => {
    const content = [
      'Folder Number;Lead Passenger;Products Booked',
      '03606;"Smith, Jane";"Hotel;Transfer"',
      '3607;Test Passenger;Flight',
    ].join('\r\n');

    const result = await parser.parse({
      originalname: 'history.csv',
      mimetype: 'text/csv',
      size: Buffer.byteLength(content),
      buffer: Buffer.from(content),
    });

    expect(result.headers).toEqual([
      'Folder Number',
      'Lead Passenger',
      'Products Booked',
    ]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].values['Folder Number']).toBe('03606');
    expect(result.rows[0].values['Lead Passenger']).toBe('Smith, Jane');
  });

  it('selects an XLSX worksheet and uses formula cached values only', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Ignore').addRow(['Nothing']);
    const worksheet = workbook.addWorksheet('Bookings');
    worksheet.addRow(['Folder Number', 'Charging Amount']);
    worksheet.addRow(['00042', { formula: '10+5', result: 15 }]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

    const result = await parser.parse(
      {
        originalname: 'history.xlsx',
        mimetype:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: buffer.length,
        buffer,
      },
      'Bookings',
    );

    expect(result.worksheetNames).toEqual(['Ignore', 'Bookings']);
    expect(result.rows[0].values).toEqual({
      'Folder Number': '00042',
      'Charging Amount': 15,
    });
    expect(result.warnings[0]).toContain('cached result only');
  });

  it('rejects an XLSX archive with excessive entries before workbook parsing', async () => {
    const archive = new JSZip();
    for (let index = 0; index <= 1_000; index += 1) {
      archive.file(`xl/worksheets/sheet-${index}.xml`, '');
    }
    const buffer = await archive.generateAsync({ type: 'nodebuffer' });

    await expect(
      parser.parse({
        originalname: 'unsafe.xlsx',
        mimetype:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: buffer.length,
        buffer,
      }),
    ).rejects.toThrow('contains too many entries');
  });
});

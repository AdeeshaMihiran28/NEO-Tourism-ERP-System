import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type {
  ParsedHistoricalFile,
  UploadedHistoricalFile,
} from './historical-import.types';

const MAX_ROWS = 20_000;
const MAX_COLUMNS = 100;
const MAX_CELL_LENGTH = 10_000;
const MAX_XLSX_ENTRIES = 1_000;
const MAX_XLSX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

@Injectable()
export class HistoricalFileParser {
  async parse(
    file: UploadedHistoricalFile,
    worksheetName?: string,
    headerRow = 1,
  ): Promise<ParsedHistoricalFile> {
    if (headerRow < 1 || headerRow > 100) {
      throw new BadRequestException('Header row must be between 1 and 100.');
    }
    const extension = file.originalname.toLowerCase().split('.').pop();
    if (extension === 'csv') return this.parseCsv(file.buffer, headerRow);
    if (extension !== 'xlsx') {
      throw new BadRequestException('Only CSV and XLSX files are supported.');
    }
    if (file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
      throw new BadRequestException('The XLSX file signature is invalid.');
    }
    await this.inspectArchive(file.buffer);
    return this.parseXlsx(file.buffer, worksheetName, headerRow);
  }

  private async inspectArchive(buffer: Buffer) {
    let archive: JSZip;
    try {
      archive = await JSZip.loadAsync(buffer, { createFolders: false });
    } catch {
      throw new BadRequestException('The XLSX archive is invalid.');
    }
    const entries = Object.values(archive.files);
    if (entries.length > MAX_XLSX_ENTRIES) {
      throw new BadRequestException(
        'The XLSX archive contains too many entries.',
      );
    }
    let uncompressedBytes = 0;
    for (const entry of entries) {
      const lowerName = entry.name.toLowerCase();
      if (
        lowerName.endsWith('vbaproject.bin') ||
        lowerName.startsWith('xl/externallinks/')
      ) {
        throw new BadRequestException(
          'Macros and external workbook links are not supported.',
        );
      }
      // shortcut: JSZip exposes expanded entry size only through its internal data object.
      const internal = entry as unknown as {
        _data?: { uncompressedSize?: number };
      };
      uncompressedBytes += internal._data?.uncompressedSize ?? 0;
      if (uncompressedBytes > MAX_XLSX_UNCOMPRESSED_BYTES) {
        throw new BadRequestException(
          'The expanded XLSX archive exceeds the 64 MB safety limit.',
        );
      }
    }
  }

  private async parseXlsx(
    buffer: Buffer,
    worksheetName: string | undefined,
    headerRow: number,
  ): Promise<ParsedHistoricalFile> {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(Uint8Array.from(buffer).buffer, {
        ignoreNodes: [
          'dataValidations',
          'extLst',
          'hyperlinks',
          'picture',
          'drawing',
        ],
      });
    } catch {
      throw new BadRequestException('The XLSX workbook could not be parsed.');
    }
    const worksheetNames = workbook.worksheets.map(({ name }) => name);
    if (worksheetNames.length === 0) {
      throw new BadRequestException('The workbook has no worksheets.');
    }
    const worksheet = worksheetName
      ? workbook.getWorksheet(worksheetName)
      : workbook.worksheets[0];
    if (!worksheet) {
      throw new BadRequestException('The selected worksheet was not found.');
    }
    if (worksheet.actualRowCount > MAX_ROWS + headerRow) {
      throw new BadRequestException(
        `Files are limited to ${MAX_ROWS} data rows.`,
      );
    }

    const headerCells = this.rowValues(worksheet.getRow(headerRow));
    const headers = this.headers(headerCells);
    const rows: ParsedHistoricalFile['rows'] = [];
    const warnings: string[] = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber <= headerRow) return;
      const values = this.rowValues(row, warnings, rowNumber);
      if (values.every((value) => value === null || value === '')) return;
      rows.push({ rowNumber, values: this.record(headers, values) });
    });
    if (rows.length > MAX_ROWS) {
      throw new BadRequestException(
        `Files are limited to ${MAX_ROWS} data rows.`,
      );
    }
    return {
      worksheetNames,
      worksheetName: worksheet.name,
      headers,
      rows,
      warnings,
    };
  }

  private parseCsv(buffer: Buffer, headerRow: number): ParsedHistoricalFile {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    if (text.includes('\u0000')) {
      throw new BadRequestException('The CSV contains invalid binary data.');
    }
    const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
    const delimiter = [',', ';', '\t'].sort(
      (a, b) => firstLine.split(b).length - firstLine.split(a).length,
    )[0];
    const table = this.csvRows(text, delimiter);
    if (table.length < headerRow) {
      throw new BadRequestException('The selected header row does not exist.');
    }
    if (table.length - headerRow > MAX_ROWS) {
      throw new BadRequestException(
        `Files are limited to ${MAX_ROWS} data rows.`,
      );
    }
    const headers = this.headers(table[headerRow - 1] ?? []);
    const rows = table
      .slice(headerRow)
      .map((values, index) => ({
        rowNumber: headerRow + index + 1,
        values: this.record(headers, values),
      }))
      .filter(({ values }) =>
        Object.values(values).some((value) => value !== null && value !== ''),
      );
    return {
      worksheetNames: [],
      worksheetName: null,
      headers,
      rows,
      warnings: [],
    };
  }

  private csvRows(text: string, delimiter: string) {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (quoted) {
        if (character === '"' && text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else if (character === '"') quoted = false;
        else field += character;
      } else if (character === '"') quoted = true;
      else if (character === delimiter) {
        row.push(this.safeCell(field));
        field = '';
      } else if (character === '\n') {
        row.push(this.safeCell(field.replace(/\r$/, '')));
        rows.push(row);
        row = [];
        field = '';
      } else field += character;
    }
    if (quoted) throw new BadRequestException('The CSV has an unclosed quote.');
    if (field.length > 0 || row.length > 0) {
      row.push(this.safeCell(field));
      rows.push(row);
    }
    return rows;
  }

  private rowValues(
    row: ExcelJS.Row,
    warnings: string[] = [],
    rowNumber?: number,
  ) {
    const count = Math.min(row.cellCount, MAX_COLUMNS);
    const values: unknown[] = [];
    for (let column = 1; column <= count; column += 1) {
      values.push(
        this.cellValue(row.getCell(column).value, warnings, rowNumber, column),
      );
    }
    return values;
  }

  private cellValue(
    value: ExcelJS.CellValue,
    warnings: string[],
    rowNumber?: number,
    column?: number,
  ): unknown {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'string') return this.safeCell(value);
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if ('formula' in value || 'sharedFormula' in value) {
      warnings.push(
        `Formula at row ${rowNumber ?? '?'}, column ${column ?? '?'} used its cached result only.`,
      );
      return this.cellValue(value.result ?? null, warnings, rowNumber, column);
    }
    if ('text' in value) return this.safeCell(value.text);
    if ('richText' in value) {
      return this.safeCell(value.richText.map(({ text }) => text).join(''));
    }
    return null;
  }

  private headers(values: unknown[]) {
    if (values.length === 0 || values.length > MAX_COLUMNS) {
      throw new BadRequestException('The header row is empty or too wide.');
    }
    const used = new Set<string>();
    return values.map((value, index) => {
      const header = this.scalarString(value).trim() || `Column ${index + 1}`;
      if (used.has(header)) {
        throw new BadRequestException(`Duplicate column header: ${header}.`);
      }
      used.add(header);
      return header;
    });
  }

  private record(headers: string[], values: unknown[]) {
    return Object.fromEntries(
      headers.map((header, index) => [header, values[index] ?? null]),
    );
  }

  private safeCell(value: string) {
    if (value.length > MAX_CELL_LENGTH) {
      throw new BadRequestException(
        `A cell exceeds the ${MAX_CELL_LENGTH} character limit.`,
      );
    }
    return value.trim();
  }

  private scalarString(value: unknown) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return '';
  }
}

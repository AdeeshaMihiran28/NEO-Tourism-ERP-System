import { Injectable, OnModuleDestroy } from '@nestjs/common';
import eng from '@tesseract.js-data/eng';
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';

export interface PassportExtraction {
  givenNames?: string;
  surname?: string;
  passportNumber?: string;
  nationality?: string;
  dateOfBirth?: string;
  passportExpiryDate?: string;
  confidence: number;
  mrzChecksumValid: boolean | null;
  warnings: string[];
}

@Injectable()
export class PassportOcrService implements OnModuleDestroy {
  private worker?: Promise<Worker>;

  async extract(image: Buffer): Promise<PassportExtraction> {
    const worker = await this.getWorker();
    const result = await worker.recognize(image, {}, { text: true });
    return this.parseMrz(result.data.text, result.data.confidence);
  }

  parseMrz(text: string, confidence = 100): PassportExtraction {
    const lines = text
      .toUpperCase()
      .split(/\r?\n/)
      .map((line) => line.replace(/[^A-Z0-9<]/g, ''))
      .filter((line) => line.length >= 40);
    const firstIndex = lines.findIndex((line) => line.startsWith('P<'));
    const first = firstIndex >= 0 ? lines[firstIndex]?.slice(0, 44) : undefined;
    const second =
      firstIndex >= 0 ? lines[firstIndex + 1]?.slice(0, 44) : undefined;
    const warnings: string[] = [];
    if (!first || first.length !== 44 || !second || second.length !== 44) {
      return {
        confidence,
        mrzChecksumValid: null,
        warnings: [
          'A complete two-line passport MRZ was not detected. Enter the missing fields manually.',
        ],
      };
    }

    const [surnamePart, givenPart = ''] = first.slice(5).split('<<', 2);
    const passportNumber = second.slice(0, 9).replace(/</g, '');
    const birthRaw = this.numeric(second.slice(13, 19));
    const expiryRaw = this.numeric(second.slice(21, 27));
    const checks = [
      this.check(second.slice(0, 9), second[9]),
      this.check(birthRaw, second[19]),
      this.check(expiryRaw, second[27]),
      this.check(second.slice(28, 42), second[42]),
      this.check(
        `${second.slice(0, 10)}${second.slice(13, 20)}${second.slice(21, 43)}`,
        second[43],
      ),
    ];
    const mrzChecksumValid = checks.every(Boolean);
    if (!mrzChecksumValid)
      warnings.push(
        'One or more MRZ check digits are invalid. Review every field.',
      );
    if (confidence < 80)
      warnings.push(
        'OCR confidence is low. Compare the values with the passport image.',
      );

    const extraction: PassportExtraction = {
      givenNames: givenPart.replace(/<+/g, ' ').trim() || undefined,
      surname: surnamePart.replace(/<+/g, ' ').trim() || undefined,
      passportNumber: passportNumber || undefined,
      nationality: second.slice(10, 13).replace(/</g, '') || undefined,
      dateOfBirth: this.mrzDate(birthRaw, 'birth'),
      passportExpiryDate: this.mrzDate(expiryRaw, 'expiry'),
      confidence,
      mrzChecksumValid,
      warnings,
    };
    for (const [key, value] of Object.entries(extraction)) {
      if (
        value === undefined &&
        !['confidence', 'mrzChecksumValid', 'warnings'].includes(key)
      )
        warnings.push(`${key} was not extracted.`);
    }
    warnings.push(
      'Manual verification is required before these values are saved.',
    );
    return extraction;
  }

  async onModuleDestroy() {
    if (this.worker) await (await this.worker).terminate();
  }

  private getWorker() {
    this.worker ??= createWorker('eng', OEM.LSTM_ONLY, {
      langPath: eng.langPath,
      gzip: eng.gzip,
      cacheMethod: 'none',
      logger: () => undefined,
    }).then(async (worker) => {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SPARSE_TEXT,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<',
        preserve_interword_spaces: '1',
      });
      return worker;
    });
    return this.worker;
  }

  private check(value: string, digit: string | undefined) {
    if (!digit || !/^\d$/.test(digit)) return false;
    const weights = [7, 3, 1];
    const total = [...value].reduce((sum, character, index) => {
      const code =
        character === '<'
          ? 0
          : /\d/.test(character)
            ? Number(character)
            : character.charCodeAt(0) - 55;
      return sum + code * weights[index % 3];
    }, 0);
    return total % 10 === Number(digit);
  }

  private numeric(value: string) {
    return value.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/B/g, '8');
  }

  private mrzDate(value: string, kind: 'birth' | 'expiry') {
    if (!/^\d{6}$/.test(value)) return undefined;
    const year = Number(value.slice(0, 2));
    const month = Number(value.slice(2, 4));
    const day = Number(value.slice(4, 6));
    const currentYear = new Date().getUTCFullYear();
    let fullYear = 2000 + year;
    if (kind === 'birth' && fullYear > currentYear) fullYear -= 100;
    if (kind === 'expiry' && fullYear > currentYear + 20) fullYear -= 100;
    const date = new Date(Date.UTC(fullYear, month - 1, day));
    if (
      date.getUTCFullYear() !== fullYear ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    )
      return undefined;
    return date.toISOString().slice(0, 10);
  }
}

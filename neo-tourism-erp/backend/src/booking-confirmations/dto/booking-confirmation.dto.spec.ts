import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TemplateQueryDto } from './booking-confirmation.dto';

describe('TemplateQueryDto', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])(
    'parses activeOnly=%s without truthy-string coercion',
    async (input, expected) => {
      const dto = plainToInstance(TemplateQueryDto, { activeOnly: input });

      expect(await validate(dto)).toHaveLength(0);
      expect(dto.activeOnly).toBe(expected);
    },
  );
});

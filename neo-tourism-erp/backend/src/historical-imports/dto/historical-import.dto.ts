import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsJSON,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const multipartBoolean = ({ value }: { value: unknown }) =>
  value === true || value === 'true';

export class UploadHistoricalImportDto {
  @IsUUID()
  branchId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  worksheetName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  headerRow = 1;

  @IsOptional()
  @IsJSON()
  mapping?: string;

  @IsOptional()
  @IsIn(['DMY', 'MDY', 'YMD'])
  dateOrder?: 'DMY' | 'MDY' | 'YMD';

  @IsOptional()
  @Transform(multipartBoolean)
  @IsBoolean()
  dryRun = true;
}

export class ConfigureHistoricalImportDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  worksheetName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  headerRow?: number;

  @IsOptional()
  @IsString()
  mapping?: string;

  @IsOptional()
  @IsIn(['DMY', 'MDY', 'YMD'])
  dateOrder?: 'DMY' | 'MDY' | 'YMD';
}

export class HistoricalImportQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class HistoricalColumnsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  worksheetName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  headerRow?: number;
}

export class ResolveHistoricalImportRowDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  note!: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  salesAgentId?: string;

  @IsOptional()
  @IsUUID()
  adminAgentId?: string;
}

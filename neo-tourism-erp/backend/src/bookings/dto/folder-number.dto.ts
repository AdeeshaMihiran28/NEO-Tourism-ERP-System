import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BookingFolderSource } from '../../../generated/prisma/enums';

export class CreateFolderNumberSchemeDto {
  @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @IsOptional() @IsString() @MaxLength(20) prefix?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) padding = 6;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) startNumber = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxNumber?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class UpdateFolderNumberSchemeDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(20) prefix?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) padding?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxNumber?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class NextFolderNumberQueryDto {
  @IsOptional() @IsUUID() schemeId?: string;
}

export class CreateManualBookingDto {
  @IsUUID() customerId!: string;
  @IsOptional() @IsString() @MaxLength(40) folderNumber?: string;
  @IsOptional() @IsUUID() schemeId?: string;
  @IsOptional()
  @IsIn([BookingFolderSource.MANUAL, BookingFolderSource.HISTORICAL])
  source: BookingFolderSource = BookingFolderSource.MANUAL;
  @IsString() @IsNotEmpty() @MaxLength(150) destination!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) travelStartDate!: string;
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  travelEndDate?: string;
  @IsString() @Matches(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/) sellingPrice!: string;
  @IsString() @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsOptional() @IsUUID() salesAdvisorId?: string;
  @IsOptional() @IsUUID() operationsOwnerId?: string;
  @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

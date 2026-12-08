import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const ACCEPTED_IMPORT_FIELDS = [
  'SUPPLIER_REFERENCE',
  'IBE_REFERENCE',
  'AIRLINE_PNR',
  'ITINERARY',
  'REPORTED_AMOUNT',
  'TICKETS',
  'DOCUMENTS',
] as const;

export class CreateSupplierTextImportDto {
  @IsString() @IsNotEmpty() @MaxLength(200_000) content!: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  referenceYear?: number;
}

export class CreateSupplierFileImportDto {
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  referenceYear?: number;
}

export class MatchSupplierImportDto {
  @IsUUID() bookingId!: string;
  @IsOptional() @IsUUID() bookingSupplierId?: string | null;
}

export class TicketPassengerMatchDto {
  @IsString() @IsNotEmpty() @MaxLength(30) ticketNumber!: string;
  @IsUUID() passengerId!: string;
}

export class ApproveSupplierImportDto extends MatchSupplierImportDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(7)
  @IsIn(ACCEPTED_IMPORT_FIELDS, { each: true })
  acceptedFields!: Array<(typeof ACCEPTED_IMPORT_FIELDS)[number]>;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => TicketPassengerMatchDto)
  ticketPassengerMatches?: TicketPassengerMatchDto[];

  @IsOptional() @IsString() @MaxLength(2000) reviewNotes?: string;
}

export class RejectSupplierImportDto {
  @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}

export class SupplierImportQueryDto {
  @IsOptional()
  @IsIn([
    'PENDING_REVIEW',
    'MATCHED',
    'UNMATCHED',
    'CONFLICT_DETECTED',
    'APPROVED',
    'IMPORTED',
    'REJECTED',
    'FAILED',
    'DUPLICATE',
  ])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 50;
}

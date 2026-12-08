import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const code = /^[A-Z0-9]{2,3}$/;
const localDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export class PreviewPnrDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100_000)
  rawText: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  referenceYear?: number;
}

export class PreviewBookingPnrDto extends PreviewPnrDto {
  @IsOptional()
  @IsUUID()
  bookingSupplierId?: string | null;
}

export class ReviewedPnrPassengerDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(99) sequence: number;
  @IsOptional() @IsString() @MaxLength(20) title?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(100) firstName: string;
  @IsOptional() @IsString() @MaxLength(100) middleName?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(100) lastName: string;
  @IsIn(['ADULT', 'CHILD', 'INFANT']) passengerType:
    'ADULT' | 'CHILD' | 'INFANT';
}

export class ReviewedPnrSegmentDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(99) sequence: number;
  @Matches(code) marketingAirlineCode: string;
  @IsString() @IsNotEmpty() @MaxLength(10) flightNumber: string;
  @IsOptional() @IsString() @MaxLength(5) reservationClass?: string | null;
  @IsOptional() @IsString() @MaxLength(40) cabinClass?: string | null;
  @Matches(code) departureAirportCode: string;
  @Matches(localDateTime) departureLocal: string;
  @IsOptional() @IsString() @MaxLength(20) departureTerminal?: string | null;
  @Matches(code) arrivalAirportCode: string;
  @Matches(localDateTime) arrivalLocal: string;
  @IsOptional() @IsString() @MaxLength(20) arrivalTerminal?: string | null;
  @IsOptional() @Matches(code) operatingCarrierCode?: string | null;
  @IsOptional() @IsString() @MaxLength(10) reservationStatus?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99) bookedSeats?:
    number | null;
  @IsOptional() @IsString() @MaxLength(20) aircraft?: string | null;
  @IsOptional()
  @IsIn(['INCLUDED', 'NOT_INCLUDED', 'REQUESTED', 'CONFIRMED', 'UNKNOWN'])
  baggageStatus?:
    'INCLUDED' | 'NOT_INCLUDED' | 'REQUESTED' | 'CONFIRMED' | 'UNKNOWN';
  @IsOptional() @IsString() @MaxLength(100) baggageAllowance?: string | null;
  @IsOptional() @IsString() @MaxLength(100) handBaggage?: string | null;
  @IsOptional() @IsString() @MaxLength(100) meal?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  additionalServices?: string[];
}

export class ApplyPnrDto extends PreviewPnrDto {
  @IsOptional() @IsString() @MaxLength(20) pnr?: string | null;
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ReviewedPnrPassengerDto)
  passengers: ReviewedPnrPassengerDto[];
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ReviewedPnrSegmentDto)
  segments: ReviewedPnrSegmentDto[];
  @IsOptional() @IsUUID() bookingSupplierId?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) reviewNotes?: string | null;
  @IsOptional() @IsObject() reviewMetadata?: Record<string, unknown>;
}

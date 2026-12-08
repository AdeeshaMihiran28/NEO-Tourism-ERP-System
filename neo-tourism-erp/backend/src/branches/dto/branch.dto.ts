import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateBranchDto {
  @IsString() @Matches(/^[A-Z0-9_-]{2,20}$/) code!: string;
  @IsString() @MaxLength(100) name!: string;
  @IsString() @Length(2, 2) countryCode!: string;
  @IsString() @MaxLength(100) timeZone!: string;
  @IsString() @Length(3, 3) operationalCurrency!: string;
  @IsString() @Length(3, 3) reportingCurrency!: string;
  @IsOptional() @IsObject() contactInformation?: Record<string, unknown>;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateBranchDto {
  @IsOptional() @IsString() @MaxLength(100) name?: string;
  @IsOptional() @IsString() @Length(2, 2) countryCode?: string;
  @IsOptional() @IsString() @MaxLength(100) timeZone?: string;
  @IsOptional() @IsString() @Length(3, 3) operationalCurrency?: string;
  @IsOptional() @IsString() @Length(3, 3) reportingCurrency?: string;
  @IsOptional() @IsObject() contactInformation?: Record<string, unknown>;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class AssignUserBranchDto {
  @IsUUID() userId!: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class AssignEmployeeBranchDto {
  @IsUUID() employeeId!: string;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
}

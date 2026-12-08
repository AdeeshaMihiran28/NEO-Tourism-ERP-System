import {
  Equals,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PassengerType } from '../../../generated/prisma/enums';

export class SaveSalePassengerDto {
  @IsOptional()
  @IsUUID()
  customerPassengerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  middleName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @IsOptional()
  @IsEnum(PassengerType)
  passengerType?: PassengerType;

  @IsOptional()
  @IsDateString({ strict: true })
  dateOfBirth?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  nationality?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  passportNumber?: string | null;

  @IsOptional()
  @IsDateString({ strict: true })
  passportExpiryDate?: string | null;
}

export class VerifySalePassengerDto extends SaveSalePassengerDto {
  @IsBoolean()
  @Equals(true, { message: 'confirmAccurate must be true.' })
  confirmAccurate!: true;
}

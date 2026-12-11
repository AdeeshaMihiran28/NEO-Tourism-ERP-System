import { NeoMailFolder } from '../../generated/prisma/client';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class MailListDto {
  @IsOptional()
  @IsEnum(NeoMailFolder)
  folder: NeoMailFolder = NeoMailFolder.INBOX;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;
}

export class MailContentDto {
  @IsUUID()
  clientMessageId!: string;

  @IsEmail()
  @MaxLength(254)
  toAddress!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  subject!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50_000)
  bodyText!: string;

  @IsOptional()
  @IsUUID()
  inReplyToId?: string;
}

export class MockIncomingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  providerMessageId!: string;

  @IsEmail()
  @MaxLength(254)
  fromAddress!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  subject!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50_000)
  bodyText!: string;

  @IsOptional()
  @IsUUID()
  inReplyToId?: string;
}

export class MoveMailDto {
  @IsIn([NeoMailFolder.ARCHIVE, NeoMailFolder.DELETED])
  folder!: NeoMailFolder;
}

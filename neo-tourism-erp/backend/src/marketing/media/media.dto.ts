import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class UploadMediaDto {
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsString() @MaxLength(500) tags?: string;
}

export class ArchiveMediaDto {
  @IsBoolean() archived!: boolean;
}

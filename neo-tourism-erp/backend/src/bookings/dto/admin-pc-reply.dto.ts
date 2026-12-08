import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class SaveAdminPcReplyDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string;
}

export class ReviseAdminPcReplyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  reason!: string;
}

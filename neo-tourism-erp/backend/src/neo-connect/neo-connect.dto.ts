import {
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export const NEO_REACTIONS = [
  '\u{1F44D}',
  '\u2764\uFE0F',
  '\u{1F602}',
  '\u{1F389}',
] as const;

export class DirectReactionDto {
  @IsIn(NEO_REACTIONS)
  emoji!: string;
}

export class DirectoryQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}

export class MessageSearchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  q!: string;
}

export class MessagePageDto {
  @IsOptional()
  @IsUUID()
  before?: string;
}

export class StartDirectConversationDto {
  @IsUUID()
  recipientId!: string;
}

export class SendDirectMessageDto {
  @IsUUID()
  clientMessageId!: string;

  @IsOptional()
  @IsUUID()
  replyToId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  text!: string;
}

import { IsDateString } from 'class-validator';

export class LeadUpdatesQueryDto {
  @IsDateString()
  since!: string;
}

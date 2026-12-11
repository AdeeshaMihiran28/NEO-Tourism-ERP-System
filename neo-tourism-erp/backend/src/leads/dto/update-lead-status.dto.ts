import { IsIn } from 'class-validator';
import { LeadStatus } from '../../../generated/prisma/enums';

export const MANUAL_LEAD_STATUSES = [
  LeadStatus.FOLLOW_UP,
  LeadStatus.GOING_TO_BOOK,
  LeadStatus.NOT_INTERESTED,
  LeadStatus.BOOKED_ELSEWHERE,
  LeadStatus.TRAVEL_IN_FUTURE,
] as const;

export class UpdateLeadStatusDto {
  @IsIn(MANUAL_LEAD_STATUSES)
  status!: LeadStatus;
}

import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  AtolCertificateStatus,
  BookingConfirmationTemplateType,
  BookingProtectionApplicability,
  CustomerApprovalStatus,
} from '../../../generated/prisma/client';

export class CreateBookingTemplateDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsEnum(BookingConfirmationTemplateType)
  type!: BookingConfirmationTemplateType;
  @IsString() @IsNotEmpty() @MaxLength(300) subjectTemplate!: string;
  @IsString() @IsNotEmpty() @MaxLength(100_000) htmlTemplate!: string;
  @IsString() @IsNotEmpty() @MaxLength(100_000) textTemplate!: string;
}

export class CreateBookingTemplateVersionDto {
  @IsString() @IsNotEmpty() @MaxLength(300) subjectTemplate!: string;
  @IsString() @IsNotEmpty() @MaxLength(100_000) htmlTemplate!: string;
  @IsString() @IsNotEmpty() @MaxLength(100_000) textTemplate!: string;
}

export class UpdateBookingTemplateDto {
  @IsBoolean() isActive!: boolean;
}

export class GenerateBookingConfirmationDto {
  @IsUUID() templateVersionId!: string;
  @IsEmail() @MaxLength(320) recipient!: string;
  @IsOptional() @IsString() @MaxLength(4000) customerAction?: string;
  @IsOptional() @IsString() @MaxLength(4000) additionalNotes?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  documentIds?: string[];
}

export class SendBookingCommunicationDto {
  @IsUUID() idempotencyKey!: string;
  @IsBoolean() confirm!: boolean;
  @IsOptional()
  @IsIn(['SUCCESS', 'FAILURE', 'EXPIRED_AUTH'])
  mockOutcome?: 'SUCCESS' | 'FAILURE' | 'EXPIRED_AUTH';
}

export class MockIncomingReplyDto {
  @IsEmail() @MaxLength(320) sender!: string;
  @IsString() @IsNotEmpty() @MaxLength(300) subject!: string;
  @IsString() @IsNotEmpty() @MaxLength(100_000) textContent!: string;
  @IsOptional() @IsString() @MaxLength(500) conversationId?: string;
  @IsOptional() @IsString() @MaxLength(500) inReplyTo?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  referenceMessageIds?: string[];
  @IsOptional() @IsString() @MaxLength(500) providerMessageId?: string;
}

export class LinkBookingReplyDto {
  @IsUUID() bookingId!: string;
}

export class RecordCustomerApprovalDto {
  @IsUUID() confirmationCommunicationId!: string;
  @IsOptional() @IsUUID() evidenceCommunicationId?: string;
  @IsOptional() @IsUUID() evidenceDocumentId?: string;
  @IsEnum(CustomerApprovalStatus) status!: CustomerApprovalStatus;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @IsOptional() @IsString() @MaxLength(4000) requestedCorrections?: string;
}

export class AddChecklistEvidenceDto {
  @IsOptional() @IsUUID() documentId?: string;
  @IsOptional() @IsUUID() communicationId?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class UpdateBookingProtectionDto {
  @IsEnum(BookingProtectionApplicability)
  applicability!: BookingProtectionApplicability;
  @IsEnum(AtolCertificateStatus)
  certificateStatus!: AtolCertificateStatus;
  @IsOptional() @IsString() @MaxLength(200) certificateReference?: string;
  @IsOptional() @IsDateString() certificateIssueDate?: string;
  @IsOptional() @IsUUID() certificateDocumentId?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  applicableComponents?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  relatedPaymentIds?: string[];
  @IsOptional() @IsString() @MaxLength(10_000) approvedWording?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class TemplateQueryDto {
  @IsOptional()
  @IsEnum(BookingConfirmationTemplateType)
  type?: BookingConfirmationTemplateType;
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : 'INVALID_ACTIVE_ONLY',
  )
  @IsBoolean()
  activeOnly?: boolean;
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  PassengerVerificationStatus,
  SaleSubmissionStatus,
} from '../../generated/prisma/enums';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { isUniqueConstraintError } from '../common/prisma-errors';
import type { RequestMetadata } from '../common/request-metadata';
import { PrismaService } from '../prisma/prisma.service';
import type {
  SaveSalePassengerDto,
  VerifySalePassengerDto,
} from './dto/sale-passenger.dto';
import { PassportOcrService } from './passport-ocr.service';
import type { UploadedSaleProductFile } from './sales.service';

const MAX_PASSPORT_BYTES = 8 * 1024 * 1024;

const passengerInclude = {
  passportDocument: {
    select: {
      id: true,
      fileName: true,
      fileType: true,
      fileSize: true,
      extraction: true,
      ocrConfidence: true,
      mrzChecksumValid: true,
      status: true,
      createdAt: true,
    },
  },
} satisfies Prisma.SaleSubmissionPassengerInclude;

@Injectable()
export class SalePassengersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ocr: PassportOcrService,
  ) {}

  async listAvailable(saleSubmissionId: string, user: AuthenticatedUser) {
    const submission = await this.submission(saleSubmissionId);
    this.assertCanViewSensitive(submission.submittedByUserId, user);
    const passengers = await this.prisma.customerPassenger.findMany({
      where: {
        customerId: submission.customerId,
        verificationStatus: PassengerVerificationStatus.VERIFIED,
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return passengers.map((passenger) =>
      this.withAgeReview(passenger, submission.travelStartDate),
    );
  }

  async create(
    saleSubmissionId: string,
    dto: SaveSalePassengerDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const submission = await this.editableSubmission(
          tx,
          saleSubmissionId,
          user,
        );
        let source = dto.customerPassengerId
          ? await tx.customerPassenger.findFirst({
              where: {
                id: dto.customerPassengerId,
                customerId: submission.customerId,
                verificationStatus: PassengerVerificationStatus.VERIFIED,
              },
            })
          : null;
        if (dto.customerPassengerId && !source)
          throw new BadRequestException(
            'The selected verified passenger is not available for this customer.',
          );
        if (!source) {
          const data = this.passengerData(dto, true);
          source = await tx.customerPassenger.create({
            data: {
              customerId: submission.customerId,
              ...data,
              title: data.title!,
              firstName: data.firstName!,
              lastName: data.lastName!,
              passengerType: data.passengerType!,
            },
          });
        }
        const passenger = await tx.saleSubmissionPassenger.create({
          data: {
            saleSubmissionId,
            customerPassengerId: source.id,
            ...this.snapshot(source),
          },
          include: passengerInclude,
        });
        await this.audit.log(
          {
            actorUserId: user.id,
            entityType: 'SaleSubmissionPassenger',
            entityId: passenger.id,
            action: 'SALE_PASSENGER_ADDED',
            newValues: {
              saleSubmissionId,
              customerPassengerId: source.id,
              verificationStatus: source.verificationStatus,
            },
            requestMetadata,
          },
          tx,
        );
        return this.withAgeReview(passenger, submission.travelStartDate);
      });
    } catch (error) {
      if (isUniqueConstraintError(error))
        throw new ConflictException(
          'This passenger is already linked to the Payment Card.',
        );
      throw error;
    }
  }

  async update(
    saleSubmissionId: string,
    passengerId: string,
    dto: SaveSalePassengerDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!Object.keys(dto).length)
      throw new BadRequestException(
        'At least one passenger field is required.',
      );
    return this.prisma.$transaction(async (tx) => {
      const submission = await this.editableSubmission(
        tx,
        saleSubmissionId,
        user,
      );
      const existing = await this.salePassenger(
        tx,
        saleSubmissionId,
        passengerId,
      );
      const changes = this.passengerData(dto, false);
      const source = await tx.customerPassenger.update({
        where: { id: existing.customerPassengerId },
        data: {
          ...changes,
          verificationStatus: PassengerVerificationStatus.UNVERIFIED,
          verifiedById: null,
          verifiedAt: null,
        },
      });
      const passenger = await tx.saleSubmissionPassenger.update({
        where: { id: passengerId },
        data: {
          ...this.snapshot(source),
          passportDocumentId: null,
        },
        include: passengerInclude,
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmissionPassenger',
          entityId: passengerId,
          action: 'SALE_PASSENGER_UPDATED',
          oldValues: { verificationStatus: existing.verificationStatus },
          newValues: { verificationStatus: passenger.verificationStatus },
          metadata: { saleSubmissionId },
          requestMetadata,
        },
        tx,
      );
      return this.withAgeReview(passenger, submission.travelStartDate);
    });
  }

  async remove(
    saleSubmissionId: string,
    passengerId: string,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.editableSubmission(tx, saleSubmissionId, user);
      const passenger = await this.salePassenger(
        tx,
        saleSubmissionId,
        passengerId,
      );
      await tx.saleSubmissionPassenger.delete({ where: { id: passengerId } });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmissionPassenger',
          entityId: passengerId,
          action: 'SALE_PASSENGER_REMOVED',
          oldValues: {
            saleSubmissionId,
            customerPassengerId: passenger.customerPassengerId,
          },
          requestMetadata,
        },
        tx,
      );
      return { deleted: true };
    });
  }

  async extractPassport(
    saleSubmissionId: string,
    passengerId: string,
    file: UploadedSaleProductFile,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    if (!file) throw new BadRequestException('Passport image is required.');
    this.assertSecureImage(file);
    const before = await this.editableSubmission(
      this.prisma,
      saleSubmissionId,
      user,
    );
    await this.salePassenger(this.prisma, saleSubmissionId, passengerId);
    const extraction = await this.ocr.extract(file.buffer);
    return this.prisma.$transaction(async (tx) => {
      const submission = await this.editableSubmission(
        tx,
        saleSubmissionId,
        user,
      );
      const passenger = await this.salePassenger(
        tx,
        saleSubmissionId,
        passengerId,
      );
      const document = await tx.passportDocument.create({
        data: {
          customerPassengerId: passenger.customerPassengerId,
          fileName: this.safeFileName(file.originalname),
          fileType: file.mimetype,
          fileSize: file.size,
          content: Uint8Array.from(file.buffer),
          extraction: extraction as unknown as Prisma.InputJsonValue,
          ocrConfidence: extraction.confidence,
          mrzChecksumValid: extraction.mrzChecksumValid,
          uploadedById: user.id,
        },
      });
      const updated = await tx.saleSubmissionPassenger.update({
        where: { id: passengerId },
        data: {
          passportDocumentId: document.id,
          verificationStatus: PassengerVerificationStatus.REVIEW_REQUIRED,
          verifiedById: null,
          verifiedAt: null,
        },
        include: passengerInclude,
      });
      await tx.customerPassenger.update({
        where: { id: passenger.customerPassengerId },
        data: {
          verificationStatus: PassengerVerificationStatus.REVIEW_REQUIRED,
          verifiedById: null,
          verifiedAt: null,
        },
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'PassportDocument',
          entityId: document.id,
          action: 'PASSPORT_EXTRACTED_FOR_REVIEW',
          newValues: {
            saleSubmissionId,
            passengerId,
            fileType: document.fileType,
            fileSize: document.fileSize,
            mrzChecksumValid: extraction.mrzChecksumValid,
            warningCount: extraction.warnings.length,
          },
          requestMetadata,
        },
        tx,
      );
      return this.withAgeReview(
        updated,
        submission.travelStartDate ?? before.travelStartDate,
      );
    });
  }

  async verify(
    saleSubmissionId: string,
    passengerId: string,
    dto: VerifySalePassengerDto,
    user: AuthenticatedUser,
    requestMetadata?: RequestMetadata,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const submission = await this.editableSubmission(
        tx,
        saleSubmissionId,
        user,
      );
      const existing = await this.salePassenger(
        tx,
        saleSubmissionId,
        passengerId,
      );
      if (!existing.passportDocumentId)
        throw new ConflictException(
          'Upload and review a passport document before verification.',
        );
      const data = this.passengerData(dto, true);
      for (const field of [
        'dateOfBirth',
        'nationality',
        'passportNumber',
        'passportExpiryDate',
      ] as const) {
        if (!data[field])
          throw new BadRequestException(
            `Passenger verification requires ${field}.`,
          );
      }
      const verified = {
        ...data,
        verificationStatus: PassengerVerificationStatus.VERIFIED,
        verifiedById: user.id,
        verifiedAt: new Date(),
      };
      await tx.customerPassenger.update({
        where: { id: existing.customerPassengerId },
        data: verified,
      });
      await tx.passportDocument.update({
        where: { id: existing.passportDocumentId },
        data: {
          status: PassengerVerificationStatus.VERIFIED,
          verifiedById: user.id,
          verifiedAt: verified.verifiedAt,
        },
      });
      const passenger = await tx.saleSubmissionPassenger.update({
        where: { id: passengerId },
        data: verified,
        include: passengerInclude,
      });
      await this.audit.log(
        {
          actorUserId: user.id,
          entityType: 'SaleSubmissionPassenger',
          entityId: passengerId,
          action: 'PASSPORT_MANUALLY_VERIFIED',
          oldValues: { verificationStatus: existing.verificationStatus },
          newValues: {
            verificationStatus: PassengerVerificationStatus.VERIFIED,
          },
          metadata: {
            saleSubmissionId,
            passportDocumentId: existing.passportDocumentId,
          },
          requestMetadata,
        },
        tx,
      );
      return this.withAgeReview(passenger, submission.travelStartDate);
    });
  }

  async getPassport(
    saleSubmissionId: string,
    passengerId: string,
    documentId: string,
    user: AuthenticatedUser,
  ) {
    const submission = await this.submission(saleSubmissionId);
    this.assertCanViewSensitive(submission.submittedByUserId, user);
    const document = await this.prisma.passportDocument.findFirst({
      where: {
        id: documentId,
        salePassengers: { some: { id: passengerId, saleSubmissionId } },
      },
    });
    if (!document) throw new NotFoundException('Passport document not found.');
    return document;
  }

  private async submission(id: string) {
    const submission = await this.prisma.saleSubmission.findUnique({
      where: { id },
      select: {
        id: true,
        customerId: true,
        submittedByUserId: true,
        status: true,
        travelStartDate: true,
      },
    });
    if (!submission) throw new NotFoundException('Sale Submission not found.');
    return submission;
  }

  private async editableSubmission(
    client: Prisma.TransactionClient | PrismaService,
    id: string,
    user: AuthenticatedUser,
  ) {
    const submission = await client.saleSubmission.findUnique({
      where: { id },
      select: {
        id: true,
        customerId: true,
        submittedByUserId: true,
        status: true,
        travelStartDate: true,
      },
    });
    if (!submission) throw new NotFoundException('Sale Submission not found.');
    if (submission.submittedByUserId !== user.id)
      throw new ForbiddenException(
        "You cannot change another user's Sale Submission.",
      );
    if (submission.status !== SaleSubmissionStatus.DRAFT)
      throw new ConflictException('Only draft Payment Cards can be edited.');
    return submission;
  }

  private async salePassenger(
    client: Prisma.TransactionClient | PrismaService,
    saleSubmissionId: string,
    id: string,
  ) {
    const passenger = await client.saleSubmissionPassenger.findFirst({
      where: { id, saleSubmissionId },
    });
    if (!passenger) throw new NotFoundException('Passenger not found.');
    return passenger;
  }

  private passengerData(dto: SaveSalePassengerDto, required: boolean) {
    const title = dto.title?.trim();
    const firstName = dto.firstName?.trim();
    const lastName = dto.lastName?.trim();
    if (required && (!title || !firstName || !lastName || !dto.passengerType))
      throw new BadRequestException(
        'Title, first name, surname and passenger type are required.',
      );
    return {
      ...(dto.title !== undefined && { title }),
      ...(dto.firstName !== undefined && { firstName }),
      ...(dto.middleName !== undefined && {
        middleName: dto.middleName?.trim() || null,
      }),
      ...(dto.lastName !== undefined && { lastName }),
      ...(dto.passengerType !== undefined && {
        passengerType: dto.passengerType,
      }),
      ...(dto.dateOfBirth !== undefined && {
        dateOfBirth: dto.dateOfBirth ? this.date(dto.dateOfBirth) : null,
      }),
      ...(dto.nationality !== undefined && {
        nationality: dto.nationality?.trim().toUpperCase() || null,
      }),
      ...(dto.passportNumber !== undefined && {
        passportNumber: dto.passportNumber?.trim().toUpperCase() || null,
      }),
      ...(dto.passportExpiryDate !== undefined && {
        passportExpiryDate: dto.passportExpiryDate
          ? this.date(dto.passportExpiryDate)
          : null,
      }),
    };
  }

  private snapshot(passenger: {
    title: string;
    firstName: string;
    middleName: string | null;
    lastName: string;
    passengerType: 'ADULT' | 'CHILD' | 'INFANT';
    dateOfBirth: Date | null;
    nationality: string | null;
    passportNumber: string | null;
    passportExpiryDate: Date | null;
    verificationStatus: PassengerVerificationStatus;
    verifiedById: string | null;
    verifiedAt: Date | null;
  }) {
    return {
      title: passenger.title,
      firstName: passenger.firstName,
      middleName: passenger.middleName,
      lastName: passenger.lastName,
      passengerType: passenger.passengerType,
      dateOfBirth: passenger.dateOfBirth,
      nationality: passenger.nationality,
      passportNumber: passenger.passportNumber,
      passportExpiryDate: passenger.passportExpiryDate,
      verificationStatus: passenger.verificationStatus,
      verifiedById: passenger.verifiedById,
      verifiedAt: passenger.verifiedAt,
    };
  }

  private withAgeReview<T extends { dateOfBirth: Date | null }>(
    passenger: T,
    travelDate: Date | null,
  ) {
    if (!passenger.dateOfBirth || !travelDate)
      return {
        ...passenger,
        ageAtTravel: null,
        classificationReviewRequired: true,
        classificationReviewNote:
          'Add a date of birth and travel date, then confirm the passenger type with the airline.',
      };
    let age =
      travelDate.getUTCFullYear() - passenger.dateOfBirth.getUTCFullYear();
    if (
      travelDate.getUTCMonth() < passenger.dateOfBirth.getUTCMonth() ||
      (travelDate.getUTCMonth() === passenger.dateOfBirth.getUTCMonth() &&
        travelDate.getUTCDate() < passenger.dateOfBirth.getUTCDate())
    )
      age -= 1;
    return {
      ...passenger,
      ageAtTravel: Math.max(age, 0),
      classificationReviewRequired: true,
      classificationReviewNote:
        'Age is calculated at travel start. Confirm airline-specific Adult, Child or Infant rules manually.',
    };
  }

  private assertCanViewSensitive(ownerId: string, user: AuthenticatedUser) {
    if (ownerId === user.id && user.permissions.includes('sale.view_own'))
      return;
    if (
      user.permissions.includes('admin.sale_queue.view') ||
      user.permissions.includes('admin.sale.accept')
    )
      return;
    throw new ForbiddenException('You cannot view these passenger records.');
  }

  private assertSecureImage(file: UploadedSaleProductFile) {
    const bytes = file.buffer;
    const valid =
      (file.mimetype === 'image/jpeg' &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff) ||
      (file.mimetype === 'image/png' &&
        bytes
          .subarray(0, 8)
          .equals(
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          ));
    if (
      !file.size ||
      file.size !== bytes.length ||
      file.size > MAX_PASSPORT_BYTES ||
      !valid
    )
      throw new BadRequestException(
        'Passport file must be a valid JPEG or PNG image up to 8 MB.',
      );
  }

  private safeFileName(value: string) {
    return value.replace(/[\r\n"\\/]/g, '_').slice(0, 180) || 'passport';
  }

  private date(value: string) {
    return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  }
}

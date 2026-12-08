-- Additive Sales passenger and passport-review storage.
CREATE TYPE "PassengerType" AS ENUM ('ADULT', 'CHILD', 'INFANT');
CREATE TYPE "PassengerVerificationStatus" AS ENUM ('UNVERIFIED', 'REVIEW_REQUIRED', 'VERIFIED');

ALTER TABLE "Customer" ADD COLUMN "secondaryEmail" TEXT;
CREATE INDEX "Customer_secondaryEmail_idx" ON "Customer"("secondaryEmail");

CREATE TABLE "CustomerPassenger" (
    "id" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "middleName" TEXT,
    "lastName" TEXT NOT NULL,
    "passengerType" "PassengerType" NOT NULL,
    "dateOfBirth" DATE,
    "nationality" TEXT,
    "passportNumber" TEXT,
    "passportExpiryDate" DATE,
    "verificationStatus" "PassengerVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedById" UUID,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CustomerPassenger_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PassportDocument" (
    "id" UUID NOT NULL,
    "customerPassengerId" UUID NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "extraction" JSONB,
    "ocrConfidence" DOUBLE PRECISION,
    "mrzChecksumValid" BOOLEAN,
    "status" "PassengerVerificationStatus" NOT NULL DEFAULT 'REVIEW_REQUIRED',
    "uploadedById" UUID NOT NULL,
    "verifiedById" UUID,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PassportDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaleSubmissionPassenger" (
    "id" UUID NOT NULL,
    "saleSubmissionId" UUID NOT NULL,
    "customerPassengerId" UUID NOT NULL,
    "passportDocumentId" UUID,
    "title" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "middleName" TEXT,
    "lastName" TEXT NOT NULL,
    "passengerType" "PassengerType" NOT NULL,
    "dateOfBirth" DATE,
    "nationality" TEXT,
    "passportNumber" TEXT,
    "passportExpiryDate" DATE,
    "verificationStatus" "PassengerVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedById" UUID,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SaleSubmissionPassenger_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaleProductPassenger" (
    "productId" UUID NOT NULL,
    "passengerId" UUID NOT NULL,
    CONSTRAINT "SaleProductPassenger_pkey" PRIMARY KEY ("productId", "passengerId")
);

ALTER TABLE "Passenger" ADD COLUMN "customerPassengerId" UUID;
ALTER TABLE "Passenger" ADD COLUMN "title" TEXT;
ALTER TABLE "Passenger" ADD COLUMN "middleName" TEXT;
ALTER TABLE "Passenger" ADD COLUMN "passengerType" "PassengerType";
ALTER TABLE "SaleSubmissionProduct" ADD COLUMN "sellingPrice" DECIMAL(12,2),
ADD COLUMN "currency" CHAR(3),
ADD COLUMN "status" "BookingSupplierStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "deadline" DATE;
ALTER TABLE "BookingSupplier" ADD COLUMN "sellingPrice" DECIMAL(12,2),
ADD COLUMN "deadline" DATE;

CREATE UNIQUE INDEX "CustomerPassenger_customerId_nationality_passportNumber_key" ON "CustomerPassenger"("customerId", "nationality", "passportNumber");
CREATE INDEX "CustomerPassenger_customerId_lastName_firstName_idx" ON "CustomerPassenger"("customerId", "lastName", "firstName");
CREATE INDEX "CustomerPassenger_passportNumber_idx" ON "CustomerPassenger"("passportNumber");
CREATE UNIQUE INDEX "SaleSubmissionPassenger_saleSubmissionId_customerPassengerId_key" ON "SaleSubmissionPassenger"("saleSubmissionId", "customerPassengerId");
CREATE INDEX "SaleSubmissionPassenger_saleSubmissionId_createdAt_idx" ON "SaleSubmissionPassenger"("saleSubmissionId", "createdAt");
CREATE INDEX "SaleSubmissionPassenger_passportDocumentId_idx" ON "SaleSubmissionPassenger"("passportDocumentId");
CREATE INDEX "SaleProductPassenger_passengerId_idx" ON "SaleProductPassenger"("passengerId");
CREATE INDEX "PassportDocument_customerPassengerId_createdAt_idx" ON "PassportDocument"("customerPassengerId", "createdAt");
CREATE INDEX "PassportDocument_uploadedById_idx" ON "PassportDocument"("uploadedById");
CREATE INDEX "Passenger_customerPassengerId_idx" ON "Passenger"("customerPassengerId");

ALTER TABLE "CustomerPassenger" ADD CONSTRAINT "CustomerPassenger_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPassenger" ADD CONSTRAINT "CustomerPassenger_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PassportDocument" ADD CONSTRAINT "PassportDocument_customerPassengerId_fkey" FOREIGN KEY ("customerPassengerId") REFERENCES "CustomerPassenger"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PassportDocument" ADD CONSTRAINT "PassportDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PassportDocument" ADD CONSTRAINT "PassportDocument_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSubmissionPassenger" ADD CONSTRAINT "SaleSubmissionPassenger_saleSubmissionId_fkey" FOREIGN KEY ("saleSubmissionId") REFERENCES "SaleSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaleSubmissionPassenger" ADD CONSTRAINT "SaleSubmissionPassenger_customerPassengerId_fkey" FOREIGN KEY ("customerPassengerId") REFERENCES "CustomerPassenger"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSubmissionPassenger" ADD CONSTRAINT "SaleSubmissionPassenger_passportDocumentId_fkey" FOREIGN KEY ("passportDocumentId") REFERENCES "PassportDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSubmissionPassenger" ADD CONSTRAINT "SaleSubmissionPassenger_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleProductPassenger" ADD CONSTRAINT "SaleProductPassenger_productId_fkey" FOREIGN KEY ("productId") REFERENCES "SaleSubmissionProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaleProductPassenger" ADD CONSTRAINT "SaleProductPassenger_passengerId_fkey" FOREIGN KEY ("passengerId") REFERENCES "SaleSubmissionPassenger"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Passenger" ADD CONSTRAINT "Passenger_customerPassengerId_fkey" FOREIGN KEY ("customerPassengerId") REFERENCES "CustomerPassenger"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

export type SupplierImportStatus =
  | "PENDING_REVIEW"
  | "MATCHED"
  | "UNMATCHED"
  | "CONFLICT_DETECTED"
  | "APPROVED"
  | "IMPORTED"
  | "REJECTED"
  | "FAILED"
  | "DUPLICATE";

export type AcceptedSupplierImportField =
  | "SUPPLIER_REFERENCE"
  | "IBE_REFERENCE"
  | "AIRLINE_PNR"
  | "ITINERARY"
  | "REPORTED_AMOUNT"
  | "TICKETS"
  | "DOCUMENTS";

export type SupplierImportSummary = {
  id: string;
  sourceType: "PASTED_TEXT" | "EML" | "FILE_UPLOAD";
  sourceFileName: string | null;
  parserAdapter: string;
  parserVersion: string;
  status: SupplierImportStatus;
  supplierName: string | null;
  supplierBookingReference: string | null;
  ibeReference: string | null;
  airlinePnr: string | null;
  reportedAmount: string | null;
  reportedCurrency: string | null;
  amountProvisional: boolean;
  booking: { id: string; folderNumber: string } | null;
  importedBy: { id: string; firstName: string; lastName: string };
  importedAt: string;
  reviewedAt: string | null;
  appliedAt: string | null;
  _count: { attachments: number; tickets: number };
};

export type SupplierImportCandidate = {
  bookingId: string;
  folderNumber: string;
  customer: string;
  leadPassenger: string | null;
  passengers: Array<{ id: string; name: string }>;
  travelStartDate: string;
  travelEndDate: string | null;
  suppliers: Array<{
    id: string;
    supplierId: string;
    name: string;
    reference: string | null;
    description: string | null;
  }>;
  score: number;
  matches: string[];
  conflicts: string[];
};

export type SupplierImportExtraction = {
  supplierName: string | null;
  supplierAccountCode: string | null;
  supplierBookingReference: string | null;
  ibeReference: string | null;
  airlinePnr: string | null;
  bookingDate: string | null;
  reportedAmount: string | null;
  reportedCurrency: string | null;
  amountProvisional: boolean;
  passengers: Array<{
    title: string | null;
    firstName: string;
    middleName: string | null;
    lastName: string;
    passengerType: string;
  }>;
  tickets: Array<{
    ticketNumber: string;
    passengerName: string | null;
    airlineCode: string | null;
    issuedAt: string | null;
    status: string;
  }>;
  itinerary: {
    segments: Array<{
      sequence: number;
      marketingAirlineCode: string;
      flightNumber: string;
      departureAirportCode: string;
      arrivalAirportCode: string;
      departureLocal: string;
      arrivalLocal: string;
    }>;
  } | null;
  bookingStatus: string | null;
  ticketIssuanceStatus: string | null;
  conditions: string[];
  remarks: string[];
  warnings: string[];
};

export type SupplierImportDetail = SupplierImportSummary & {
  rawContent: string | null;
  extraction: SupplierImportExtraction;
  warnings: string[];
  reviewNotes: string | null;
  supplier: { id: string; name: string } | null;
  booking: {
    id: string;
    folderNumber: string;
    destination: string;
    travelStartDate: string;
    travelEndDate: string | null;
    customer: { firstName: string; lastName: string };
  } | null;
  bookingSupplier: {
    id: string;
    description: string | null;
    supplierId: string;
  } | null;
  attachments: Array<{
    id: string;
    kind: string;
    fileName: string;
    fileType: string;
    fileSize: number;
    bookingDocumentId: string | null;
    createdAt: string;
  }>;
  tickets: Array<{
    id: string;
    ticketNumber: string;
    status: string;
    passenger: {
      id: string;
      title: string | null;
      firstName: string;
      lastName: string;
    } | null;
  }>;
  candidates: SupplierImportCandidate[];
};

export type SupplierOption = {
  id: string;
  name: string;
  supplierType: string;
};

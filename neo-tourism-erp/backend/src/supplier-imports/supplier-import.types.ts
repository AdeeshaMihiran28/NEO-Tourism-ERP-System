import type { ParsedPnr } from '../pnr/pnr.types';

export interface SupplierPassenger {
  title: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  passengerType: 'ADULT' | 'CHILD' | 'INFANT';
}

export interface SupplierTicket {
  ticketNumber: string;
  passengerName: string | null;
  airlineCode: string | null;
  issuedAt: string | null;
  status: 'ISSUED' | 'VOIDED' | 'CANCELLED' | 'REPLACED' | 'UNKNOWN';
}

export interface SupplierExtraction {
  supplierName: string | null;
  supplierAccountCode: string | null;
  supplierBookingReference: string | null;
  ibeReference: string | null;
  airlinePnr: string | null;
  bookingDate: string | null;
  reportedAmount: string | null;
  reportedCurrency: string | null;
  amountProvisional: boolean;
  passengers: SupplierPassenger[];
  tickets: SupplierTicket[];
  itinerary: ParsedPnr | null;
  bookingStatus: string | null;
  ticketIssuanceStatus: string | null;
  conditions: string[];
  remarks: string[];
  warnings: string[];
}

export interface ParsedEmailAttachment {
  fileName: string;
  fileType: string;
  content: Buffer;
}

export interface ParsedEmail {
  messageId: string | null;
  subject: string | null;
  sender: string | null;
  normalizedText: string;
  attachments: ParsedEmailAttachment[];
  warnings: string[];
}

export interface UploadedSupplierFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export type PnrPassengerMatchStatus =
  "MATCHED" | "REVIEW_REQUIRED" | "MISSING" | "DUPLICATE";

export interface PnrPassenger {
  sequence: number;
  title: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  passengerType: "ADULT" | "CHILD" | "INFANT";
  matchStatus?: PnrPassengerMatchStatus;
  matchedBookingPassengerId?: string | null;
  matchedSalePassengerId?: string | null;
  warnings: string[];
}

export interface PnrSegment {
  sequence: number;
  journeyIndex: number;
  journeyType: "OUTBOUND" | "RETURN" | "MULTI_CITY";
  marketingAirlineCode: string;
  marketingAirlineName: string | null;
  operatingCarrierCode: string | null;
  operatingCarrierName: string | null;
  flightNumber: string;
  reservationClass: string | null;
  cabinClass: string | null;
  departureAirportCode: string;
  departureAirportName: string | null;
  departureCity: string | null;
  departureCountry: string | null;
  departureTimeZone: string | null;
  departureLocal: string;
  departureUtc: string | null;
  departureTerminal: string | null;
  arrivalAirportCode: string;
  arrivalAirportName: string | null;
  arrivalCity: string | null;
  arrivalCountry: string | null;
  arrivalTimeZone: string | null;
  arrivalLocal: string;
  arrivalUtc: string | null;
  arrivalTerminal: string | null;
  durationMinutes: number | null;
  layoverMinutes: number | null;
  overnightDayOffset: number | null;
  reservationStatus: string | null;
  bookedSeats: number | null;
  aircraft: string | null;
  baggageStatus:
    "INCLUDED" | "NOT_INCLUDED" | "REQUESTED" | "CONFIRMED" | "UNKNOWN";
  baggageAllowance: string | null;
  handBaggage: string | null;
  meal: string | null;
  additionalServices: string[];
  warnings: string[];
}

export interface PnrExtraction {
  format: "AMADEUS_CRYPTOGRAPHIC";
  parserVersion: string;
  pnr: string | null;
  bookingCreationDate: string | null;
  passengers: PnrPassenger[];
  segments: PnrSegment[];
  warnings: string[];
  requiresReview: boolean;
}

export interface PnrPreviewResponse {
  extraction: PnrExtraction;
  previousImport: { extraction: unknown } | null;
  differences: string[];
}

export interface PnrImportSummary {
  id: string;
  pnr: string | null;
  parserVersion: string;
  status: "APPLIED" | "SUPERSEDED";
  isCurrent: boolean;
  importedAt: string;
  warnings: unknown;
  bookingSupplier: { id: string; description: string | null } | null;
  importedBy: { id: string; firstName: string; lastName: string };
  _count: { segments: number; passengers: number };
}

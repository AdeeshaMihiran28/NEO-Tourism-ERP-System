export type PassengerTypeValue = 'ADULT' | 'CHILD' | 'INFANT';
export type PnrServiceStatusValue =
  'INCLUDED' | 'NOT_INCLUDED' | 'REQUESTED' | 'CONFIRMED' | 'UNKNOWN';

export interface ParsedPnrPassenger {
  sequence: number;
  title: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  passengerType: PassengerTypeValue;
  matchStatus?: 'MATCHED' | 'REVIEW_REQUIRED' | 'MISSING' | 'DUPLICATE';
  matchedBookingPassengerId?: string | null;
  matchedSalePassengerId?: string | null;
  warnings: string[];
}

export interface ParsedFlightSegment {
  sequence: number;
  journeyIndex: number;
  journeyType: 'OUTBOUND' | 'RETURN' | 'MULTI_CITY';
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
  baggageStatus: PnrServiceStatusValue;
  baggageAllowance: string | null;
  handBaggage: string | null;
  meal: string | null;
  additionalServices: string[];
  warnings: string[];
}

export interface ParsedPnr {
  format: 'AMADEUS_CRYPTOGRAPHIC';
  parserVersion: string;
  pnr: string | null;
  bookingCreationDate: string | null;
  passengers: ParsedPnrPassenger[];
  segments: ParsedFlightSegment[];
  warnings: string[];
  requiresReview: boolean;
}

export interface AirportReference {
  code: string;
  name: string;
  city: string;
  country: string;
  timeZone: string;
}

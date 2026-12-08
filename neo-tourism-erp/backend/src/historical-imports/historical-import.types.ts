export const HISTORICAL_FIELDS = [
  'monthOfSale',
  'bookingDate',
  'monthCompleted',
  'travelDate',
  'returnDate',
  'folderNumber',
  'adminAgentName',
  'salesAgentName',
  'customerName',
  'customerEmail',
  'customerPhone',
  'customerReference',
  'leadPassengerName',
  'additionalPassengers',
  'reservationDetails',
  'productsBooked',
  'supplierNames',
  'bookingReference',
  'pnr',
  'paymentMethod',
  'currency',
  'chargingAmount',
  'recordedRevenue',
  'supplierCost',
  'passengerCreditNote',
  'destination',
  'marketingDestination',
  'repeatReferral',
  'adminFee',
  'cardProcessingSurcharge',
  'importedProfit',
] as const;

export type HistoricalField = (typeof HISTORICAL_FIELDS)[number];
export type HistoricalMapping = Partial<Record<HistoricalField, string>>;
export type DateOrder = 'DMY' | 'MDY' | 'YMD';

export interface ParsedHistoricalFile {
  worksheetNames: string[];
  worksheetName: string | null;
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, unknown> }>;
  warnings: string[];
}

export interface UploadedHistoricalFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export const HEADER_ALIASES: Record<HistoricalField, string[]> = {
  monthOfSale: ['month of sale', 'sale month'],
  bookingDate: ['date of booking', 'booking date', 'sale date'],
  monthCompleted: ['month completed', 'completion month'],
  travelDate: ['travel date', 'departure date'],
  returnDate: ['return date'],
  folderNumber: ['folder number', 'folder no', 'folder #', 'folder'],
  adminAgentName: ['admin agent', 'admin name', 'admin advisor'],
  salesAgentName: ['agent name', 'sales agent', 'sales advisor'],
  customerName: ['customer name', 'client name'],
  customerEmail: ['customer email', 'email', 'email address'],
  customerPhone: ['customer phone', 'phone', 'telephone', 'mobile'],
  customerReference: ['customer reference', 'customer ref', 'client reference'],
  leadPassengerName: ['lead passenger', 'lead pax', 'passenger name'],
  additionalPassengers: [
    'additional passengers',
    'other passengers',
    'pax names',
  ],
  reservationDetails: [
    'booking reservations',
    'reservation details',
    'booking reference',
    'pnr',
  ],
  productsBooked: ['products booked', 'product', 'products'],
  supplierNames: ['suppliers', 'supplier names', 'supplier'],
  bookingReference: ['supplier booking reference', 'booking reference'],
  pnr: ['pnr', 'record locator'],
  paymentMethod: ['payment method', 'payment type'],
  currency: ['currency', 'currency code'],
  chargingAmount: ['charging amount', 'charged amount', 'selling price'],
  recordedRevenue: ['recorded revenue', 'revenue'],
  supplierCost: ['supplier cost', 'cost of sale', 'cost'],
  passengerCreditNote: [
    'passenger credit note',
    'customer credit note',
    'credit note',
  ],
  destination: ['destination'],
  marketingDestination: ['marketing destination'],
  repeatReferral: ['repeat / referral', 'repeat/referral', 'repeat referral'],
  adminFee: ['admin fee', 'administration fee'],
  cardProcessingSurcharge: [
    'surcharge',
    'card processing surcharge',
    'card surcharge',
  ],
  importedProfit: ['profit', 'total profit', 'recorded profit'],
};

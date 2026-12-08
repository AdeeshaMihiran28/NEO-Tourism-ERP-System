export interface BranchSummary {
  id: string;
  code: string;
  name: string;
  countryCode: string;
  timeZone: string;
  operationalCurrency: string;
  reportingCurrency: string;
  isActive: boolean;
  _count: { userAssignments: number; employeeAssignments: number };
}

export interface HistoricalImportSummary {
  id: string;
  branchId: string;
  sourceFileName: string;
  fileType: "CSV" | "XLSX";
  worksheetName: string | null;
  status: string;
  dryRun: boolean;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  conflictRows: number;
  reviewRows: number;
  importedRows: number;
  failedRows: number;
  createdAt: string;
  completedAt: string | null;
  branch: { code: string; name: string };
  createdBy: { id: string; firstName: string; lastName: string; email: string };
}

export interface HistoricalImportRow {
  id: string;
  rowNumber: number;
  status: string;
  originalValues: Record<string, unknown>;
  normalizedValues: Record<string, unknown> | null;
  validationErrors: string[] | null;
  validationWarnings: string[] | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedBy: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
  importedAt: string | null;
}

export interface HistoricalImportDetail extends HistoricalImportSummary {
  headerRow: number;
  mapping: Record<string, string>;
  dateOrder: "DMY" | "MDY" | "YMD" | null;
  sourceTotals: Record<string, string> | null;
  importTotals: Record<string, string> | null;
  approvedBy: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
  approvedAt: string | null;
  rows: HistoricalImportRow[];
  rowsTruncated: boolean;
}

export interface HistoricalColumns {
  worksheetNames: string[];
  worksheetName: string | null;
  headerRow: number;
  headers: string[];
  mapping: Record<string, string>;
}

export interface PagedHistoricalImports {
  data: HistoricalImportSummary[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

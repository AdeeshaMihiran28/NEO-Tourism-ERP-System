import type { SalePerson } from "./sale";

export type BookingTemplateType = "FULL_PAYMENT" | "DEPOSIT";
export type CommunicationStatus =
  | "DRAFT"
  | "QUEUED"
  | "SENT"
  | "FAILED"
  | "RECEIVED"
  | "UNMATCHED"
  | "AMBIGUOUS";

export interface BookingTemplateVersion {
  id: string;
  version: number;
  subjectTemplate: string;
  htmlTemplate: string;
  textTemplate: string;
  status: "DRAFT" | "APPROVED" | "RETIRED";
  createdAt: string;
}

export interface BookingTemplate {
  id: string;
  name: string;
  type: BookingTemplateType;
  isActive: boolean;
  versions: BookingTemplateVersion[];
}

export interface BookingCommunication {
  id: string;
  direction: "OUTBOUND" | "INBOUND";
  status: CommunicationStatus;
  deliveryStatus: "UNKNOWN" | "ACCEPTED" | "DELIVERED" | "FAILED";
  isMock: boolean;
  sender: string | null;
  recipient: string | null;
  subject: string;
  htmlContent: string | null;
  textContent: string;
  renderWarnings: string[];
  synchronizationStatus: string | null;
  requiresRenewedApproval: boolean;
  sentAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  createdBy: SalePerson | null;
  attachments: Array<{
    document: { id: string; fileName: string; category: string };
  }>;
}

export interface BookingCommunicationWorkspace {
  provider: {
    provider: "MOCK" | "MICROSOFT_GRAPH" | null;
    state: "MOCK_ONLY" | "CONFIGURED_NOT_AUTHORIZED" | "NOT_CONFIGURED";
    configured: boolean;
    liveVerified: false;
    canSend: boolean;
  };
  communications: BookingCommunication[];
  approvals: Array<{
    id: string;
    status: string;
    notes: string | null;
    requestedCorrections: string | null;
    reviewedAt: string;
    reviewedBy: SalePerson;
  }>;
  protection: {
    applicability: "UNKNOWN" | "APPLICABLE" | "NOT_APPLICABLE";
    certificateStatus: string;
    certificateReference: string | null;
    notes: string | null;
  } | null;
  checklistEvidence: Array<{
    id: string;
    notes: string | null;
    checklistItem: { itemType: string };
    document: { id: string; fileName: string } | null;
    communication: { id: string; subject: string; status: string } | null;
  }>;
}

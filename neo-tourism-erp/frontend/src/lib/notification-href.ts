import type { NotificationItem } from "@/types/notification";

export function notificationHref(
  notification: NotificationItem,
): string | null {
  const id = notification.entityId;
  switch (notification.entityType) {
    case "NeoDirectConversation":
      return id ? `/neo-connect?conversation=${id}` : "/neo-connect";
    case "NeoMailMessage":
      return id ? `/neo-mail?message=${id}` : "/neo-mail";
    case "Lead":
      return id ? `/leads/${id}` : "/leads/live";
    case "SaleSubmission":
      return id
        ? notification.type === "NEW_SALE"
          ? `/admin/sales/${id}`
          : `/sales/submissions/${id}`
        : "/sales/submissions";
    case "Booking":
      return id ? `/bookings/${id}` : "/bookings";
    case "DepositApproval":
      return "/management/deposits";
    case "DepositRequest":
      return "/sales/deposits";
    case "LeaveRequest":
      return "/hr/leave";
    case "Employee":
      return id ? `/hr/employees/${id}` : "/hr/employees";
    case "EmployeeDocument":
      return "/hr/documents";
    case "OnboardingTask":
      return "/hr/onboarding";
    case "OffboardingTask":
      return "/hr/offboarding";
    case "EmployeeAccessReview":
      return "/hr/overview";
    case "User":
      return "/it/users";
    case "ITTicket":
      return "/it/tickets";
    case "AccessRequest":
      return "/it/access-requests";
    case "ITAsset":
      return "/it/assets";
    case "Reconciliation":
      return "/accounts/reconciliation";
    case "ReconciliationDiscrepancy":
      return "/accounts/discrepancies";
    case "MarketingDeal":
      return id ? `/marketing/deals/${id}` : "/marketing/deals";
    case "MarketingContent":
      return id ? `/marketing/content/${id}` : "/marketing/content";
    case "MarketingCampaign":
      return id ? `/marketing/campaigns/${id}` : "/marketing";
    case "MarketingSalesSignal":
      return "/sales/marketing-signals";
    case "MarketingOpportunity":
      return "/marketing/radar";
    case "NeoTrioIdea":
      return "/marketing/neotrio/ideas";
    case "NeoTrioProduction":
      return "/marketing/neotrio/production";
    default:
      return null;
  }
}

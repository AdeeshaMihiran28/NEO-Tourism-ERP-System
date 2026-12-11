export const NOTIFICATION_SYNC_KEY = "neo-notifications-refresh";

export function announceNotificationChange() {
  window.dispatchEvent(new Event("neo-notifications-changed"));
  try {
    window.localStorage.setItem(NOTIFICATION_SYNC_KEY, String(Date.now()));
  } catch {
    // Same-tab refresh still works if storage is unavailable.
  }
}

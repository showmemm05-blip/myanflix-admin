export const DEPOSIT_NOTIFICATION_PARAM = "deposit";
export const PENDING_DEPOSITS_HREF = "/deposits?status=pending";

export function depositNotificationHref(id: string) {
  return `/deposits?${new URLSearchParams({ [DEPOSIT_NOTIFICATION_PARAM]: id })}`;
}

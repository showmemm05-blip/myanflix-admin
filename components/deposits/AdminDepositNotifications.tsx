"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useRole } from "@/lib/context/role-context";
import { useLanguage } from "@/lib/context/language-context";
import { getSocket } from "@/lib/socket";
import { formatKyat } from "@/lib/currency";
import { userLabel } from "@/lib/user-label";
import { depositNotificationHref } from "@/lib/deposit-notification-link";
import type { DepositCreatedEvent } from "@/lib/realtime-rows";

/**
 * Mounted once at the app root so a new deposit request surfaces a toast no
 * matter which page the admin is currently on — the Deposits page's own
 * listener (app/deposits/page.tsx) only prepends to its local table
 * state and deliberately doesn't toast, to avoid a duplicate notification
 * when an admin happens to already be on that page.
 */
export function AdminDepositNotifications() {
  const router = useRouter();
  const { can } = useRole();
  // The toast mirrors the deposits queue, so it follows the same permission.
  const canReviewDeposits = can("DEPOSITS.VIEW");
  const { t } = useLanguage();

  useEffect(() => {
    if (!canReviewDeposits) return;
    const socket = getSocket();
    if (!socket) return;

    const handleCreated = (event: DepositCreatedEvent) => {
      toast.info(t.deposits.notifications.newRequestTitle, {
        description: t.deposits.notifications.newRequestDescription(
          userLabel(event),
          formatKyat(event.amount),
          event.paymentMethod,
        ),
        action: { label: t.navbar.openDeposit, onClick: () => router.push(depositNotificationHref(event.id)) },
      });
    };

    socket.on("deposit.created", handleCreated);
    return () => {
      socket.off("deposit.created", handleCreated);
    };
  }, [canReviewDeposits, router, t]);

  return null;
}

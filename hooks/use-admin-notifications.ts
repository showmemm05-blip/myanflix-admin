"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRole } from "@/lib/context/role-context";
import { getSocket } from "@/lib/socket";
import { depositService } from "@/services/api/depositService";
import { depositFromCreatedEvent, type DepositCreatedEvent } from "@/lib/realtime-rows";
import { useDebouncedCallback } from "@/lib/hooks/use-debounced-callback";
import type { Deposit, DepositStatus } from "@/types/deposit";

const MAX_ITEMS = 8;

const EMPTY_QUEUE: { items: Deposit[]; total: number } = { items: [], total: 0 };

/**
 * The admin bell's real data source: deposits still awaiting review. Seeded
 * from the API on mount, then grows live via the same `deposit.created`
 * socket event AdminDepositNotifications already toasts from — this just
 * also keeps a persistent list instead of a toast-then-gone one.
 *
 * The list shows recent items and uses the full pending total for the badge.
 */
export function useAdminNotifications() {
  const { can } = useRole();
  // The bell lists pending deposits — the same read the Deposits page makes.
  const canReviewDeposits = can("DEPOSITS.VIEW");
  const [queue, setQueue] = useState(EMPTY_QUEUE);
  const requestVersion = useRef(0);

  const refresh = useCallback(() => {
    if (!canReviewDeposits) return;
    const version = ++requestVersion.current;
    depositService
      .getAll({ status: "PENDING", limit: MAX_ITEMS })
      .then(({ items, total }) => {
        if (version === requestVersion.current) setQueue({ items, total });
      })
      .catch(() => {});
  }, [canReviewDeposits]);
  const reconcile = useDebouncedCallback(refresh, 250);

  useEffect(() => {
    if (!canReviewDeposits) return;

    refresh();

    const socket = getSocket();
    const handleCreated = (event: DepositCreatedEvent) => {
      requestVersion.current += 1;
      setQueue((prev) => prev.items.some(({ id }) => id === event.id) ? prev : {
        items: [depositFromCreatedEvent(event), ...prev.items].slice(0, MAX_ITEMS),
        total: prev.total + 1,
      });
      reconcile();
    };
    const handleUpdated = ({ id, status }: { id: string; status: DepositStatus }) => {
      if (status === "PENDING") return;
      requestVersion.current += 1;
      setQueue((prev) => {
        const items = prev.items.filter((item) => item.id !== id);
        return items.length === prev.items.length ? prev : { items, total: Math.max(0, prev.total - 1) };
      });
      reconcile();
    };

    socket?.on("deposit.created", handleCreated);
    socket?.on("deposit.updated", handleUpdated);
    return () => {
      requestVersion.current += 1;
      socket?.off("deposit.created", handleCreated);
      socket?.off("deposit.updated", handleUpdated);
    };
  }, [canReviewDeposits, refresh, reconcile]);

  // Filtered on read rather than cleared in the effect: if the permission is
  // revoked mid-session the bell empties immediately, without a second render
  // pass just to zero the list out.
  const visible = canReviewDeposits ? queue : EMPTY_QUEUE;
  return { items: visible.items, count: visible.total, refresh };
}

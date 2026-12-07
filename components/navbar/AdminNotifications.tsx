"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, Bell, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useAdminNotifications } from "@/hooks/use-admin-notifications";
import { useLanguage } from "@/lib/context/language-context";
import { formatKyat } from "@/lib/currency";
import { depositNotificationHref, PENDING_DEPOSITS_HREF } from "@/lib/deposit-notification-link";
import { useNow } from "@/lib/hooks/use-now";
import { cn } from "@/lib/utils";

export function AdminNotifications() {
  const { t, language } = useLanguage();
  const { items, count, refresh } = useAdminNotifications();
  const [open, setOpen] = useState(false);
  const now = useNow();
  const relativeTime = new Intl.RelativeTimeFormat(language === "mm" ? "my" : "en", { style: "short" });
  const summary = t.navbar.depositsAwaitingReview(count);

  function timeLabel(createdAt: string) {
    const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
    if (!Number.isFinite(minutes)) return "—";
    if (minutes < 1) return t.navbar.notificationJustNow;
    if (minutes < 60) return relativeTime.format(-minutes, "minute");
    if (minutes < 1_440) return relativeTime.format(-Math.floor(minutes / 60), "hour");
    return relativeTime.format(-Math.floor(minutes / 1_440), "day");
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) refresh();
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`${t.navbar.notifications}, ${summary}`}
            className={cn("h-9 shrink-0 gap-2 px-2.5", count > 0 && "border-primary/30 bg-primary/10 hover:bg-primary/15")}
          />
        }
      >
        <Bell aria-hidden="true" className="size-4 text-primary" />
        <span className="hidden md:inline">{t.navbar.notifications}</span>
        {count > 0 && (
          <span aria-hidden="true" className="grid min-h-5 min-w-5 place-items-center rounded-md bg-[var(--primary-solid)] px-1 text-[11px] font-bold tabular-nums text-primary-foreground">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(26rem,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0">
        <div className="flex items-start justify-between gap-2 px-4 pb-3 pt-4">
          <div className="min-w-0">
            <PopoverTitle className="text-lg font-semibold">{t.navbar.notifications}</PopoverTitle>
            {count > 0 && <PopoverDescription className="mt-0.5 text-xs">{summary}</PopoverDescription>}
          </div>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={t.common.close} onClick={() => setOpen(false)}>
            <X aria-hidden="true" className="size-4" />
          </Button>
        </div>

        {items.length === 0 ? (
          <p className="px-4 pb-5 text-sm text-muted-foreground">{t.navbar.nothingPendingRightNow}</p>
        ) : (
          <>
            <ul className="max-h-[min(24rem,48dvh)] overflow-y-auto px-2.5 pb-1.5">
              {items.map((deposit, index) => (
                <li key={deposit.id} className="border-b border-border last:border-b-0">
                  <Link
                    href={depositNotificationHref(deposit.id)}
                    onNavigate={() => setOpen(false)}
                    className={cn(
                      "grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg px-2.5 py-2.5 transition-colors hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:gap-2.5",
                      index === 0 && "bg-primary/12 shadow-[inset_3px_0_0_var(--primary)]",
                    )}
                  >
                    <span className="grid size-8 place-items-center rounded-lg bg-success/12 text-success sm:size-9">
                      <ArrowDownLeft aria-hidden="true" className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-semibold leading-tight">{deposit.userName}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                        <span>{deposit.paymentMethod}</span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={deposit.createdAt}>
                          {timeLabel(deposit.createdAt)}
                        </time>
                      </span>
                    </span>
                    <span className="whitespace-nowrap text-sm font-semibold tabular-nums">{formatKyat(deposit.amount)}</span>
                    <ChevronRight aria-hidden="true" className="size-4 text-primary" />
                  </Link>
                </li>
              ))}
            </ul>
            <Link href={PENDING_DEPOSITS_HREF} onNavigate={() => setOpen(false)} className="flex min-h-11 items-center justify-between gap-2 border-t border-border bg-secondary/35 px-4 text-sm font-medium text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
              {t.navbar.viewPendingDeposits}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

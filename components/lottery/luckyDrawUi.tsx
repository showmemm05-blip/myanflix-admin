"use client";
import { useEffect } from "react";
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge";
import { useLanguage } from "@/lib/context/language-context";
import type { Campaign } from "@/services/api/luckyDrawService";

export const PAGE_SIZE = 25;
export const numberLabel = (n: number, last: number) =>
  String(n).padStart(Math.max(3, String(last).length), "0");
export function useCopy() {
  const { language } = useLanguage();
  return (en: string, mm: string) => (language === "mm" ? mm : en);
}
const statusTone: Record<Campaign["status"], StatusTone> = {
  active: "success",
  scheduled: "neutral",
  ended: "neutral",
  announced: "info",
};

export function LuckyStatusBadge({ value }: { value: Campaign["status"] }) {
  const tr = useCopy();
  const status = {
    active: tr("Active", "ရောင်းချနေသည်"),
    ended: tr("Ended", "ပြီးဆုံးပြီ"),
    scheduled: tr("Scheduled", "စီစဉ်ထားသည်"),
    announced: tr("Winner announced", "ဆုရှင် ကြေညာပြီး"),
  };
  return <StatusBadge label={status[value]} tone={statusTone[value]} />;
}
export function useCampaignRefresh(refetch: () => void) {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refetch();
    }, 10000);
    return () => clearInterval(timer);
  }, [refetch]);
}

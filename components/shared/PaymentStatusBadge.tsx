"use client";

import { StatusBadge } from "@/components/shared/StatusBadge";
import { useLanguage } from "@/lib/context/language-context";
import { REVIEW_STATUS_TONE } from "@/lib/status-tones";

const tones = {
  ...REVIEW_STATUS_TONE,
  COMPLETED: "success",
  FAILED: "danger",
} as const;

export function PaymentStatusBadge({ status }: { status: keyof typeof tones }) {
  const { language, t } = useLanguage();
  const labels = {
    PENDING: t.shared.statusPending,
    APPROVED: t.shared.statusApproved,
    REJECTED: t.shared.statusRejected,
    COMPLETED: t.shared.statusCompleted,
    FAILED: t.shared.statusFailed,
  };
  return <StatusBadge label={language === "mm" ? labels[status] : status} tone={tones[status]} />;
}

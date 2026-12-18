"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BankScreenshot } from "@/components/shared/BankScreenshot";
import { useLanguage } from "@/lib/context/language-context";
import { withdrawalService, type PayoutPreparation as Preparation } from "@/services/api/withdrawalService";
import type { PaymentAccount } from "@/types/payment-account";

export const KBZPAY_ACCOUNT = /^(?:kbz\s*pay|k\s*pay)$/i;

function BankPayoutReview({ disabled, onConfirm, onMatch }: {
  disabled: boolean;
  onConfirm: (reference: string) => void;
  onMatch: (txCode: string) => void;
}) {
  const { t } = useLanguage();
  const copy = t.withdrawals.payoutPreparation;
  const inputId = useId();
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [txCode, setTxCode] = useState("");
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{copy.reviewInstructions}</p>
      <Label htmlFor={inputId + "-txn"}>{copy.transactionId}</Label>
      <Input id={inputId + "-txn"} value={txCode} maxLength={64} disabled={disabled} autoComplete="off"
        onChange={event => setTxCode(event.target.value)} />
      <Button size="sm" variant="outline" disabled={disabled || !/^(?=.*\d)[a-zA-Z0-9]{6,64}$/.test(txCode.trim())}
        onClick={() => onMatch(txCode.trim())}>{copy.matchReceipt}</Button>
      <details className="rounded-md border border-border p-2">
        <summary className="cursor-pointer text-sm font-medium">{copy.recordFailure}</summary>
        <div className="mt-2 space-y-2">
          <Label htmlFor={inputId}>{copy.failureReference}</Label>
          <Input id={inputId} value={reference} maxLength={120} disabled={disabled}
            onChange={event => setReference(event.target.value)} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={confirmed} disabled={disabled}
              onChange={event => setConfirmed(event.target.checked)} />
            {copy.finalFailureConfirmed}
          </label>
          <Button size="sm" variant="outline" disabled={disabled || !confirmed || reference.trim().length < 6}
            onClick={() => onConfirm(reference.trim())}>{copy.recordFailure}</Button>
        </div>
      </details>
    </div>
  );
}

export function PayoutPreparation({ withdrawalId, accounts, canViewReceipt, pending }: {
  withdrawalId: string;
  accounts: PaymentAccount[];
  canViewReceipt: boolean;
  pending: boolean;
}) {
  const { t } = useLanguage();
  const copy = t.withdrawals.payoutPreparation;
  const formId = useId();
  const [selectedAccount, setSelectedAccount] = useState<string | null>(null);
  const [editedNotes, setNotes] = useState<string | null>(null);
  const [preparation, setPreparation] = useState<Preparation | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [showReceipt, setShowReceipt] = useState(false);
  const mutationVersion = useRef(0);
  const selectable = accounts.filter(account => account.isActive && KBZPAY_ACCOUNT.test(account.type));
  const accountId = selectedAccount ?? preparation?.paymentAccountId ?? "";
  const blocked = preparation?.state === "BLOCKED";
  const notes = editedNotes ?? (preparation?.notes || "Payment");
  const editable = pending && loaded && !statusUnavailable && (!preparation || blocked);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const version = mutationVersion.current;
      try {
        const result = await withdrawalService.getPayoutPreparation(withdrawalId);
        if (active && version === mutationVersion.current) {
          setLoaded(true);
          setStatusUnavailable(false);
          setPreparation(result.preparation);
        }
      } catch {
        if (active && version === mutationVersion.current) setStatusUnavailable(true);
      } finally {
        if (active) timer = setTimeout(refresh, 4000);
      }
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [withdrawalId]);

  const updatePreparation = async (action: () => Promise<{ preparation: Preparation }>) => {
    mutationVersion.current++;
    setSaving(true);
    setMessage("");
    try {
      const { preparation } = await action();
      setPreparation(preparation);
      setStatusUnavailable(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : copy.unavailable);
    } finally {
      mutationVersion.current++;
      setSaving(false);
    }
  };

  if (!pending && !preparation) return null;

  return (
    <section className="mt-3 space-y-3 rounded-lg border border-border p-3" aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`} className="text-sm font-semibold">{copy.title}</h3>
      <div className={blocked ? "rounded-md border border-warning/35 bg-warning/10 p-2 text-xs text-warning" : "space-y-1 text-xs text-muted-foreground"}>
        <p role="status">
          {preparation ? copy.states[preparation.state] : loaded ? copy.instructions : copy.unavailable}
          {preparation?.receiptTxCode && <span className="ml-2 font-mono">{preparation.receiptTxCode}</span>}
        </p>
        {preparation?.reason && <p role="alert" className="mt-1 font-medium">{preparation.reason}</p>}
        {preparation?.recoveryTxCode && <p role="status">{copy.waitingForReceipt(preparation.recoveryTxCode)}</p>}
        {statusUnavailable && <p role="alert">{copy.statusUnavailable}</p>}
      </div>
      {editable && (
        <div className="space-y-2">
          <Label htmlFor={`${formId}-account`}>{copy.account}</Label>
          <select id={`${formId}-account`} value={accountId} onChange={event => setSelectedAccount(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" disabled={saving}>
            <option value="">{copy.selectAccount}</option>
            {selectable.map(account => <option key={account.id} value={account.id}>{[account.subname, account.accountName].filter(Boolean).join(" · ")}</option>)}
          </select>
          <Label htmlFor={`${formId}-notes`}>{copy.notes}</Label>
          <Input id={`${formId}-notes`} maxLength={80} value={notes} onChange={event => setNotes(event.target.value)} disabled={saving} />
          <Button size="sm" onClick={() => void updatePreparation(() =>
            withdrawalService.queuePayoutPreparation(withdrawalId, accountId, notes.trim() || "Payment"))}
            disabled={!selectable.some(account => account.id === accountId) || saving || !/^[A-Za-z0-9 .,\-_]*$/.test(notes)}>
            {saving ? t.common.saving : blocked ? copy.retry : copy.queue}
          </Button>
          {!/^[A-Za-z0-9 .,\-_]*$/.test(notes) && <p className="text-xs text-warning">{copy.noteFormat}</p>}
        </div>
      )}
      {pending && preparation?.state === "NEEDS_REVIEW" && preparation.attemptId && (
        <BankPayoutReview key={preparation.attemptId} disabled={saving || statusUnavailable}
          onMatch={txCode => void updatePreparation(() =>
            withdrawalService.reconcilePayoutReceipt(withdrawalId, preparation.attemptId, txCode))}
          onConfirm={reference => void updatePreparation(() =>
            withdrawalService.confirmPayoutFailure(withdrawalId, preparation.attemptId, reference))} />
      )}
      {canViewReceipt && preparation?.state === "RECEIPT_SAVED" && (
        showReceipt ? <BankScreenshot rowId={withdrawalId} load={() => withdrawalService.getPayoutReceipt(withdrawalId)} />
          : <Button size="sm" variant="outline" onClick={() => setShowReceipt(true)}>{copy.receipt}</Button>
      )}
      {message && <p role="alert" className="text-xs text-warning">{message}</p>}
    </section>
  );
}

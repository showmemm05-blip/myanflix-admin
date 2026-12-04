"use client";

import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/lib/context/language-context";
import { withdrawalService, type PayoutPreparation as Preparation } from "@/services/api/withdrawalService";
import type { PaymentAccount } from "@/types/payment-account";

export const KBZPAY_ACCOUNT = /^(?:kbz\s*pay|k\s*pay)$/i;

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
  const [receiptUrl, setReceiptUrl] = useState("");
  const selectable = accounts.filter(account => account.isActive && KBZPAY_ACCOUNT.test(account.type));
  const accountId = selectedAccount ?? preparation?.paymentAccountId ?? "";
  const blocked = preparation?.state === "BLOCKED";
  const canPrepareAgain = Boolean(preparation?.canPrepareAgain);
  const notes = editedNotes ?? (preparation?.notes || "Payment");
  const editable = pending && loaded && !statusUnavailable && (!preparation || blocked || canPrepareAgain);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const result = await withdrawalService.getPayoutPreparation(withdrawalId);
        if (active) {
          setLoaded(true);
          setStatusUnavailable(false);
          setPreparation(result.preparation);
        }
      } catch {
        if (active) setStatusUnavailable(true);
      } finally {
        if (active) timer = setTimeout(refresh, 4000);
      }
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [withdrawalId]);

  useEffect(() => () => { if (receiptUrl) URL.revokeObjectURL(receiptUrl); }, [receiptUrl]);

  const prepare = async () => {
    setSaving(true);
    setMessage("");
    try {
      const { preparation } = await withdrawalService.queuePayoutPreparation(withdrawalId, accountId, notes.trim() || "Payment", canPrepareAgain);
      setPreparation(preparation);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : copy.unavailable);
    } finally {
      setSaving(false);
    }
  };

  const readReceipt = async () => {
    try {
      setReceiptUrl(URL.createObjectURL(await withdrawalService.getPayoutReceipt(withdrawalId)));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : copy.unavailable);
    }
  };

  if (!pending && !preparation) return null;

  return (
    <section className="mt-3 space-y-3 rounded-lg border border-border p-3" aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`} className="text-sm font-medium">{copy.title}</h3>
      <div className={blocked ? "rounded-md border border-warning/35 bg-warning/10 p-2 text-xs text-warning" : "space-y-1 text-xs text-muted-foreground"}>
        <p role="status">
          {preparation ? copy.states[preparation.state] : loaded ? copy.instructions : copy.unavailable}
          {preparation?.receiptTxCode && <span className="ml-2 font-mono">{preparation.receiptTxCode}</span>}
        </p>
        {preparation?.reason && <p role="alert" className="mt-1 font-medium">{preparation.reason}</p>}
        {statusUnavailable && <p role="alert">{copy.statusUnavailable}</p>}
        {pending && canPrepareAgain && <p>{copy.expired}</p>}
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
          <Button size="sm" onClick={() => void prepare()}
            disabled={!selectable.some(account => account.id === accountId) || saving || !/^[A-Za-z0-9 .,\-_]*$/.test(notes)}>
            {saving ? t.common.saving : canPrepareAgain ? copy.prepareAgain : blocked ? copy.retry : copy.queue}
          </Button>
          {!/^[A-Za-z0-9 .,\-_]*$/.test(notes) && <p className="text-xs text-warning">{copy.noteFormat}</p>}
        </div>
      )}
      {canViewReceipt && preparation?.state === "RECEIPT_SAVED" && (
        receiptUrl ? <a href={receiptUrl} target="_blank" rel="noreferrer" className="text-sm underline">{copy.receipt}</a>
          : <Button size="sm" variant="outline" onClick={() => void readReceipt()}>{copy.receipt}</Button>
      )}
      {message && <p role="alert" className="text-xs text-warning">{message}</p>}
    </section>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ListTree, Plus, Settings2, Wallet } from "lucide-react";
import { ErrorState } from "@/components/shared/ErrorState";
import { EmptyState } from "@/components/shared/EmptyState";
import { RequirePermission } from "@/components/shared/RequirePermission";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/tables/DataTable";
import { getPaymentAccountColumns } from "@/components/payment-accounts/columns";
import { PaymentAccountFormDialog } from "@/components/payment-accounts/PaymentAccountFormDialog";
import { ManagePaymentMethodsDialog } from "@/components/payment-accounts/ManagePaymentMethodsDialog";
import { useAsyncData } from "@/lib/hooks/use-async-data";
import { paymentAccountService } from "@/services/api/paymentAccountService";
import { ApiError } from "@/services/api/apiClient";
import type { PaymentAccount, PaymentAccountType } from "@/types/payment-account";
import { toast } from "sonner";
import { useLanguage } from "@/lib/context/language-context";
import { useRole } from "@/lib/context/role-context";
import { getSocket } from "@/lib/socket";

function PaymentAccountsContent() {
  const { t } = useLanguage();
  const { can, canAny } = useRole();
  const canCreate = can("PAYMENT_ACCOUNTS.CREATE");
  // The "Manage methods" dialog is CRUD over the payment-method catalogue,
  // a different module from the accounts this table lists.
  const canManageMethods = canAny([
    "PAYMENT_METHODS.CREATE",
    "PAYMENT_METHODS.EDIT",
    "PAYMENT_METHODS.DELETE",
  ]);
  const { data, isInitialLoading, error, refetch } = useAsyncData(
    () => paymentAccountService.getAccounts(),
    [],
  );
  const { data: types } = useAsyncData(() => paymentAccountService.getTypes(), []);
  const [typeOverrides, setTypeOverrides] = useState<PaymentAccountType[] | null>(null);
  const accounts = useMemo(() => data ?? [], [data]);
  const availableTypes = typeOverrides ?? types ?? [];

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    // Minimal {paymentAccountId} signal — every balance/ledger change on any
    // account (manual entry, deposit/withdrawal link/relink) just triggers a
    // refetch of the list rather than trying to patch one row's Decimal
    // fields client-side.
    socket.on("payment-account.updated", refetch);
    return () => {
      socket.off("payment-account.updated", refetch);
    };
  }, [refetch]);

  const accountCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const account of accounts) {
      counts[account.type] = (counts[account.type] ?? 0) + 1;
    }
    return counts;
  }, [accounts]);

  const [formOpen, setFormOpen] = useState(false);
  const [manageMethodsOpen, setManageMethodsOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<PaymentAccount | null>(null);
  const [statusTarget, setStatusTarget] = useState<PaymentAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PaymentAccount | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

  const handleToggleStatus = async () => {
    if (!statusTarget) return;
    setStatusSubmitting(true);
    try {
      const updated = await paymentAccountService.updateAccount(statusTarget.id, {
        isActive: !statusTarget.isActive,
      });
      refetch();
      toast.success(
        updated.isActive
          ? t.paymentAccounts.toggleStatus.activatedToast
          : t.paymentAccounts.toggleStatus.deactivatedToast,
        {
          description: updated.isActive
            ? t.paymentAccounts.toggleStatus.activatedDescription(statusTarget.accountName)
            : t.paymentAccounts.toggleStatus.deactivatedDescription(statusTarget.accountName),
        },
      );
      setStatusTarget(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t.common.somethingWentWrong);
    } finally {
      setStatusSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleteSubmitting(true);
    try {
      await paymentAccountService.deleteAccount(deleteTarget.id);
      refetch();
      toast.success(t.paymentAccounts.deleteAccount.deletedToast, {
        description: t.paymentAccounts.deleteAccount.deletedDescription(deleteTarget.accountName),
      });
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t.common.somethingWentWrong);
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const columns = getPaymentAccountColumns({
    types: availableTypes,
    canEdit: can("PAYMENT_ACCOUNTS.EDIT"),
    canDelete: can("PAYMENT_ACCOUNTS.DELETE"),
    onEdit: (account) => {
      setEditTarget(account);
      setFormOpen(true);
    },
    onToggleStatus: setStatusTarget,
    onDelete: setDeleteTarget,
    t,
  });

  const pageActions = (
    <>
      {can("PAYMENT_ACCOUNTS.LEDGER_MANAGE") && (
        <Button
          variant="outline"
          render={<Link href="/finance/payment-accounts/transactions" />}
          nativeButton={false}
        >
          <ListTree className="size-4" />
          {t.paymentAccountLedger.list.allTransactionsLink}
        </Button>
      )}
      {canManageMethods && (
        <Button variant="outline" onClick={() => setManageMethodsOpen(true)}>
          <Settings2 className="size-4" />
          {t.paymentAccounts.page.manageMethods}
        </Button>
      )}
      {canCreate && (
        <Button
          onClick={() => {
            setEditTarget(null);
            setFormOpen(true);
          }}
        >
          <Plus className="size-4" />
          {t.paymentAccounts.page.addAccount}
        </Button>
      )}
    </>
  );

  if (error) {
    return (
      <div>
        <ErrorState description={t.paymentAccountLedger.list.loadError} onRetry={refetch} />
      </div>
    );
  }

  return (
    <div>
      {!isInitialLoading && accounts.length === 0 ? (
        // The table (and its toolbar) is hidden here — keep the buttons
        // reachable so the first account can be added.
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap justify-end gap-2">{pageActions}</div>
          <EmptyState
            icon={Wallet}
            title={t.paymentAccountLedger.list.emptyTitle}
            description={t.paymentAccountLedger.list.emptyDescription}
          />
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={accounts}
          isLoading={isInitialLoading}
          searchKey="accountName"
          searchPlaceholder={t.paymentAccountLedger.list.searchPlaceholder}
          toolbar={pageActions}
        />
      )}

      <ManagePaymentMethodsDialog
        open={manageMethodsOpen}
        onOpenChange={setManageMethodsOpen}
        types={availableTypes}
        accountCounts={accountCounts}
        onTypesChanged={setTypeOverrides}
        // A rename is carried onto the accounts by the server, so re-read them.
        onAccountsRenamed={refetch}
      />

      <PaymentAccountFormDialog
        account={editTarget}
        types={availableTypes}
        open={formOpen}
        onOpenChange={(o) => {
          setFormOpen(o);
          if (!o) setEditTarget(null);
        }}
        onSaved={refetch}
      />

      <ConfirmDialog
        open={!!statusTarget}
        onOpenChange={(o) => !o && setStatusTarget(null)}
        title={
          statusTarget?.isActive
            ? t.paymentAccounts.toggleStatus.deactivateTitle
            : t.paymentAccounts.toggleStatus.activateTitle
        }
        description={
          statusTarget?.isActive
            ? t.paymentAccounts.toggleStatus.deactivateDescription(statusTarget?.accountName ?? "")
            : t.paymentAccounts.toggleStatus.activateDescription(statusTarget?.accountName ?? "")
        }
        confirmLabel={
          statusTarget?.isActive
            ? t.paymentAccounts.toggleStatus.deactivate
            : t.paymentAccounts.toggleStatus.activate
        }
        variant={statusTarget?.isActive ? "destructive" : "default"}
        loading={statusSubmitting}
        onConfirm={handleToggleStatus}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={t.paymentAccounts.deleteAccount.title}
        description={t.paymentAccounts.deleteAccount.description(deleteTarget?.accountName ?? "")}
        confirmLabel={t.common.delete}
        variant="destructive"
        loading={deleteSubmitting}
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default function PaymentAccountsPage() {
  const { t } = useLanguage();
  return (
    <RequirePermission
      permission="PAYMENT_ACCOUNTS.VIEW"
      title={t.paymentAccountLedger.list.title}
      description={t.paymentAccountLedger.list.description}
    >
      <PaymentAccountsContent />
    </RequirePermission>
  );
}

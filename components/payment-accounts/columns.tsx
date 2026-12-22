"use client";

import { format } from "date-fns";
import Image from "next/image";
import type { ColumnDef } from "@tanstack/react-table";
import { History, ImageIcon, Pencil, Power, Trash2 } from "lucide-react";
import { RowActionButton, RowActions } from "@/components/tables/RowActions";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { formatKyat } from "@/lib/currency";
import { userLabel } from "@/lib/user-label";
import type { PaymentAccount, PaymentAccountType } from "@/types/payment-account";
import type { TranslationShape } from "@/lib/i18n/translations";

interface GetPaymentAccountColumnsOptions {
  /** Supplies each method's logo; an empty list just falls back to the placeholder icon. */
  types: PaymentAccountType[];
  /** PAYMENT_ACCOUNTS.EDIT — rename and the active/inactive toggle. */
  canEdit: boolean;
  /** PAYMENT_ACCOUNTS.DELETE. */
  canDelete: boolean;
  onEdit: (account: PaymentAccount) => void;
  onToggleStatus: (account: PaymentAccount) => void;
  onDelete: (account: PaymentAccount) => void;
  t: TranslationShape;
}

export function getPaymentAccountColumns({
  types,
  canEdit,
  canDelete,
  onEdit,
  onToggleStatus,
  onDelete,
  t,
}: GetPaymentAccountColumnsOptions): ColumnDef<PaymentAccount>[] {
  const typeLabel = (value: string) => types.find((type) => type.value === value)?.label ?? value;
  const typeLogo = (value: string) => types.find((type) => type.value === value)?.logoUrl ?? null;

  return [
    {
      accessorKey: "accountName",
      header: t.paymentAccountLedger.columns.account,
      // One cell says which account this is — method (the logo, its name as
      // tooltip and alt text), holder, number and subname — so the money and
      // the row buttons still fit on screen beside it.
      cell: ({ row }) => {
        const logoUrl = typeLogo(row.original.type);
        const label = typeLabel(row.original.type);
        return (
          <div className="flex items-center gap-2.5">
            <div
              className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-secondary/40"
              title={label}
            >
              {logoUrl ? (
                <Image src={logoUrl} alt={label} width={32} height={32} className="size-full object-cover" unoptimized />
              ) : (
                <ImageIcon className="size-3.5 text-muted-foreground" />
              )}
            </div>
            <div className="flex flex-col">
              <span className="font-medium">{row.original.accountName}</span>
              <span className="text-xs text-muted-foreground">
                <span className="font-mono">{row.original.accountNumber}</span>
                {row.original.subname && ` · ${row.original.subname}`}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: "balance",
      header: t.paymentAccountLedger.columns.balance,
      cell: ({ row }) => (
        <span className={row.original.balance < 0 ? "font-semibold text-destructive tabular-nums" : "font-semibold tabular-nums"}>
          {formatKyat(row.original.balance)}
        </span>
      ),
    },
    {
      accessorKey: "totalIn",
      header: t.paymentAccountLedger.columns.totalIn,
      cell: ({ row }) => <span className="text-success tabular-nums">{formatKyat(row.original.totalIn)}</span>,
    },
    {
      accessorKey: "totalOut",
      header: t.paymentAccountLedger.columns.totalOut,
      cell: ({ row }) => <span className="text-destructive tabular-nums">{formatKyat(row.original.totalOut)}</span>,
    },
    {
      accessorKey: "isActive",
      header: t.paymentAccountLedger.columns.status,
      cell: ({ row }) => (
        <StatusBadge
          label={row.original.isActive ? t.common.active : t.common.inactive}
          tone={row.original.isActive ? "success" : "neutral"}
        />
      ),
    },
    {
      accessorKey: "updatedAt",
      header: t.paymentAccounts.columns.lastUpdated,
      cell: ({ row }) => (
        <div className="flex flex-col text-sm text-muted-foreground">
          <span>{format(new Date(row.original.updatedAt), "d MMM yyyy")}</span>
          {row.original.updatedBy && (
            <span className="text-xs">
              {t.paymentAccounts.columns.updatedBySuffix(userLabel(row.original.updatedBy))}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => {
        const account = row.original;
        return (
          <RowActions>
            <RowActionButton
              icon={History}
              label={t.paymentAccountLedger.list.viewHistory}
              href={`/finance/payment-accounts/${account.id}`}
            />
            {canEdit && (
              <>
                <RowActionButton icon={Pencil} label={t.common.edit} onClick={() => onEdit(account)} />
                <RowActionButton
                  icon={Power}
                  label={
                    account.isActive
                      ? t.paymentAccounts.toggleStatus.deactivate
                      : t.paymentAccounts.toggleStatus.activate
                  }
                  destructive={account.isActive}
                  onClick={() => onToggleStatus(account)}
                />
              </>
            )}
            {canDelete && (
              <RowActionButton
                icon={Trash2}
                label={t.common.delete}
                destructive
                onClick={() => onDelete(account)}
              />
            )}
          </RowActions>
        );
      },
    },
  ];
}

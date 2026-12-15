"use client";

import { requestId } from "@/lib/request-id";
import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Plus, Ticket } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/tables/DataTable";
import { ServerPagination } from "@/components/tables/ServerPagination";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LuckyStatusBadge,
  useCampaignRefresh,
  useCopy,
  PAGE_SIZE,
} from "@/components/lottery/luckyDrawUi";
import { EmptyState } from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/shared/ErrorState";
import { toast } from "sonner";
import { RequirePermission } from "@/components/shared/RequirePermission";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { DrawPictureField } from "@/components/lottery/DrawPictureField";
import { useLanguage } from "@/lib/context/language-context";
import { useRole } from "@/lib/context/role-context";
import { useAsyncData } from "@/lib/hooks/use-async-data";
import { useObjectUrl } from "@/lib/hooks/use-object-url";
import { formatMmt, fromMmtInputValue } from "@/lib/myanmar-time";
import { formatKyat } from "@/lib/currency";
import {
  luckyDrawService as api,
  type Campaign,
  type CampaignListItem,
} from "@/services/api/luckyDrawService";
import { uploadService } from "@/services/api/uploadService";
function CreateDialog({
  close,
  created,
}: {
  close: () => void;
  created: (c: Campaign) => void;
}) {
  const tr = useCopy();
  const [file, setFile] = useState<File | null>(null);
  const preview = useObjectUrl(file);
  const [draftId] = useState(requestId);
  const uploaded = useRef<{ file: File; url: string } | null>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting.current) return;
    const data = new FormData(e.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const startsAt = fromMmtInputValue(text("startsAt")),
      endsAt = fromMmtInputValue(text("endsAt"));
    const first = Number(text("first")),
      last = Number(text("last"));
    if (
      !file ||
      !startsAt ||
      !endsAt ||
      endsAt <= startsAt ||
      new Date(endsAt) <= new Date() ||
      last < first ||
      last - first >= 10000
    ) {
      toast.error(
        tr(
          "Check the prize image, dates and number range.",
          "ဆုပုံ၊ ရက်စွဲနှင့် မဲနံပါတ်အပိုင်းအခြား စစ်ပါ။",
        ),
      );
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      const image = uploaded.current?.file === file
        ? uploaded.current
        : await uploadService.uploadImage(file, "lottery");
      uploaded.current = { file, url: image.url };
      created(
        await api.create({
          id: draftId,
          name: text("name"),
          description: text("description"),
          pictureUrl: image.url,
          price: Number(text("price")),
          first,
          last,
          startsAt,
          endsAt,
        }),
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : tr("Create failed", "ဖန်တီး၍ မရပါ"),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {tr("Create Lucky Draw", "ကံစမ်းမဲပွဲ ဖန်တီးရန်")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={busy} className="grid gap-4">
            <Label className="grid gap-2">
              {tr("Prize name", "ဆုအမည်")}
              <Input required name="name" maxLength={120} />
            </Label>
            <Label className="grid gap-2">
              {tr("Description", "အကြောင်းအရာ")}
              <Input required name="description" maxLength={2000} />
            </Label>
            <DrawPictureField
              preview={preview}
              disabled={busy}
              onPick={setFile}
              onRemove={() => setFile(null)}
            />
            <Label className="grid gap-2">
              {tr("Opens (Myanmar time)", "စတင်ချိန် (မြန်မာအချိန်)")}
              <Input type="datetime-local" name="startsAt" required />
            </Label>
            <Label className="grid gap-2">
              {tr("Closes (Myanmar time)", "ပိတ်ချိန် (မြန်မာအချိန်)")}
              <Input type="datetime-local" name="endsAt" required />
            </Label>
            <Label className="grid gap-2">
              {tr("Ticket price (Ks)", "မဲလက်မှတ်ဈေး (ကျပ်)")}
              <Input
                type="number"
                step="1"
                min="1"
                max="10000000"
                name="price"
                required
              />
            </Label>
            <div className="grid grid-cols-2 gap-3">
              {(["first", "last"] as const).map((k) => (
                <Label key={k} className="grid gap-2">
                  {k === "first"
                    ? tr("First number", "ပထမနံပါတ်")
                    : tr("Last number", "နောက်ဆုံးနံပါတ်")}
                  <Input
                    type="number"
                    name={k}
                    required
                    min="0"
                    max="999999"
                    defaultValue={k === "first" ? 1 : 500}
                  />
                </Label>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={busy}
            >
              {tr("Cancel", "ပယ်ဖျက်မည်")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy
                ? tr("Saving…", "သိမ်းနေသည်…")
                : tr("Create campaign", "မဲပွဲ ဖန်တီးရန်")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function Content() {
  const { t } = useLanguage();
  const salesLabels = t.lottery.draws.columns;
  const { can } = useRole();
  const tr = useCopy();
  const [page, setPage] = useState(1);
  const router = useRouter();
  const [create, setCreate] = useState(false);
  const q = useAsyncData(() => api.list(page), [page]);
  const { refetch } = q;
  useCampaignRefresh(refetch);
  const rows = q.data?.items ?? [];
  const columns: ColumnDef<CampaignListItem>[] = [
    {
      id: "prize",
      header: tr("Prize", "ဆု"),
      cell: ({ row }) => (
        <span className="font-medium">{row.original.name}</span>
      ),
    },
    {
      id: "status",
      header: tr("Status", "အခြေအနေ"),
      cell: ({ row }) => <LuckyStatusBadge value={row.original.status} />,
    },
    {
      id: "sold",
      header: salesLabels.ticketsSold,
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.sold.toLocaleString("en-US")} /{" "}
          {(row.original.last - row.original.first + 1).toLocaleString("en-US")}
        </span>
      ),
    },
    {
      id: "revenueKs",
      header: salesLabels.revenue,
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-medium tabular-nums">
          {formatKyat(row.original.revenueKs)}
        </span>
      ),
    },
    {
      id: "buyers",
      header: salesLabels.buyers,
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.buyers.toLocaleString("en-US")}
        </span>
      ),
    },
    {
      id: "closes",
      header: tr("Closes (MMT)", "ပိတ်ချိန် (မြန်မာအချိန်)"),
      cell: ({ row }) => (
        <span className="text-sm tabular-nums text-muted-foreground">
          {formatMmt(row.original.endsAt)}
        </span>
      ),
    },
    {
      id: "open",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            render={<Link href={`/lottery/lucky-draws/${row.original.id}`} />}
            nativeButton={false}
          >
            {tr("Open", "ဖွင့်ရန်")}
            <ArrowRight className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];
  const createButton = can("LOTTERY.DRAWS_MANAGE") && (
    <Button onClick={() => setCreate(true)}>
      <Plus className="size-4" />
      {tr("Create campaign", "မဲပွဲ ဖန်တီးရန်")}
    </Button>
  );
  return (
    <div>
      <PageHeader
        title={tr("Lucky Draw", "ကံစမ်းမဲ")}
        description={tr(
          "Manage prize campaigns, ticket ownership, and winners.",
          "ကံစမ်းမဲပွဲ၊ လက်မှတ်ပိုင်ရှင်နှင့် ဆုရှင်များ စီမံပါ။",
        )}
        actions={createButton}
      />
      {q.error ? (
        <ErrorState
          description={tr(
            "Couldn’t load campaigns.",
            "ကံစမ်းမဲပွဲများ ဖွင့်၍မရပါ။",
          )}
          onRetry={refetch}
        />
      ) : !q.isInitialLoading && !rows.length && page === 1 ? (
        <EmptyState
          icon={Ticket}
          title={tr("No campaigns yet", "ကံစမ်းမဲပွဲ မရှိသေးပါ")}
          description={tr(
            "New Lucky Draw campaigns will appear here.",
            "ကံစမ်းမဲပွဲအသစ်များ ဤနေရာတွင် ပေါ်မည်။",
          )}
          action={createButton}
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            data={rows}
            pageSize={PAGE_SIZE}
            manualPagination
            isLoading={q.isInitialLoading}
          />
          {q.data && (
            <ServerPagination
              page={page}
              pageSize={PAGE_SIZE}
              total={q.data.total}
              onPageChange={setPage}
            />
          )}
        </>
      )}
      {create && (
        <CreateDialog
          close={() => setCreate(false)}
          created={(row) => {
            setCreate(false);
            router.push(`/lottery/lucky-draws/${row.id}`);
          }}
        />
      )}
    </div>
  );
}
export default function LuckyDrawPage() {
  const { t } = useLanguage();
  return (
    <RequirePermission
      permission="LOTTERY.VIEW"
      title={t.nav.luckyDraw}
      description=""
    >
      <Content />
    </RequirePermission>
  );
}

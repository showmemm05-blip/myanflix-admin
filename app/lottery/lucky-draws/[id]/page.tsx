"use client";
import { use, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Banknote, CalendarX, Ticket, Users } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { DataTable } from "@/components/tables/DataTable";
import { ServerPagination } from "@/components/tables/ServerPagination";
import { EmptyState } from "@/components/shared/EmptyState";
import { ErrorState } from "@/components/shared/ErrorState";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardCard } from "@/components/cards/DashboardCard";
import { useDebouncedCallback } from "@/lib/hooks/use-debounced-callback";
import { RequirePermission } from "@/components/shared/RequirePermission";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { DreamPicture } from "@/components/lottery/DreamPicture";
import { isDrawNotFound } from "@/components/lottery/drawFormat";
import {
  LuckyStatusBadge,
  numberLabel,
  useCampaignRefresh,
  useCopy,
  PAGE_SIZE,
} from "@/components/lottery/luckyDrawUi";
import { useLanguage } from "@/lib/context/language-context";
import { useRole } from "@/lib/context/role-context";
import { useAsyncData } from "@/lib/hooks/use-async-data";
import { formatMmt } from "@/lib/myanmar-time";
import { formatKyat } from "@/lib/currency";
import {
  luckyDrawService as api,
  type Campaign,
  type Ownership,
} from "@/services/api/luckyDrawService";

function OwnershipTable({ c }: { c: Campaign }) {
  const tr = useCopy();
  const [page, setPage] = useState(1);
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const applySearch = useDebouncedCallback((value: string) => {
    setSearch(value.trim());
    setPage(1);
  }, 300);
  const q = useAsyncData(
    () => api.tickets(c.id, page, search),
    [c.id, c.sold, page, search],
  );
  const columns: ColumnDef<Ownership>[] = [
    {
      id: "number",
      header: tr("Number", "နံပါတ်"),
      cell: ({ row }) => (
        <span className="font-mono text-sm font-semibold tabular-nums">
          #{numberLabel(row.original.number, c.last)}
        </span>
      ),
    },
    {
      id: "account",
      header: tr("Account", "အကောင့်"),
      cell: ({ row }) => {
        const { displayName, username } = row.original.purchase.user;
        return (
          <div className="flex flex-col">
            <span className="font-medium">{displayName || username}</span>
            {displayName && (
              <span className="text-xs text-muted-foreground">{username}</span>
            )}
          </div>
        );
      },
    },
    {
      id: "purchased",
      header: tr("Purchased (MMT)", "ဝယ်ယူချိန် (မြန်မာအချိန်)"),
      cell: ({ row }) => (
        <span className="text-sm tabular-nums text-muted-foreground">
          {formatMmt(row.original.purchase.createdAt)}
        </span>
      ),
    },
  ];
  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold">
        {tr("Ticket ownership", "မဲလက်မှတ်ပိုင်ရှင်များ")}
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        {tr(
          "Purchased numbers and their owners for this campaign.",
          "ဤမဲပွဲ၏ ဝယ်ပြီးနံပါတ်များနှင့် ပိုင်ရှင်များ။",
        )}
      </p>
      {q.error ? (
        <ErrorState onRetry={q.refetch} />
      ) : !q.isInitialLoading &&
        !c.sold &&
        !search &&
        !term &&
        !q.data?.items.length ? (
        <EmptyState
          icon={Ticket}
          title={tr("No tickets sold yet", "လက်မှတ် မရောင်းရသေးပါ")}
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            data={q.data?.items ?? []}
            pageSize={PAGE_SIZE}
            manualPagination
            isLoading={q.isInitialLoading}
            searchValue={term}
            onSearchChange={(value) => {
              const next = value.slice(0, 100);
              setTerm(next);
              applySearch(next);
            }}
            searchPlaceholder={tr(
              "Ticket number or account",
              "မဲနံပါတ် သို့မဟုတ် အကောင့်",
            )}
            emptyState={
              <p className="text-sm text-muted-foreground">
                {tr("No matching tickets.", "ကိုက်ညီသည့် လက်မှတ် မတွေ့ပါ။")}
              </p>
            }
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
    </section>
  );
}

function CampaignDetail({ id }: { id: string }) {
  const { t } = useLanguage();
  const dd = t.lottery.draws.detail;
  const tr = useCopy();
  const { can } = useRole();
  const [drawing, setDrawing] = useState(false);
  const q = useAsyncData(() => api.detail(id), [id]);
  const { refetch } = q;
  useCampaignRefresh(refetch);
  async function generate(c: Campaign) {
    setDrawing(true);
    try {
      await api.winner(c.id);
      toast.success(tr("Winner recorded", "ဆုရှင် မှတ်တမ်းတင်ပြီး"));
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : tr("Try again", "ပြန်ကြိုးစားပါ"),
      );
    } finally {
      setDrawing(false);
      refetch();
    }
  }
  const c = q.data?.campaign;
  const back = (
    <Button
      variant="outline"
      nativeButton={false}
      render={<Link href="/lottery/lucky-draws" />}
    >
      <ArrowLeft className="size-4" />
      {tr("Back to Lucky Draws", "ကံစမ်းမဲပွဲစာရင်းသို့")}
    </Button>
  );
  if (q.error || !c)
    return (
      <div>
        <PageHeader title={t.nav.luckyDraw} actions={back} />
        {q.isInitialLoading ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-24 rounded-lg" />
              ))}
            </div>
            <Skeleton className="h-48 rounded-lg" />
          </div>
        ) : isDrawNotFound(q.error) ? (
          <EmptyState icon={CalendarX} title={dd.notFoundTitle} action={back} />
        ) : (
          <ErrorState description={dd.loadError} onRetry={refetch} />
        )}
      </div>
    );
  const fields = [
    [dd.ticketPrice, formatKyat(c.price)],
    [
      tr("Ticket numbers", "မဲနံပါတ်များ"),
      `#${numberLabel(c.first, c.last)} – #${numberLabel(c.last, c.last)}`,
    ],
    [
      tr("Tickets remaining", "လက်ကျန် လက်မှတ်"),
      (c.last - c.first + 1 - c.sold).toLocaleString("en-US"),
    ],
    [tr("Sales open (MMT)", "စတင်ချိန် (မြန်မာအချိန်)"), formatMmt(c.startsAt)],
    [tr("Sales close (MMT)", "ပိတ်ချိန် (မြန်မာအချိန်)"), formatMmt(c.endsAt)],
  ];
  return (
    <div>
      <PageHeader title={c.name} description={t.nav.luckyDraw} actions={back} />
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <DashboardCard
            title={dd.ticketsSoldCard}
            value={c.sold.toLocaleString("en-US")}
            icon={Ticket}
          />
          <DashboardCard
            title={dd.revenueCard}
            value={formatKyat(c.revenueKs)}
            icon={Banknote}
            iconClassName="bg-income/15 text-income"
          />
          <DashboardCard
            title={dd.buyersCard}
            value={c.buyers.toLocaleString("en-US")}
            icon={Users}
          />
        </div>
        <Card className="glass-card">
          <CardContent className="flex flex-col gap-4 md:flex-row md:items-start">
            <DreamPicture
              src={c.pictureUrl}
              alt={c.name}
              placeholder="icon"
              className="size-40 shrink-0"
            />
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{dd.drawCardTitle}</h2>
                <LuckyStatusBadge value={c.status} />
              </div>
              <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                {c.description}
              </p>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                {fields.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {label}
                    </dt>
                    <dd className="mt-0.5 text-sm tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="space-y-3">
            <h2 className="text-lg font-semibold">
              {tr("Winner selection", "ဆုရှင်ရွေးချယ်ခြင်း")}
            </h2>
            <p>
              {c.sold} {tr("eligible tickets", "စောင် ပါဝင်သည်")}
            </p>
            {c.winningNumber !== null ? (
              <>
                <p className="text-xl font-semibold">
                  #{numberLabel(c.winningNumber, c.last)}
                </p>
                <p>{c.winner?.displayName ?? c.winner?.username}</p>
                <p>{formatMmt(c.drawnAt)} MMT</p>
              </>
            ) : (
              can("LOTTERY.RESULTS_PUBLISH") && (
                <Button
                  disabled={
                    drawing ||
                    c.status !== "ended" ||
                    !c.sold ||
                    !!(
                      c.beaconAt &&
                      Date.parse(c.beaconAt) >
                        Date.parse(q.data?.serverTime ?? "")
                    )
                  }
                  onClick={() => void generate(c)}
                >
                  {tr("Generate Lucky Number", "ဆုရနံပါတ် ရွေးချယ်ရန်")}
                </Button>
              )
            )}
            {c.beaconAt && (
              <p className="text-sm text-muted-foreground">
                drand #{c.beaconRound} · {formatMmt(c.beaconAt)} MMT
              </p>
            )}
          </CardContent>
        </Card>
        <OwnershipTable c={c} />
      </div>
    </div>
  );
}
export default function LuckyDrawDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { t } = useLanguage();
  return (
    <RequirePermission
      permission="LOTTERY.VIEW"
      title={t.nav.luckyDraw}
      description=""
    >
      <CampaignDetail key={id} id={id} />
    </RequirePermission>
  );
}

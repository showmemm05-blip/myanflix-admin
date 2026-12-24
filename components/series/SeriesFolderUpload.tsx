"use client";

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, FolderUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useLanguage } from "@/lib/context/language-context";
import { useRole } from "@/lib/context/role-context";
import {
  useSeriesFolderUploads,
  type SeriesUploadEpisode,
  type SeriesUploadSession,
} from "@/lib/context/series-folder-upload-context";
import { cn } from "@/lib/utils";
import { foldersFromFileList, readDroppedFolders, type DroppedFolder } from "@/lib/upload/read-dropped-folders";

/** How many waiting episodes of the open season are listed before they are counted instead. */
const WAITING_SHOWN = 2;

/** Uploading needs all three; the server checks each again. */
export function useCanUploadSeriesFolder() {
  const { can } = useRole();
  return can("SERIES.CREATE") && can("MOVIES.CREATE") && can("MEDIA.UPLOAD");
}

function useStartFolders() {
  const { t } = useLanguage();
  const { start } = useSeriesFolderUploads();
  return (folders: DroppedFolder[]) => {
    if (folders.length === 0) toast.error(t.series.folder.noEpisodesToast);
    for (const folder of folders) {
      const outcome = start(folder);
      if (outcome === "seasonFolder") toast.error(t.series.folder.seasonFolderToast);
      if (outcome === "noEpisodes") toast.error(t.series.folder.noEpisodesToast);
      if (outcome === "running") toast.info(t.series.folder.runningToast);
    }
  };
}

function FolderInput({ inputRef }: { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const startFolders = useStartFolders();
  return (
    <input
      ref={inputRef}
      type="file"
      // @ts-expect-error -- webkitdirectory is a real, supported, non-standard attribute for folder selection.
      webkitdirectory=""
      multiple
      className="hidden"
      onChange={(e) => {
        if (e.target.files?.length) startFolders(foldersFromFileList(e.target.files));
        e.target.value = "";
      }}
    />
  );
}

export function SeriesFolderButton() {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <FolderInput inputRef={inputRef} />
      <Button onClick={() => inputRef.current?.click()}>
        <FolderUp className="size-4" />
        {t.series.folder.upload}
      </Button>
    </>
  );
}

/** The drop zone and one card per folder being uploaded. */
export function SeriesFolderUploads({ onChanged }: { onChanged: () => void }) {
  const { t } = useLanguage();
  const canUpload = useCanUploadSeriesFolder();
  const startFolders = useStartFolders();
  const { sessions } = useSeriesFolderUploads();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  // The list below shows the same shows: reload it when one appears or changes status.
  const signature = sessions.map((s) => `${s.series?.id}:${s.series?.status}:${s.phase === "done"}`).join();
  const lastSignature = useRef(signature);
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  });
  useEffect(() => {
    if (lastSignature.current === signature) return;
    lastSignature.current = signature;
    onChangedRef.current();
  }, [signature]);

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    try {
      startFolders(await readDroppedFolders(e.dataTransfer));
    } catch {
      toast.error(t.series.folder.readFailedToast);
    }
  };

  return (
    <div className="mb-6 flex flex-col gap-4">
      {canUpload && (
        <>
          <FolderInput inputRef={inputRef} />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => void handleDrop(e)}
            className={cn(
              "flex flex-col items-center gap-1 rounded-xl border-2 border-dashed border-border px-4 py-6 text-center transition-colors hover:border-primary/60",
              over && "border-primary bg-primary/10",
            )}
          >
            <FolderUp className="size-6 text-muted-foreground" />
            <span className="text-sm font-medium">{t.series.folder.dropTitle}</span>
            <span className="text-xs text-muted-foreground">{t.series.folder.dropHint}</span>
          </button>
        </>
      )}
      {sessions.map((session) => (
        <SessionCard key={session.id} session={session} />
      ))}
    </div>
  );
}

function Picture({ src, alt, className }: { src: string | null | undefined; alt: string; className: string }) {
  return (
    <div className={cn("relative shrink-0 overflow-hidden rounded-md bg-muted", className)}>
      {src && <Image src={src} alt={alt} fill sizes="200px" className="object-cover" />}
    </div>
  );
}

function ShowHeader({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  const series = session.series;
  const chips = series
    ? [
        String(series.releaseYear),
        series.genre,
        series.language,
        series.accessType === "FREE" ? t.movies.accessType.free : t.movies.accessType.subscription,
      ].filter(Boolean)
    : [];
  return (
    <div className="flex flex-col gap-3">
      {series?.coverUrl && <Picture src={series.coverUrl} alt="" className="h-36 w-full" />}
      <div className="flex gap-3">
        <Picture src={series?.posterUrl} alt={series?.title ?? session.name} className="h-28 w-20" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg font-bold">{series?.title ?? session.name}</h3>
          <div className="mt-1 flex flex-wrap gap-1">
            {chips.map((chip) => (
              <Badge key={chip} variant="secondary">
                {chip}
              </Badge>
            ))}
          </div>
          {series?.description && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{series.description}</p>}
        </div>
      </div>
    </div>
  );
}

function Step({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {done ? <Check className="size-4 text-success" /> : <Loader2 className="size-4 animate-spin text-primary" />}
      {children}
    </li>
  );
}

function EpisodeRow({ episode }: { episode: SeriesUploadEpisode }) {
  const { t } = useLanguage();
  const text = t.series.folder;
  const { jobFor, retry } = useSeriesFolderUploads();
  const job = jobFor(episode);

  let status: ReactNode;
  if (episode.state !== "queued") {
    status = <span className={cn(episode.state === "published" && "text-success")}>{text[episode.state]}</span>;
  } else if (job?.status === "failed") {
    status = (
      <span className="flex items-center gap-2 text-destructive">
        {text.failed}
        <Button size="sm" variant="outline" disabled={job.needsReattach} onClick={() => retry(job.movieId)}>
          {text.retry}
        </Button>
      </span>
    );
  } else if (job?.status === "uploading") {
    const percent = job.totalSize ? Math.floor((job.uploadedTotal / job.totalSize) * 100) : 0;
    status = (
      <span className="flex w-40 items-center gap-2">
        <Progress value={percent} className="flex-1" />
        <span className="w-9 text-right tabular-nums">{percent}%</span>
      </span>
    );
  } else if (job?.status === "completed" || job?.status === "ready_to_publish") {
    status = text.publishing;
  } else if (job?.status === "offline") {
    status = text.offline;
  } else if (job?.status === "paused") {
    status = text.paused;
  } else {
    status = text.waiting;
  }

  return (
    <li className="flex items-center gap-3 py-1.5">
      <Picture src={episode.posterUrl} alt="" className="aspect-video w-20" />
      <span className="min-w-0 flex-1 truncate text-sm">
        S{episode.seasonNumber} E{episode.episodeNumber} · {episode.title}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">{status}</span>
    </li>
  );
}

function Seasons({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  const { jobFor } = useSeriesFolderUploads();
  const seasons = [...new Set(session.episodes.map((e) => e.seasonNumber))];
  const current = session.episodes.find((e) => e.state === "queued" && jobFor(e)?.status !== "failed")?.seasonNumber;

  return (
    <div className="flex flex-col gap-2">
      {seasons.map((season) => {
        const episodes = session.episodes.filter((e) => e.seasonNumber === season);
        const done = episodes.filter((e) => e.state !== "queued").length;
        const waiting = episodes.filter((e) => e.state === "queued" && (jobFor(e)?.status ?? "waiting") === "waiting");
        const hidden = new Set(waiting.slice(WAITING_SHOWN));
        const failed = episodes.some((e) => jobFor(e)?.status === "failed");
        return (
          <details key={season} open={season === current || failed} className="rounded-lg border border-border px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium">
              {t.series.folder.seasonCount(season, done, episodes.length)}
            </summary>
            <ul className="mt-2">
              {episodes
                .filter((e) => !hidden.has(e))
                .map((e) => (
                  <EpisodeRow key={e.episodeNumber} episode={e} />
                ))}
            </ul>
            {hidden.size > 0 && <p className="py-1 text-xs text-muted-foreground">{t.series.folder.moreWaiting(hidden.size)}</p>}
          </details>
        );
      })}
    </div>
  );
}

function LeftOut({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  if (session.skipped.length === 0) return null;
  return (
    <div className="text-xs text-muted-foreground">
      <p className="font-medium">{t.series.folder.leftOut}</p>
      <ul className="max-h-24 overflow-y-auto">
        {session.skipped.map((s) => (
          <li key={s.path}>
            {s.path} — {t.series.folder.reasons[s.reason]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Choices({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  const { choose, dismiss } = useSeriesFolderUploads();
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-bold">{t.series.folder.chooseTitle(session.name)}</h3>
      <ul className="flex flex-col gap-2">
        {session.choices.map((choice) => (
          <li key={`${choice.kind}:${choice.id}`} className="flex items-center gap-3">
            <Picture src={choice.imageUrl} alt="" className="h-20 w-14" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {choice.kind === "blank" ? t.series.folder.noneOfThese : choice.title}
                {choice.kind !== "blank" && choice.year ? ` (${choice.year})` : ""}
              </p>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {choice.kind === "blank" ? t.series.folder.noneHint : choice.overview}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => choose(session.id, choice)}>
              {t.series.folder.choose}
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" className="self-end" onClick={() => dismiss(session.id)}>
        {t.common.cancel}
      </Button>
    </div>
  );
}

function Uploading({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  const text = t.series.folder;
  const { jobFor, cancel, dismiss } = useSeriesFolderUploads();
  const interrupted = session.phase === "stopped" || session.episodes.some((e) => jobFor(e)?.needsReattach);

  let total = 0;
  let sent = 0;
  for (const episode of session.episodes) {
    total += episode.size;
    sent += episode.state !== "queued" ? episode.size : Math.min(jobFor(episode)?.uploadedTotal ?? 0, episode.size);
  }
  const done = session.episodes.filter((e) => e.state !== "queued").length;

  return (
    <div className="flex flex-col gap-3">
      <ShowHeader session={session} />
      {interrupted ? (
        <p className="text-sm text-destructive">{text.interrupted}</p>
      ) : (
        <div>
          <p className="mb-1 text-sm font-medium">
            {text.uploadingOf(Math.min(done + 1, session.episodes.length), session.episodes.length)}
          </p>
          <Progress value={total ? Math.floor((sent / total) * 100) : 0} />
        </div>
      )}
      {session.pictures === "fetching" && (
        <ul>
          <Step done={false}>{text.gettingPictures}</Step>
        </ul>
      )}
      {session.pictures === "failed" && <p className="text-xs text-destructive">{text.picturesFailed}</p>}
      <Seasons session={session} />
      <LeftOut session={session} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{interrupted ? "" : text.keepOpen}</p>
        {interrupted ? (
          <Button variant="ghost" onClick={() => dismiss(session.id)}>
            {text.close}
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => cancel(session.id)}>
            {text.cancelUpload}
          </Button>
        )}
      </div>
    </div>
  );
}

function Finished({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  const text = t.series.folder;
  const { can } = useRole();
  const { dismiss, publishAll, refresh, jobFor } = useSeriesFolderUploads();
  const [publishing, setPublishing] = useState(false);

  // Seen again after "Review first", the card must not repeat what it knew then.
  useEffect(() => {
    void refresh(session.id);
  }, [refresh, session.id]);
  const series = session.series!;
  const published = series.status === "PUBLISHED";
  const unfinished = session.episodes.filter((e) => e.state === "queued");
  const waiting = session.episodes.filter((e) => e.state === "uploaded").length;
  const allOut = published && waiting === 0;

  const handlePublishAll = async () => {
    setPublishing(true);
    try {
      const failed = await publishAll(session.id);
      if (failed > 0) toast.error(t.series.manage.publishSomeFailed(failed), { description: t.movies.pleaseTryAgain });
    } catch {
      toast.error(t.series.statusUpdateFailedToast, { description: t.movies.pleaseTryAgain });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Picture src={series.posterUrl} alt={series.title} className="h-20 w-14" />
        <div className="min-w-0 flex-1">
          <p className={cn("text-sm font-medium", allOut && "text-success")}>
            {allOut ? text.doneTitle : published ? text.waitingTitle(waiting) : text.nothingPublishedTitle}
          </p>
          <p className="text-sm text-muted-foreground">
            {series.title} · {text.summary(session.seasonCount, session.episodes.length)}
          </p>
          {!published && !session.linked && <p className="text-xs text-muted-foreground">{text.notMatched}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!allOut && can("SERIES.PUBLISH") && (
            <Button disabled={publishing} onClick={() => void handlePublishAll()}>
              {publishing && <Loader2 className="size-4 animate-spin" />}
              {text.publishAll}
            </Button>
          )}
          <Button variant="outline" render={<Link href={`/series/${series.id}`} />} nativeButton={false}>
            {allOut ? text.openSeries : text.reviewFirst}
          </Button>
          <Button variant="ghost" onClick={() => dismiss(session.id)}>
            {text.close}
          </Button>
        </div>
      </div>
      {session.pictures === "failed" && <p className="text-xs text-destructive">{text.picturesFailed}</p>}
      {unfinished.length > 0 && (
        <div>
          <p className="text-sm text-destructive">
            {text.notUploaded(unfinished.filter((e) => jobFor(e)?.status === "failed").length || unfinished.length)}
          </p>
          <ul>
            {unfinished.map((e) => (
              <EpisodeRow key={`${e.seasonNumber}:${e.episodeNumber}`} episode={e} />
            ))}
          </ul>
        </div>
      )}
      <LeftOut session={session} />
    </div>
  );
}

function SessionCard({ session }: { session: SeriesUploadSession }) {
  const { t } = useLanguage();
  const text = t.series.folder;
  const { tryAgain, dismiss, cancel } = useSeriesFolderUploads();

  let body: ReactNode;
  if (session.phase === "choosing") {
    body = <Choices session={session} />;
  } else if (session.phase === "finding" || session.phase === "preparing") {
    body = (
      <div className="flex flex-col gap-3">
        <ShowHeader session={session} />
        <ul className="flex flex-col gap-1">
          <Step done>{text.folderRead(session.seasonCount, session.episodeCount)}</Step>
          {session.phase === "finding" ? (
            <Step done={false}>{text.finding}</Step>
          ) : (
            <>
              <Step done={!!session.series}>{text.seriesReady}</Step>
              <Step done={false}>{text.adding}</Step>
            </>
          )}
        </ul>
        <Button variant="ghost" className="self-end" onClick={() => cancel(session.id)}>
          {text.cancelUpload}
        </Button>
      </div>
    );
  } else if (session.phase === "error") {
    body = (
      <div className="flex flex-col gap-2">
        <h3 className="font-bold">
          {session.name} — {text.errorTitle}
        </h3>
        <p className="text-sm text-destructive">{session.error}</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => tryAgain(session.id)}>
            {text.tryAgain}
          </Button>
          <Button variant="ghost" onClick={() => dismiss(session.id)}>
            {text.close}
          </Button>
        </div>
      </div>
    );
  } else if (session.phase === "done") {
    body = <Finished session={session} />;
  } else {
    body = <Uploading session={session} />;
  }

  return (
    <Card>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

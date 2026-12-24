"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useBulkUploads, type MovieUploadJob } from "@/lib/context/bulk-upload-context";
import { useRole } from "@/lib/context/role-context";
import { probeBundleDurationSeconds, secondsToMinutes } from "@/lib/upload/probe-duration";
import type { DroppedFolder } from "@/lib/upload/read-dropped-folders";
import {
  isSeasonFolderName,
  pickShow,
  readSeriesFolder,
  sameTitle,
  type SeriesFolderPlan,
} from "@/lib/upload/series-folder";
import { publishSeriesWithEpisodes } from "@/lib/publish-episodes";
import { ApiError } from "@/services/api/apiClient";
import { movieService } from "@/services/api/movieService";
import { seriesService } from "@/services/api/seriesService";
import { tmdbService } from "@/services/api/tmdbService";
import type { Series, SeriesListItem } from "@/types/series";
import type { TmdbSearchResult } from "@/types/tmdb";

/**
 * "Upload series folder": one dropped folder becomes a show, its episodes and
 * their pictures. Nothing is published by itself: staff do that, from the
 * result card or the show's page. The files themselves go up through the
 * ordinary episode queue (bulk-upload-context); this only decides what to
 * create. Mounted at the root, so it carries on while staff move between
 * pages.
 */

const STORAGE_KEY = "myanflix-series-folder-uploads";

export type SeriesUploadPhase = "finding" | "choosing" | "preparing" | "uploading" | "done" | "stopped" | "error";

/**
 * "queued" covers everything still on its way — the queue's job says how far.
 * "uploaded" is on the server, waiting for someone to publish it.
 */
export type SeriesUploadEpisodeState = "queued" | "published" | "uploaded" | "kept" | "cancelled" | "notAdded";

export interface SeriesUploadEpisode {
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  movieId: string | null;
  posterUrl: string | null;
  size: number;
  state: SeriesUploadEpisodeState;
}

export interface SeriesUploadChoice {
  kind: "tmdb" | "existing" | "blank";
  id: string;
  title: string;
  year: number | null;
  imageUrl: string | null;
  overview: string;
}

export interface SeriesUploadSession {
  id: string;
  name: string;
  phase: SeriesUploadPhase;
  error: string | null;
  choices: SeriesUploadChoice[];
  series: Series | null;
  linked: boolean;
  pictures: "none" | "fetching" | "done" | "failed";
  seasonCount: number;
  /** How many finished episodes the folder holds. */
  episodeCount: number;
  episodes: SeriesUploadEpisode[];
  skipped: SeriesFolderPlan["skipped"];
}

export type StartOutcome = "started" | "seasonFolder" | "noEpisodes" | "running";

interface SeriesFolderUploadContextValue {
  sessions: SeriesUploadSession[];
  start: (folder: DroppedFolder) => StartOutcome;
  choose: (sessionId: string, choice: SeriesUploadChoice) => void;
  tryAgain: (sessionId: string) => void;
  cancel: (sessionId: string) => void;
  dismiss: (sessionId: string) => void;
  /** Retries one failed episode. */
  retry: (movieId: string) => void;
  jobFor: (episode: SeriesUploadEpisode) => MovieUploadJob | undefined;
  /** Publishes the show and every ready episode. Answers how many episodes failed. */
  publishAll: (sessionId: string) => Promise<number>;
  /** Re-reads what is published: staff may have done it on the show's page. */
  refresh: (sessionId: string) => Promise<void>;
}

const SeriesFolderUploadContext = createContext<SeriesFolderUploadContextValue | undefined>(undefined);

const queueKeyOf = (seriesId: string) => `myanflix-episode-queue-${seriesId}`;
const positionOf = (e: { seasonNumber?: number | null; episodeNumber?: number | null }) =>
  `${e.seasonNumber}:${e.episodeNumber}`;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "");

/** What can be picked up again after a page reload — the files themselves cannot. */
function loadSessions(): SeriesUploadSession[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as SeriesUploadSession[];
    return saved
      .filter((s) => s.series && (s.phase === "preparing" || s.phase === "uploading" || s.phase === "stopped"))
      .map((s) => ({
        ...s,
        phase: s.phase === "preparing" ? "stopped" : s.phase,
        pictures: s.pictures === "fetching" ? "none" : s.pictures,
      }));
  } catch {
    return [];
  }
}

export function SeriesFolderUploadProvider({ children }: { children: ReactNode }) {
  const uploads = useBulkUploads();
  const { can } = useRole();
  const [sessions, setSessions] = useState<SeriesUploadSession[]>([]);
  const [loaded, setLoaded] = useState(false);

  const uploadsRef = useRef(uploads);
  uploadsRef.current = uploads;
  const canRef = useRef(can);
  canRef.current = can;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const plansRef = useRef(new Map<string, SeriesFolderPlan>());
  const cancelledRef = useRef(new Set<string>());
  /** Movie ids whose status is being read. */
  const busyRef = useRef(new Set<string>());

  useEffect(() => {
    setSessions(loadSessions());
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // Storage full or blocked: the uploads carry on, only a reload forgets them.
    }
  }, [sessions, loaded]);

  // A reloaded session needs its queue back. Only once signed in: restoring
  // asks the server about every saved movie.
  const signedIn = can("MOVIES.CREATE");
  useEffect(() => {
    if (!signedIn) return;
    for (const session of sessions) {
      if (session.series) uploads.ensureQueue(queueKeyOf(session.series.id));
    }
  }, [sessions, signedIn, uploads]);

  const patch = useCallback((id: string, change: (s: SeriesUploadSession) => Partial<SeriesUploadSession>) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...change(s) } : s)));
  }, []);

  const patchEpisode = useCallback(
    (id: string, position: string, change: Partial<SeriesUploadEpisode>) => {
      patch(id, (s) => ({ episodes: s.episodes.map((e) => (positionOf(e) === position ? { ...e, ...change } : e)) }));
    },
    [patch],
  );

  const fetchPictures = useCallback(
    async (id: string, seriesId: string) => {
      const allowed = (["SERIES.EDIT", "MOVIES.EDIT", "MEDIA.UPLOAD"] as const).every((p) => canRef.current(p));
      if (!allowed) return;
      patch(id, () => ({ pictures: "fetching" }));
      try {
        await tmdbService.fillSeriesEpisodes(seriesId);
        const rows = await seriesService.getEpisodes(seriesId);
        const pictureOf = new Map(rows.map((m) => [positionOf(m), m.posterUrl ?? null]));
        patch(id, (s) => ({
          pictures: "done",
          episodes: s.episodes.map((e) => ({ ...e, posterUrl: pictureOf.get(positionOf(e)) ?? e.posterUrl })),
        }));
      } catch {
        patch(id, () => ({ pictures: "failed" }));
      }
    },
    [patch],
  );

  /** Creates the show if needed, then its missing episodes, and queues their files. */
  const prepare = useCallback(
    async (id: string, choice: SeriesUploadChoice) => {
      const plan = plansRef.current.get(id);
      if (!plan) return;
      const stopped = () => cancelledRef.current.has(id);
      patch(id, () => ({ phase: "preparing", choices: [], error: null }));
      try {
        let seriesId = choice.id;
        if (choice.kind === "tmdb") seriesId = (await tmdbService.createSeries(Number(choice.id))).series.id;
        if (choice.kind === "blank") seriesId = (await seriesService.createUploadPlaceholder(plan.name)).id;
        const series = await seriesService.getSeriesById(seriesId);
        let linked = choice.kind === "tmdb";
        if (choice.kind === "existing") {
          // Refused when the server has no TMDB key: then nothing is linked.
          linked = await tmdbService.getSeriesState(seriesId).then(
            (state) => state.tmdbId !== null,
            () => false,
          );
        }
        if (stopped()) return;

        const queueKey = queueKeyOf(seriesId);
        uploadsRef.current.ensureQueue(queueKey);
        const existing = new Map((await seriesService.getEpisodes(seriesId)).map((m) => [positionOf(m), m]));
        const seconds = await Promise.all(plan.episodes.map((e) => probeBundleDurationSeconds(e.folder.files)));
        if (stopped()) return;

        patch(id, () => ({
          series,
          linked,
          // Another drop of the same show replaces what was left of this one.
          episodes: plan.episodes.map((e) => ({
            seasonNumber: e.seasonNumber,
            episodeNumber: e.episodeNumber,
            title: e.title,
            movieId: null,
            posterUrl: existing.get(positionOf(e))?.posterUrl ?? null,
            size: e.folder.files.reduce((sum, f) => sum + f.file.size, 0),
            state: "queued",
          })),
        }));
        setSessions((prev) => prev.filter((s) => s.id === id || s.series?.id !== seriesId));

        for (const [index, episode] of plan.episodes.entries()) {
          if (stopped()) return;
          const position = positionOf(episode);
          const found = existing.get(position);
          if (found && found.status !== "UPLOADING" && found.status !== "FAILED") {
            // Already uploaded. A ready one is left to the watcher, which also
            // drops its finished job from the queue.
            const state =
              found.status === "PUBLISHED" ? "published" : found.status === "READY_TO_PUBLISH" ? "queued" : "kept";
            patchEpisode(id, position, { movieId: found.id, state });
            continue;
          }
          try {
            const duration = secondsToMinutes(seconds[index]);
            const movie =
              found ??
              (await movieService.createUploadPlaceholder(
                episode.title,
                { seriesId, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber },
                duration !== null ? { duration } : {},
              ));
            if (stopped()) {
              await movieService.deleteMovie(movie.id).catch(() => undefined);
              return;
            }
            uploadsRef.current.queueEpisode(queueKey, movie, episode.folder);
            patchEpisode(id, position, { movieId: movie.id });
          } catch {
            patchEpisode(id, position, { state: "notAdded" });
          }
        }
        patch(id, () => ({ phase: "uploading" }));
        if (linked) void fetchPictures(id, seriesId);
      } catch (error) {
        patch(id, () => ({ phase: "error", error: messageOf(error) }));
      }
    },
    [patch, patchEpisode, fetchPictures],
  );

  /** Which show this folder is: one of ours, else TMDB's, else a show with only the name. */
  const findShow = useCallback(
    async (id: string) => {
      const plan = plansRef.current.get(id);
      if (!plan) return;
      patch(id, () => ({ phase: "finding", error: null }));
      const blank: SeriesUploadChoice = {
        kind: "blank",
        id: "",
        title: plan.name,
        year: plan.year,
        imageUrl: null,
        overview: "",
      };
      const ours = (s: SeriesListItem): SeriesUploadChoice => ({
        kind: "existing",
        id: s.id,
        title: s.title,
        year: s.releaseYear,
        imageUrl: s.posterUrl,
        overview: s.description,
      });
      const theirs = (r: TmdbSearchResult): SeriesUploadChoice => ({
        kind: r.usedBy ? "existing" : "tmdb",
        id: r.usedBy ? r.usedBy.id : String(r.tmdbId),
        title: r.title,
        year: r.year,
        imageUrl: r.posterPreviewUrl,
        overview: r.overview,
      });
      try {
        const page = await seriesService.getSeries({ page: 1, limit: 25, search: plan.name });
        const same = page.items.filter((s) => sameTitle(s.title, plan.name));
        if (cancelledRef.current.has(id)) return;
        if (same.length === 1) return await prepare(id, ours(same[0]));
        if (same.length > 1) return patch(id, () => ({ phase: "choosing", choices: same.map(ours) }));

        // Searching needs SERIES.EDIT and a TMDB key; without them the folder's name is all there is.
        if (!canRef.current("SERIES.EDIT") || !(await tmdbService.getStatus()).configured) {
          return await prepare(id, blank);
        }
        let results = (await tmdbService.searchTv(plan.name, plan.year)).results;
        if (results.length === 0 && plan.year !== null) results = (await tmdbService.searchTv(plan.name)).results;
        if (cancelledRef.current.has(id)) return;
        const pick = pickShow(results, plan.name, plan.year);
        if (pick.kind === "one") return await prepare(id, theirs(pick.show));
        if (pick.kind === "none") return await prepare(id, blank);
        patch(id, () => ({ phase: "choosing", choices: [...pick.shows.map(theirs), blank] }));
      } catch (error) {
        patch(id, () => ({ phase: "error", error: messageOf(error) }));
      }
    },
    [patch, prepare],
  );

  const start = useCallback(
    (folder: DroppedFolder): StartOutcome => {
      if (isSeasonFolderName(folder.folderName)) return "seasonFolder";
      const plan = readSeriesFolder(folder);
      if (plan.episodes.length === 0) return "noEpisodes";

      const sameShow = sessionsRef.current.filter((s) => sameTitle(s.name, plan.name));
      const jobs = uploadsRef.current.jobs;
      const running = sameShow.some(
        (s) =>
          plansRef.current.has(s.id) &&
          (s.phase === "finding" ||
            s.phase === "preparing" ||
            s.episodes.some((e) => jobs.some((j) => j.movieId === e.movieId && j.status === "uploading"))),
      );
      if (running) return "running";

      const id = crypto.randomUUID();
      plansRef.current.set(id, plan);
      setSessions((prev) => [
        {
          id,
          name: plan.name,
          phase: "finding",
          error: null,
          choices: [],
          series: null,
          linked: false,
          pictures: "none",
          seasonCount: new Set(plan.episodes.map((e) => e.seasonNumber)).size,
          episodeCount: plan.episodes.length,
          episodes: [],
          skipped: plan.skipped,
        },
        ...prev.filter((s) => !sameShow.some((old) => old.id === s.id)),
      ]);
      void findShow(id);
      return "started";
    },
    [findShow],
  );

  const choose = useCallback(
    (sessionId: string, choice: SeriesUploadChoice) => void prepare(sessionId, choice),
    [prepare],
  );
  const tryAgain = useCallback((sessionId: string) => void findShow(sessionId), [findShow]);

  const dismiss = useCallback((sessionId: string) => {
    plansRef.current.delete(sessionId);
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
  }, []);

  /** Stops what has not arrived. Episodes already uploaded, and the show, stay. */
  const cancel = useCallback(
    (sessionId: string) => {
      cancelledRef.current.add(sessionId);
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      for (const episode of session?.episodes ?? []) {
        if (episode.state !== "queued") continue;
        const job = uploadsRef.current.jobs.find((j) => j.movieId === episode.movieId);
        if (job && job.status !== "ready_to_publish") uploadsRef.current.remove(job.key);
      }
      dismiss(sessionId);
    },
    [dismiss],
  );

  const retry = useCallback((movieId: string) => {
    const job = uploadsRef.current.jobs.find((j) => j.movieId === movieId);
    if (job && !job.needsReattach) uploadsRef.current.retry(job.key);
  }, []);

  const publishAll = useCallback(
    async (sessionId: string) => {
      const series = sessionsRef.current.find((s) => s.id === sessionId)?.series;
      if (!series) return 0;
      const result = await publishSeriesWithEpisodes(series);
      const published = new Set(result.published);
      for (const movieId of published) uploadsRef.current.markPublished(movieId);
      patch(sessionId, (s) => ({
        series: result.series,
        episodes: s.episodes.map((e) =>
          e.movieId && published.has(e.movieId) ? { ...e, state: "published" } : e,
        ),
      }));
      return result.failed;
    },
    [patch],
  );

  const refresh = useCallback(
    async (sessionId: string) => {
      const series = sessionsRef.current.find((s) => s.id === sessionId)?.series;
      if (!series) return;
      try {
        const [latest, episodes] = await Promise.all([
          seriesService.getSeriesById(series.id),
          seriesService.getEpisodes(series.id),
        ]);
        const status = new Map(episodes.map((e) => [e.id, e.status]));
        patch(sessionId, (s) => ({
          series: latest,
          episodes: s.episodes.map((e) => {
            if (e.state !== "uploaded" && e.state !== "published") return e;
            const now = e.movieId ? status.get(e.movieId) : undefined;
            // Not listed any more: it was deleted.
            const state = !now ? "cancelled" : now === "PUBLISHED" ? "published" : "uploaded";
            return { ...e, state };
          }),
        }));
      } catch (error) {
        // The show itself was deleted: the card has nothing left to say.
        if (error instanceof ApiError && error.status === 404) {
          setSessions((list) => list.filter((s) => s.id !== sessionId));
        }
      }
    },
    [patch],
  );

  const jobFor = useCallback(
    (episode: SeriesUploadEpisode) =>
      episode.movieId ? uploads.jobs.find((j) => j.movieId === episode.movieId) : undefined,
    [uploads.jobs],
  );

  // ---- As each episode arrives ----
  const settle = useCallback(
    async (sessionId: string, position: string, movieId: string) => {
      let state: SeriesUploadEpisodeState;
      try {
        const { status } = await movieService.getMovieById(movieId);
        state = status === "PUBLISHED" ? "published" : status === "READY_TO_PUBLISH" ? "uploaded" : "cancelled";
      } catch (error) {
        state = error instanceof ApiError && error.status === 404 ? "cancelled" : "uploaded";
      }
      patchEpisode(sessionId, position, { state });
      // Its upload is finished, so it leaves the queue. ("markPublished" is the
      // queue's name for dropping a job.) Left there, a long show's finished
      // jobs would fill the queue and the season's "+" would refuse more.
      if (state !== "cancelled") uploadsRef.current.markPublished(movieId);
      busyRef.current.delete(movieId);
    },
    [patchEpisode],
  );

  useEffect(() => {
    if (!loaded || !signedIn) return;
    for (const session of sessions) {
      if (!session.series || !uploads.readyQueues.has(queueKeyOf(session.series.id))) continue;
      for (const episode of session.episodes) {
        const movieId = episode.movieId;
        if (episode.state !== "queued" || !movieId || busyRef.current.has(movieId)) continue;
        const job = uploads.jobs.find((j) => j.movieId === movieId);
        // No job: either already uploaded before this drop, or removed from the queue.
        if (job && job.status !== "ready_to_publish") continue;
        busyRef.current.add(movieId);
        void settle(session.id, positionOf(episode), movieId);
      }
    }
  }, [sessions, uploads.jobs, uploads.readyQueues, loaded, signedIn, settle]);

  // ---- The card is finished once nothing is left on its way ----
  useEffect(() => {
    for (const session of sessions) {
      if (session.phase !== "uploading" || session.pictures === "fetching") continue;
      const settled = session.episodes.every(
        (e) => e.state !== "queued" || uploads.jobs.some((j) => j.movieId === e.movieId && j.status === "failed"),
      );
      if (settled) patch(session.id, () => ({ phase: "done" }));
    }
  }, [sessions, uploads.jobs, patch]);

  const value = useMemo<SeriesFolderUploadContextValue>(
    () => ({ sessions, start, choose, tryAgain, cancel, dismiss, retry, jobFor, publishAll, refresh }),
    [sessions, start, choose, tryAgain, cancel, dismiss, retry, jobFor, publishAll, refresh],
  );

  return <SeriesFolderUploadContext.Provider value={value}>{children}</SeriesFolderUploadContext.Provider>;
}

export function useSeriesFolderUploads() {
  const ctx = useContext(SeriesFolderUploadContext);
  if (!ctx) throw new Error("useSeriesFolderUploads must be used within a SeriesFolderUploadProvider");
  return ctx;
}

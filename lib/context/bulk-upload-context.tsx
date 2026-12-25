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
import { movieService } from "@/services/api/movieService";
import { uploadService } from "@/services/api/uploadService";
import { ApiError } from "@/services/api/apiClient";
import { useNetworkStatus } from "@/lib/hooks/use-network-status";
import {
  MULTIPART_THRESHOLD_BYTES,
  PROGRESS_FLUSH_INTERVAL_MS,
  isTransient,
  uploadLargeAssetDirect as uploadLargeAssetDirectShared,
  uploadSmallAssetsDirect as uploadSmallAssetsDirectShared,
  withTransientRetry,
  type AssetPatch,
  type AssetPatches,
  type AssetStatus,
  type BundleUploadAsset,
} from "@/lib/upload/bundle-upload";
import { probeBundleDurationSeconds, secondsToMinutes } from "@/lib/upload/probe-duration";
import {
  extractTitleFromFolderName,
  mapLocalPathToRelativePath,
  type DroppedFolder,
} from "@/lib/upload/read-dropped-folders";
import type { Movie } from "@/types/movie";

const FILE_UPLOAD_CONCURRENCY = 4;
const CHUNK_UPLOAD_CONCURRENCY = 6;
const DEFAULT_QUEUE_KEY = "myanflix-bulk-upload-queue-v1";
// The retry policy, progress-flush interval, multipart threshold and the
// presigned direct-to-MinIO per-file uploaders live in
// lib/upload/bundle-upload.ts now — shared with the Edit Movie dialog's
// "replace video" flow, which pushes the same kind of bundle for an EXISTING
// title. The values and bodies are the ones that used to be inline here.

// Feature flag — no hard cutover to direct-to-MinIO uploads. Default off
// until validated in production; rollback is flipping this back to false
// and redeploying the admin app only (the backend's chunked-relay endpoints
// stay live either way, see uploads.controller.ts/uploads.service.ts,
// completely unedited by this migration). See the upload migration plan
// for the full rationale.
const USE_DIRECT_MINIO_UPLOAD = process.env.NEXT_PUBLIC_USE_DIRECT_MINIO_UPLOAD === "true";
// Only "movie" exists as a resourceType for NEW titles (episodes are Movie
// rows too — see schema.prisma's Movie doc comment) — a future content type
// would need its own resourceType/resourceId threaded through from wherever
// it's uploaded, not a change here. ("movie-replace" is the Video section's
// own staging type, never used by this queue.)
const RESOURCE_TYPE = "movie";

export const MAX_BULK_MOVIES = 10;
// The queue is saved to localStorage at most this often while bytes are
// moving. A job being added/removed or changing status is saved at once, and
// so is everything when the tab is hidden or closed (see the persist effect).
const PERSIST_THROTTLE_MS = 2000;

export type MovieUploadStatus =
  | "waiting"
  | "uploading"
  | "paused"
  | "offline"
  | "failed"
  | "completed"
  | "ready_to_publish";
// Re-exported under their historical names so every consumer (the queue
// list, the series page) keeps importing them from here; the shape itself
// is owned by lib/upload/bundle-upload.ts.
export type { AssetStatus };
export type BulkAsset = BundleUploadAsset;

export interface MovieUploadJob {
  key: string; // === movieId — assigned immediately, so the whole queue is identifiable even before any bytes move
  /** Which queue this job belongs to (e.g. the movie bulk-upload queue, or one series' episode queue) — jobs from every queue live in one flat array at the provider level. */
  queueKey: string;
  movieId: string;
  folderName: string;
  title: string;
  /** Extra context line under the title — "Season 2 · Episode 3" for episode uploads, null for movies. */
  subtitle: string | null;
  assets: BulkAsset[];
  status: MovieUploadStatus;
  queueOrder: number;
  addedAt: number;
  error?: string;
  needsReattach: boolean;
  speedBps: number;
  etaSeconds: number | null;
  /** Sum of every asset's size — fixed for the job's lifetime. */
  totalSize: number;
  /** Sum of every asset's uploadedBytes, kept up to date by each patch rather than re-added over thousands of assets on every progress tick. */
  uploadedTotal: number;
}

/**
 * How one asset is saved. The current, compact form is a tuple
 * `[relativePath, size, done]` (done = 1 or 0): enough to rebuild the job and,
 * crucially, to know which files already reached storage so a refresh never
 * re-sends them. In-flight byte counts are not saved — a resumed upload
 * re-derives them (the chunked path from init()'s uploadedChunks, the
 * direct path by re-sending the not-done files). The object form is what
 * older builds saved, still read so a queue saved before an update restores.
 */
type PersistedAsset =
  | [relativePath: string, size: number, done: 0 | 1]
  | { relativePath: string; size: number; status: AssetStatus; uploadedBytes: number };
interface PersistedJob {
  movieId: string;
  folderName: string;
  title: string;
  assets: PersistedAsset[];
  queueOrder: number;
  addedAt: number;
}

function loadPersisted(queueKey: string): PersistedJob[] {
  try {
    const raw = localStorage.getItem(queueKey);
    return raw ? (JSON.parse(raw) as PersistedJob[]) : [];
  } catch {
    return [];
  }
}

function restoreAsset(a: PersistedAsset): BulkAsset {
  if (Array.isArray(a)) {
    const [relativePath, size, done] = a;
    return done
      ? { relativePath, size, status: "done", uploadedBytes: size, file: null }
      : { relativePath, size, status: "pending", uploadedBytes: 0, file: null };
  }
  return { relativePath: a.relativePath, size: a.size, status: a.status, uploadedBytes: a.uploadedBytes, file: null };
}

function persist(queueKey: string, jobs: MovieUploadJob[]) {
  const data: PersistedJob[] = jobs.map((j) => ({
    movieId: j.movieId,
    folderName: j.folderName,
    title: j.title,
    queueOrder: j.queueOrder,
    addedAt: j.addedAt,
    assets: j.assets.map((a): PersistedAsset => [a.relativePath, a.size, a.status === "done" ? 1 : 0]),
  }));
  try {
    localStorage.setItem(queueKey, JSON.stringify(data));
  } catch {
    // storage full/unavailable — the queue still works for this session, it just won't survive a refresh
  }
}

/** Job count plus every job's key and status — when this changes the queue is saved at once rather than on the throttle. */
function statusSignature(jobs: MovieUploadJob[]): string {
  return jobs.map((j) => `${j.key}:${j.status}`).join("|");
}

function sameJobs(a: readonly MovieUploadJob[] | undefined, b: readonly MovieUploadJob[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sumSizes(assets: BulkAsset[]): number {
  let total = 0;
  for (const a of assets) total += a.size;
  return total;
}
function sumUploaded(assets: BulkAsset[]): number {
  let total = 0;
  for (const a of assets) total += a.uploadedBytes;
  return total;
}

export function totalBytes(job: MovieUploadJob): number {
  return job.totalSize;
}
export function uploadedBytes(job: MovieUploadJob): number {
  return job.uploadedTotal;
}

interface AddFoldersSeries {
  seriesId: string;
  seasonNumber: number;
  episodeNumbers: number[];
}

interface BulkUploadContextValue {
  jobs: MovieUploadJob[];
  /** Queue keys that have finished their initial restore-from-localStorage pass (or had nothing to restore). Anything not in here is still "restoring". */
  readyQueues: Set<string>;
  isOnline: boolean;
  ensureQueue: (queueKey: string) => void;
  addFolders: (queueKey: string, folders: DroppedFolder[], series?: AddFoldersSeries) => Promise<number>;
  queueEpisode: (queueKey: string, movie: Movie, folder: DroppedFolder) => void;
  pause: (key: string) => void;
  resume: (key: string) => void;
  retry: (key: string) => void;
  cancel: (key: string) => void;
  remove: (key: string) => void;
  reattachFolder: (key: string, folder: DroppedFolder) => void;
  moveWaitingToIndex: (queueKey: string, key: string, targetIndex: number) => void;
  markPublished: (movieId: string) => void;
  patchJobTitle: (movieId: string, title: string) => void;
}

const BulkUploadContext = createContext<BulkUploadContextValue | undefined>(undefined);

/**
 * Owns every bulk/episode upload queue in the app as one flat `jobs` array
 * (each job tagged with its `queueKey`), mounted once at the root so the
 * queue processor, chunk workers, and connectivity effects keep running
 * across route changes instead of being torn down when a page unmounts.
 * Reuses the exact same chunked-upload primitives as the rest of the
 * pre-transcoded upload flow.
 */
export function BulkUploadProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<MovieUploadJob[]>([]);
  const [readyQueues, setReadyQueues] = useState<Set<string>>(new Set());
  // Keep checking connectivity in a background tab only while some queue
  // has work, so an unattended upload still pauses/resumes on its own.
  const hasQueuedWork = jobs.some((j) => j.status === "waiting" || j.status === "uploading" || j.status === "offline");
  const isOnline = useNetworkStatus(hasQueuedWork);

  const jobsRef = useRef<MovieUploadJob[]>([]);
  jobsRef.current = jobs;
  const onlineRef = useRef(isOnline);
  onlineRef.current = isOnline;

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const pendingActionRef = useRef<Map<string, "pause" | "cancel">>(new Map());
  const speedSamplesRef = useRef<Map<string, { time: number; bytes: number }>>(new Map());
  const startingRef = useRef<Set<string>>(new Set());
  const nextQueueOrderRef = useRef<Map<string, number>>(new Map());
  // Guards against a duplicate restore/reconciliation pass for the same
  // queueKey — checked-and-set synchronously (before any await) so a page
  // remounting after a client-side route change reconnects to whatever's
  // already live instead of re-running restore and creating a second set of
  // in-flight requests for the same movie.
  const initializedQueuesRef = useRef<Set<string>>(new Set());

  // Restore whatever survives a refresh: the queue's identity and per-file
  // progress (both durable — movieId is a real backend row, sizes/statuses
  // are plain data) reconciled against each movie's authoritative current
  // status. What can never survive is the actual File bytes/handles, so
  // anything not fully uploaded comes back flagged needsReattach. Runs at
  // most once per queueKey for the provider's lifetime.
  const ensureQueue = useCallback((queueKey: string) => {
    if (initializedQueuesRef.current.has(queueKey)) return;
    initializedQueuesRef.current.add(queueKey);

    (async () => {
      const persisted = loadPersisted(queueKey);
      if (persisted.length === 0) {
        setReadyQueues((prev) => new Set(prev).add(queueKey));
        return;
      }

      // Every movie's current status is fetched in parallel, then the
      // results are walked in the saved order with the same skip rules.
      const movies = await Promise.allSettled(persisted.map((p) => movieService.getMovieById(p.movieId)));
      const restored: MovieUploadJob[] = [];
      persisted.forEach((p, index) => {
        const result = movies[index];
        // Rejected = the movie no longer exists (deleted elsewhere) — drop it from the restored queue
        if (result.status === "rejected") return;
        const movie = result.value;
        if (movie.status === "PUBLISHED") return; // graduated out of the upload queue entirely

        let assets: BulkAsset[];
        try {
          assets = p.assets.map(restoreAsset);
        } catch {
          return; // an unreadable saved entry is dropped, never blocks the rest of the queue
        }
        const allDone = assets.length > 0 && assets.every((a) => a.status === "done");

        let status: MovieUploadStatus;
        if (movie.status === "READY_TO_PUBLISH") status = "ready_to_publish";
        else if (movie.status === "FAILED") status = "failed";
        else status = "waiting"; // still UPLOADING backend-side, but nothing is actively running client-side after a reload

        restored.push({
          key: p.movieId,
          queueKey,
          movieId: p.movieId,
          folderName: p.folderName,
          title: movie.title,
          // Rebuilt from the server rather than persisted — the movie row is the authority on episode position.
          subtitle:
            movie.seasonNumber != null && movie.episodeNumber != null
              ? `Season ${movie.seasonNumber} · Episode ${movie.episodeNumber}`
              : null,
          assets,
          status,
          queueOrder: p.queueOrder,
          addedAt: p.addedAt,
          needsReattach: status === "waiting" && !allDone,
          speedBps: 0,
          etaSeconds: null,
          totalSize: sumSizes(assets),
          uploadedTotal: sumUploaded(assets),
        });
      });

      const maxOrder = restored.reduce((max, j) => Math.max(max, j.queueOrder + 1), 0);
      const existingOrder = nextQueueOrderRef.current.get(queueKey) ?? 0;
      nextQueueOrderRef.current.set(queueKey, Math.max(existingOrder, maxOrder));
      // A job queued while this restore was still reading wins over its saved copy.
      setJobs((prev) => [...prev, ...restored.filter((r) => !prev.some((j) => j.movieId === r.movieId))]);
      setReadyQueues((prev) => new Set(prev).add(queueKey));
    })();
  }, []);

  // Saving the queue to localStorage (so a refresh can resume it) is a
  // synchronous JSON.stringify + setItem over every file of every job, so it
  // is throttled: at most once per PERSIST_THROTTLE_MS while only progress
  // changes, at once when a job is added/removed or changes status, and on
  // pagehide / tab hidden so closing the tab loses nothing. Queues whose
  // jobs are all the same objects as last time are skipped. Only queues in
  // readyQueues are written — one still restoring must not be overwritten.
  const readyQueuesRef = useRef(readyQueues);
  readyQueuesRef.current = readyQueues;
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedRef = useRef<Map<string, MovieUploadJob[]>>(new Map());
  const lastSignatureRef = useRef<Map<string, string>>(new Map());

  const groupReadyQueues = useCallback((all: MovieUploadJob[]) => {
    const byQueue = new Map<string, MovieUploadJob[]>();
    for (const queueKey of readyQueuesRef.current) byQueue.set(queueKey, []);
    for (const job of all) byQueue.get(job.queueKey)?.push(job);
    return byQueue;
  }, []);

  const flushPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    for (const [queueKey, queueJobs] of groupReadyQueues(jobsRef.current)) {
      if (sameJobs(lastPersistedRef.current.get(queueKey), queueJobs)) continue;
      persist(queueKey, queueJobs);
      lastPersistedRef.current.set(queueKey, queueJobs);
      lastSignatureRef.current.set(queueKey, statusSignature(queueJobs));
    }
  }, [groupReadyQueues]);

  useEffect(() => {
    let statusChanged = false;
    for (const [queueKey, queueJobs] of groupReadyQueues(jobs)) {
      if (lastSignatureRef.current.get(queueKey) !== statusSignature(queueJobs)) {
        statusChanged = true;
        break;
      }
    }
    if (statusChanged) {
      flushPersist();
    } else if (persistTimerRef.current === null) {
      persistTimerRef.current = setTimeout(flushPersist, PERSIST_THROTTLE_MS);
    }
  }, [jobs, readyQueues, groupReadyQueues, flushPersist]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") flushPersist();
    };
    window.addEventListener("pagehide", flushPersist);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flushPersist);
      document.removeEventListener("visibilitychange", onHidden);
      flushPersist();
    };
  }, [flushPersist]);

  /**
   * Applies a batch of per-file patches to one job in a single pass over its
   * assets, keeps its running uploaded total, and recomputes speed/ETA from
   * it — one atomic state transition instead of separate updates racing each
   * other, and one copy of the asset list per batch instead of one per file.
   */
  const bumpAssets = useCallback((key: string, patches: AssetPatches) => {
    if (patches.size === 0) return;
    setJobs((prev) =>
      prev.map((j) => {
        if (j.key !== key) return j;
        let uploaded = j.uploadedTotal;
        const assets = j.assets.map((a) => {
          const patch = patches.get(a.relativePath);
          if (!patch) return a;
          const next = { ...a, ...patch };
          uploaded += next.uploadedBytes - a.uploadedBytes;
          return next;
        });

        const now = Date.now();
        const sample = speedSamplesRef.current.get(key);
        let speedBps = j.speedBps;
        if (!sample) {
          speedSamplesRef.current.set(key, { time: now, bytes: uploaded });
        } else {
          const dt = (now - sample.time) / 1000;
          if (dt >= 0.2) {
            const instant = Math.max(0, (uploaded - sample.bytes) / dt);
            speedBps = speedBps === 0 ? instant : speedBps * 0.7 + instant * 0.3;
            speedSamplesRef.current.set(key, { time: now, bytes: uploaded });
          }
        }
        const etaSeconds = speedBps > 1 ? Math.max(0, Math.round((j.totalSize - uploaded) / speedBps)) : null;

        return { ...j, assets, uploadedTotal: uploaded, speedBps, etaSeconds };
      }),
    );
  }, []);

  /** One file's patch — the chunked path and error marking go through here. */
  const bumpAsset = useCallback(
    (key: string, relativePath: string, patch: AssetPatch) => bumpAssets(key, new Map([[relativePath, patch]])),
    [bumpAssets],
  );

  const uploadOneAsset = useCallback(
    async (movieId: string, key: string, asset: BulkAsset, signal: AbortSignal) => {
      if (!asset.file) throw new Error(`${asset.relativePath} is not attached`);
      const file = asset.file;
      bumpAsset(key, asset.relativePath, { status: "uploading" });

      const { uploadId, chunkSize, totalChunks, uploadedChunks } = await withTransientRetry(
        () => uploadService.init(movieId, file.name, file.size, asset.relativePath),
        signal,
      );

      const done = new Set(uploadedChunks);
      let sent = 0;
      for (const idx of done) sent += Math.min(chunkSize, file.size - idx * chunkSize);
      bumpAsset(key, asset.relativePath, { uploadedBytes: sent });

      // `sent` is a plain closure variable, mutated directly by whichever
      // chunk worker below finishes next — safe with no locking since JS is
      // single-threaded, even with several workers interleaved via await.
      // React only finds out about it on a timer (see flush()), not on
      // every chunk.
      let lastFlushedSent = sent;
      const flush = () => {
        if (sent === lastFlushedSent) return;
        lastFlushedSent = sent;
        bumpAsset(key, asset.relativePath, { uploadedBytes: sent });
      };
      const flushTimer = setInterval(flush, PROGRESS_FLUSH_INTERVAL_MS);

      try {
        const remaining = Array.from({ length: totalChunks }, (_, i) => i).filter((n) => !done.has(n));
        let nextIndex = 0;
        const worker = async () => {
          for (;;) {
            const idx = nextIndex++;
            if (idx >= remaining.length) return;
            const chunkNumber = remaining[idx];
            const start = chunkNumber * chunkSize;
            const bytes = Math.min(chunkSize, file.size - start);
            const chunk = file.slice(start, start + bytes);

            // A transient network blip or a backend mid-restart 5xx never
            // surfaces to the job's status — it's retried in place, with the
            // job staying "uploading" throughout, so the admin never has to
            // notice or click anything.
            await withTransientRetry(() => uploadService.uploadChunk(uploadId, chunkNumber, chunk, signal), signal);
            sent += bytes;
          }
        };
        await Promise.all(Array.from({ length: Math.min(CHUNK_UPLOAD_CONCURRENCY, remaining.length) }, worker));
      } finally {
        clearInterval(flushTimer);
      }
      // Guarantees the true final byte count lands even if it arrived
      // between the last timer tick and the loop finishing — otherwise the
      // UI could sit at a stale sub-100% value right as the status flips.
      flush();

      // Every chunk has reached the backend, but the file isn't actually
      // done yet — the server still has to merge the chunks and push the
      // result to storage before this asset is truly complete. That can
      // take real time for a large file, with zero HTTP traffic to show for
      // it, so it gets its own status instead of just sitting at 100%
      // "uploading" indefinitely.
      bumpAsset(key, asset.relativePath, { status: "finalizing" });
      // Same resilience as chunk uploads: a transient blip (or a backend
      // that was still slow/retrying its own push to storage) is retried
      // in place rather than surfacing as a failure. Passing `signal` here
      // also means Pause/Cancel actually stops waiting on this step instead
      // of being stuck until the request eventually resolves on its own.
      await withTransientRetry(() => uploadService.complete(uploadId, signal), signal);
      bumpAsset(key, asset.relativePath, { status: "done" });
    },
    [bumpAsset],
  );

  /**
   * Shared by startUpload() and startUploadDirect() — an explicit user
   * action (Pause/Cancel) always wins, even racing a connectivity drop.
   * Absent one, blame connectivity whenever we know we're offline right
   * now, or when the error itself looks transient (network failure, or a
   * 5xx/408/429 that survived every retry attempt) — either way this is
   * what routes an interrupted upload to "offline" instead of "failed" so
   * it auto-resumes later instead of needing a manual retry click.
   */
  const applyFailureOutcome = useCallback((key: string, err: unknown) => {
    const explicitAction = pendingActionRef.current.get(key);
    pendingActionRef.current.delete(key);

    if (explicitAction === "cancel") {
      setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "failed", error: "Cancelled by admin" } : j)));
    } else if (explicitAction === "pause") {
      setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "paused" } : j)));
    } else if (err instanceof ApiError && err.status === 404) {
      // The movie itself is gone — e.g. deleted from the Movies list while
      // this job was mid-retry. There's nothing left to upload to, and
      // retrying can only ever 404 again, so drop it from the queue
      // entirely instead of leaving a permanently-stuck "Failed" card.
      setJobs((prev) => prev.filter((j) => j.key !== key));
    } else if (!onlineRef.current || isTransient(err)) {
      setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "offline" } : j)));
    } else if (err instanceof DOMException && err.name === "AbortError") {
      setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "paused" } : j)));
    } else {
      const message = err instanceof Error ? err.message : "Upload failed";
      setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "failed", error: message } : j)));
    }
  }, []);

  const startUpload = useCallback(
    async (key: string) => {
      if (startingRef.current.has(key)) return;
      const job = jobsRef.current.find((j) => j.key === key);
      if (!job) return;

      if (job.assets.some((a) => a.status !== "done" && !a.file)) {
        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, needsReattach: true } : j)));
        return;
      }

      startingRef.current.add(key);
      const controller = new AbortController();
      controllersRef.current.set(key, controller);
      speedSamplesRef.current.delete(key);
      setJobs((prev) =>
        prev.map((j) => (j.key === key ? { ...j, status: "uploading", error: undefined, needsReattach: false } : j)),
      );

      try {
        const pending = job.assets.filter((a) => a.status !== "done");
        let nextIndex = 0;
        let firstError: unknown = null;
        const worker = async () => {
          for (;;) {
            const idx = nextIndex++;
            if (idx >= pending.length) return;
            try {
              await uploadOneAsset(job.movieId, key, pending[idx], controller.signal);
            } catch (err) {
              if (controller.signal.aborted) throw err;
              firstError ??= err;
              bumpAsset(key, pending[idx].relativePath, { status: "error" });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(FILE_UPLOAD_CONCURRENCY, pending.length) }, worker));
        if (firstError) throw firstError;

        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "completed" } : j)));
        const relativePaths = job.assets.map((a) => a.relativePath);
        await uploadService.finalizeExternalUpload(job.movieId, relativePaths);
        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "ready_to_publish" } : j)));
      } catch (err) {
        applyFailureOutcome(key, err);
      } finally {
        controllersRef.current.delete(key);
        startingRef.current.delete(key);
      }
    },
    [uploadOneAsset, bumpAsset, applyFailureOutcome],
  );

  // --- Direct browser->MinIO upload path (USE_DIRECT_MINIO_UPLOAD) ---

  /** The one (typically) large file in a bundle — original.mp4 — via real S3/MinIO multipart, straight to MinIO (body in lib/upload/bundle-upload.ts; this only binds the queue's resourceType and routes progress into the job). */
  const uploadLargeAssetDirect = useCallback(
    (resourceId: string, key: string, asset: BulkAsset, signal: AbortSignal) =>
      uploadLargeAssetDirectShared(RESOURCE_TYPE, resourceId, asset, signal, (patches) => bumpAssets(key, patches)),
    [bumpAssets],
  );

  /** Every small file in a bundle through the shared SMALL_FILE_CONCURRENCY single-PUT pool (body in lib/upload/bundle-upload.ts; same binding as above). */
  const uploadSmallAssetsDirect = useCallback(
    (resourceId: string, key: string, assets: BulkAsset[], signal: AbortSignal) =>
      uploadSmallAssetsDirectShared(RESOURCE_TYPE, resourceId, assets, signal, (patches) => bumpAssets(key, patches)),
    [bumpAssets],
  );

  const startUploadDirect = useCallback(
    async (key: string) => {
      if (startingRef.current.has(key)) return;
      const job = jobsRef.current.find((j) => j.key === key);
      if (!job) return;

      if (job.assets.some((a) => a.status !== "done" && !a.file)) {
        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, needsReattach: true } : j)));
        return;
      }

      startingRef.current.add(key);
      const controller = new AbortController();
      controllersRef.current.set(key, controller);
      speedSamplesRef.current.delete(key);
      setJobs((prev) =>
        prev.map((j) => (j.key === key ? { ...j, status: "uploading", error: undefined, needsReattach: false } : j)),
      );

      try {
        const pending = job.assets.filter((a) => a.status !== "done");
        const largeAssets = pending.filter((a) => a.size >= MULTIPART_THRESHOLD_BYTES);
        const smallAssets = pending.filter((a) => a.size < MULTIPART_THRESHOLD_BYTES);

        let firstError: unknown = null;
        await Promise.all([
          ...largeAssets.map((asset) =>
            uploadLargeAssetDirect(job.movieId, key, asset, controller.signal).catch((err) => {
              if (controller.signal.aborted) throw err;
              firstError ??= err;
              bumpAsset(key, asset.relativePath, { status: "error" });
            }),
          ),
          uploadSmallAssetsDirect(job.movieId, key, smallAssets, controller.signal).catch((err) => {
            if (controller.signal.aborted) throw err;
            firstError ??= err;
          }),
        ]);
        if (firstError) throw firstError;

        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "completed" } : j)));
        const relativePaths = job.assets.map((a) => a.relativePath);
        await uploadService.finalizeExternalUpload(job.movieId, relativePaths);
        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "ready_to_publish" } : j)));
      } catch (err) {
        applyFailureOutcome(key, err);
      } finally {
        controllersRef.current.delete(key);
        startingRef.current.delete(key);
      }
    },
    [uploadLargeAssetDirect, uploadSmallAssetsDirect, bumpAsset, applyFailureOutcome],
  );

  // The queue processor: for every queue that's finished restoring and has
  // nothing actively uploading, start its next eligible waiting job. Each
  // queue advances independently — a series' episode queue and the movie
  // bulk-upload queue can both be uploading at once, one file at a time
  // within themselves. Re-runs on every jobs change, so pausing, failing,
  // completing, or removing a queue's active job all naturally advance it.
  // Gated on isOnline — no new upload starts while there's no real
  // connection, so a "waiting" job just stays waiting rather than starting
  // only to immediately fail.
  useEffect(() => {
    if (!isOnline) return;
    const queueKeys = new Set(jobs.filter((j) => readyQueues.has(j.queueKey)).map((j) => j.queueKey));
    for (const queueKey of queueKeys) {
      const queueJobs = jobs.filter((j) => j.queueKey === queueKey);
      if (queueJobs.some((j) => j.status === "uploading")) continue;
      const next = queueJobs
        .filter((j) => j.status === "waiting" && !j.needsReattach)
        .sort((a, b) => a.queueOrder - b.queueOrder)[0];
      if (next) void (USE_DIRECT_MINIO_UPLOAD ? startUploadDirect(next.key) : startUpload(next.key));
    }
  }, [jobs, isOnline, readyQueues, startUpload, startUploadDirect]);

  // The moment connectivity drops, proactively abort whatever's actively
  // uploading rather than waiting for its in-flight request to eventually
  // time out on its own — this is what makes the pause immediate ("Upload
  // pauses automatically") instead of a stall the admin has to notice.
  useEffect(() => {
    if (isOnline) return;
    for (const job of jobs) {
      if (job.status === "uploading") controllersRef.current.get(job.key)?.abort();
    }
  }, [isOnline, jobs]);

  // Every job parked in "offline" — whether from a real connectivity drop or
  // from a chunk retry loop exhausting its attempts while the browser still
  // thinks it's online (e.g. the backend itself restarting) — goes back to
  // "waiting" once we're online. The queue processor above then picks it up
  // on its own, no admin interaction required. It resumes via the exact same
  // startUpload() path as everything else, which always re-checks
  // uploadedChunks first — so it only ever sends whatever chunks are still
  // actually missing. Re-checking on every `jobs` change (not just when
  // isOnline itself flips) is what catches the second case, since isOnline
  // may never have gone false at all.
  useEffect(() => {
    if (!isOnline) return;
    // Syncing job state to an external signal (connectivity) is what this
    // effect is for; the updater returns `prev` untouched when nothing is
    // offline, so it never causes an extra render or a loop.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setJobs((prev) => {
      if (!prev.some((j) => j.status === "offline")) return prev;
      return prev.map((j) => (j.status === "offline" ? { ...j, status: "waiting" } : j));
    });
  }, [isOnline, jobs]);

  /**
   * With `series` set, each folder becomes an episode of that series —
   * `series.episodeNumbers[i]` is folder i's episode number (the page
   * derives these from folder names or sequential position before calling).
   * Without it, folders become standalone movies, exactly as before.
   */
  /** A waiting job that uploads `folder` into the existing placeholder `movie`, at the end of its queue. */
  const buildJob = useCallback(
    (queueKey: string, movie: Movie, folder: DroppedFolder, subtitle: string | null): MovieUploadJob => {
      const assets: BulkAsset[] = folder.files.map((f) => ({
        relativePath: mapLocalPathToRelativePath(f.relativePath),
        file: f.file,
        size: f.file.size,
        status: "pending",
        uploadedBytes: 0,
      }));
      const queueOrder = nextQueueOrderRef.current.get(queueKey) ?? 0;
      nextQueueOrderRef.current.set(queueKey, queueOrder + 1);
      return {
        key: movie.id,
        queueKey,
        movieId: movie.id,
        folderName: folder.folderName,
        // The title the server answered, not the one sent: for a movie
        // it is the name cleaned out of the folder name (`Inception`,
        // not `Inception 2010 1080p BluRay`); an episode's comes back as sent.
        title: movie.title,
        subtitle,
        assets,
        status: "waiting",
        queueOrder,
        addedAt: Date.now(),
        needsReattach: false,
        speedBps: 0,
        etaSeconds: null,
        totalSize: sumSizes(assets),
        uploadedTotal: 0,
      };
    },
    [],
  );

  /**
   * Queues one episode whose placeholder row the caller already has. Any
   * older job for that row (interrupted, or failed) is replaced; one that is
   * uploading right now is left to finish.
   */
  const queueEpisode = useCallback(
    (queueKey: string, movie: Movie, folder: DroppedFolder) => {
      const job = buildJob(queueKey, movie, folder, `Season ${movie.seasonNumber} · Episode ${movie.episodeNumber}`);
      // Files an earlier try already got onto the server are not sent again.
      const earlier =
        jobsRef.current.find((j) => j.movieId === movie.id)?.assets ??
        loadPersisted(queueKey)
          .find((p) => p.movieId === movie.id)
          ?.assets.map(restoreAsset) ??
        [];
      const sent = new Set(earlier.filter((a) => a.status === "done").map((a) => `${a.relativePath}:${a.size}`));
      job.assets = job.assets.map((a) =>
        sent.has(`${a.relativePath}:${a.size}`) ? { ...a, status: "done", uploadedBytes: a.size } : a,
      );
      job.uploadedTotal = sumUploaded(job.assets);
      setJobs((prev) =>
        prev.some((j) => j.movieId === movie.id && j.status === "uploading")
          ? prev
          : [...prev.filter((j) => j.movieId !== movie.id), job],
      );
    },
    [buildJob],
  );

  const addFolders = useCallback(
    async (queueKey: string, folders: DroppedFolder[], series?: AddFoldersSeries): Promise<number> => {
      // Measure every bundle's runtime up front, in parallel, so the
      // placeholder is born with it. Each probe is self-timeboxed and never
      // rejects, so a batch of N folders waits at most one timeout (and ~0 ms
      // on the normal playlist path). A failed probe just omits the field —
      // the placeholder is created exactly as before.
      const probedSeconds = await Promise.all(folders.map((f) => probeBundleDurationSeconds(f.files)));

      let added = 0;
      for (const [index, folder] of folders.entries()) {
        const title = extractTitleFromFolderName(folder.folderName);
        const duration = secondsToMinutes(probedSeconds[index]);
        try {
          // A standalone movie also sends the raw folder name: the server
          // keeps it and reads the row's first title and year out of it, and
          // it is what TMDB is later searched with. An episode never does.
          const movie = await movieService.createUploadPlaceholder(
            title,
            series
              ? { seriesId: series.seriesId, seasonNumber: series.seasonNumber, episodeNumber: series.episodeNumbers[index] }
              : undefined,
            {
              ...(duration !== null ? { duration } : {}),
              ...(series ? {} : { sourceName: folder.folderName }),
            },
          );
          const job = buildJob(
            queueKey,
            movie,
            folder,
            series ? `Season ${series.seasonNumber} · Episode ${series.episodeNumbers[index]}` : null,
          );
          setJobs((prev) => [...prev, job]);
          added++;
        } catch {
          // this one folder's placeholder failed to create — keep going with the rest
        }
      }
      return added;
    },
    [buildJob],
  );

  const pause = useCallback((key: string) => {
    const controller = controllersRef.current.get(key);
    if (!controller) return;
    pendingActionRef.current.set(key, "pause");
    controller.abort();
  }, []);

  const resume = useCallback((key: string) => {
    setJobs((prev) => prev.map((j) => (j.key === key && j.status === "paused" ? { ...j, status: "waiting" } : j)));
  }, []);

  const retry = useCallback((key: string) => {
    setJobs((prev) =>
      prev.map((j) => {
        if (j.key !== key || j.status !== "failed") return j;
        const assets = j.assets.map((a) => (a.status === "error" ? { ...a, status: "pending" as const } : a));
        return { ...j, assets, status: "waiting", error: undefined };
      }),
    );
  }, []);

  /**
   * Cancelling or removing an unfinished job always means giving up on it —
   * without deleting its placeholder movie row too, it's left behind
   * forever as a zombie "Uploading" entry with no video, invisible to the
   * queue but still sitting in the catalog. Worse, a stale retry (e.g. the
   * auto-resume effect picking it back up from "offline") can then race a
   * later manual cleanup and 404 against a movie that's already gone.
   * Deleting it here closes that gap. Never applies to `ready_to_publish` —
   * that's a real, fully-uploaded movie just waiting on a separate Publish
   * action, not something to delete.
   */
  const deletePlaceholderIfUnfinished = useCallback((job: MovieUploadJob | undefined) => {
    if (job && job.status !== "ready_to_publish") {
      movieService.deleteMovie(job.movieId).catch(() => {});
    }
  }, []);

  /**
   * Direct-to-MinIO flow only: a multipart upload creates real server-side
   * state at multipartInit() time (a live MinIO UploadId), unlike the
   * classic/small-file paths where there's nothing to clean up beyond
   * abandoning the request — so cancelling must also tell the backend to
   * abort it, not just stop sending. Best-effort/fire-and-forget: a tab
   * closing outright can't call this at all, which is exactly what
   * UploadCleanupService's cron backstop on the backend exists for.
   */
  const abortActiveMultipartSessions = useCallback((job: MovieUploadJob | undefined) => {
    if (!job) return;
    for (const asset of job.assets) {
      if (asset.sessionId) uploadService.multipartAbort(asset.sessionId).catch(() => {});
    }
  }, []);

  const cancel = useCallback(
    (key: string) => {
      const job = jobsRef.current.find((j) => j.key === key);
      const controller = controllersRef.current.get(key);
      if (controller) {
        pendingActionRef.current.set(key, "cancel");
        controller.abort();
      } else {
        setJobs((prev) => prev.map((j) => (j.key === key ? { ...j, status: "failed", error: "Cancelled by admin" } : j)));
      }
      if (USE_DIRECT_MINIO_UPLOAD) abortActiveMultipartSessions(job);
      deletePlaceholderIfUnfinished(job);
    },
    [deletePlaceholderIfUnfinished, abortActiveMultipartSessions],
  );

  const remove = useCallback(
    (key: string) => {
      const job = jobsRef.current.find((j) => j.key === key);
      const controller = controllersRef.current.get(key);
      if (controller) {
        pendingActionRef.current.set(key, "cancel");
        controller.abort();
      }
      setJobs((prev) => prev.filter((j) => j.key !== key));
      if (USE_DIRECT_MINIO_UPLOAD) abortActiveMultipartSessions(job);
      deletePlaceholderIfUnfinished(job);
    },
    [deletePlaceholderIfUnfinished, abortActiveMultipartSessions],
  );

  /** Matches a re-selected folder's files back onto this job's assets by relativePath — the only way to resume/retry after a page refresh, since File handles never survive one. */
  const reattachFolder = useCallback((key: string, folder: DroppedFolder) => {
    setJobs((prev) =>
      prev.map((j) => {
        if (j.key !== key) return j;
        const byPath = new Map(folder.files.map((f) => [mapLocalPathToRelativePath(f.relativePath), f.file]));
        const assets = j.assets.map((a) => (byPath.has(a.relativePath) ? { ...a, file: byPath.get(a.relativePath)! } : a));
        const stillMissing = assets.some((a) => a.status !== "done" && !a.file);
        return { ...j, assets, needsReattach: stillMissing };
      }),
    );
  }, []);

  /** Drag-to-reorder for the waiting queue — moves one job to an arbitrary position among the OTHER WAITING JOBS OF THE SAME QUEUE (never mixing e.g. two different series' episode queues together). */
  const moveWaitingToIndex = useCallback((queueKey: string, key: string, targetIndex: number) => {
    setJobs((prev) => {
      const waiting = prev
        .filter((j) => j.queueKey === queueKey && j.status === "waiting")
        .sort((a, b) => a.queueOrder - b.queueOrder);
      const fromIndex = waiting.findIndex((j) => j.key === key);
      if (fromIndex === -1) return prev;
      const reordered = [...waiting];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(Math.max(0, Math.min(targetIndex, reordered.length)), 0, moved);
      const orderOf = new Map(reordered.map((j, i) => [j.key, i]));
      return prev.map((j) => (orderOf.has(j.key) ? { ...j, queueOrder: orderOf.get(j.key)! } : j));
    });
  }, []);

  /** Removes a job from the queue view once its movie is actually published — "published" isn't a queue status, the movie has graduated to the main catalog. */
  const markPublished = useCallback((movieId: string) => {
    setJobs((prev) => prev.filter((j) => j.movieId !== movieId));
  }, []);

  /** The movie's name changed on the server — staff edited it, or a TMDB fill replaced the folder's name — so its card says the new one. Same name = same jobs, so nothing re-renders. */
  const patchJobTitle = useCallback((movieId: string, title: string) => {
    setJobs((prev) =>
      prev.some((j) => j.movieId === movieId && j.title !== title)
        ? prev.map((j) => (j.movieId === movieId ? { ...j, title } : j))
        : prev,
    );
  }, []);

  const value = useMemo<BulkUploadContextValue>(
    () => ({
      jobs,
      readyQueues,
      isOnline,
      ensureQueue,
      addFolders,
      queueEpisode,
      pause,
      resume,
      retry,
      cancel,
      remove,
      reattachFolder,
      moveWaitingToIndex,
      markPublished,
      patchJobTitle,
    }),
    [
      jobs,
      readyQueues,
      isOnline,
      ensureQueue,
      addFolders,
      queueEpisode,
      pause,
      resume,
      retry,
      cancel,
      remove,
      reattachFolder,
      moveWaitingToIndex,
      markPublished,
      patchJobTitle,
    ],
  );

  return <BulkUploadContext.Provider value={value}>{children}</BulkUploadContext.Provider>;
}

/** The whole provider, every queue — for the series folder upload, which spans queues. */
export function useBulkUploads() {
  const ctx = useContext(BulkUploadContext);
  if (!ctx) throw new Error("useBulkUploads must be used within a BulkUploadProvider");
  return ctx;
}

/**
 * Consumes one named queue (e.g. `myanflix-episode-queue-<seriesId>`) out of
 * the shared `BulkUploadProvider` — same call-site shape as the old
 * page-scoped hook it replaces, so callers don't change beyond the import.
 * The underlying jobs/effects live at the provider (mounted once at the
 * root), so they keep running across route changes; this hook just
 * registers interest in `queueKey` (via `ensureQueue`, safe to call
 * repeatedly — it's a once-per-queueKey no-op after the first mount) and
 * returns a filtered, queue-scoped view.
 */
export function useBulkUploadQueue(queueKey: string = DEFAULT_QUEUE_KEY) {
  const ctx = useContext(BulkUploadContext);
  if (!ctx) throw new Error("useBulkUploadQueue must be used within a BulkUploadProvider");

  useEffect(() => {
    ctx.ensureQueue(queueKey);
  }, [ctx, queueKey]);

  // Keep handing out the previous array while this queue's jobs are the
  // very same objects, so a progress tick in ANOTHER queue does not give this
  // page a new array. The page still re-renders (the shared context changed),
  // but anything it derives from `jobs` with useMemo — such as the series
  // page's lookup tables — is not rebuilt. Updating
  // state during render is React's documented "store information from
  // previous renders" pattern: React re-renders straight away, before
  // anything is shown.
  const filtered = useMemo(() => ctx.jobs.filter((j) => j.queueKey === queueKey), [ctx.jobs, queueKey]);
  const [jobs, setJobs] = useState(filtered);
  if (jobs !== filtered && !sameJobs(jobs, filtered)) setJobs(filtered);

  const addFolders = useCallback(
    (folders: DroppedFolder[], series?: AddFoldersSeries) => ctx.addFolders(queueKey, folders, series),
    [ctx, queueKey],
  );
  const moveWaitingToIndex = useCallback(
    (key: string, targetIndex: number) => ctx.moveWaitingToIndex(queueKey, key, targetIndex),
    [ctx, queueKey],
  );
  const queueEpisode = useCallback(
    (movie: Movie, folder: DroppedFolder) => ctx.queueEpisode(queueKey, movie, folder),
    [ctx, queueKey],
  );

  return {
    jobs,
    restoring: !ctx.readyQueues.has(queueKey),
    isOnline: ctx.isOnline,
    addFolders,
    queueEpisode,
    pause: ctx.pause,
    resume: ctx.resume,
    retry: ctx.retry,
    cancel: ctx.cancel,
    remove: ctx.remove,
    reattachFolder: ctx.reattachFolder,
    moveWaitingToIndex,
    markPublished: ctx.markPublished,
    patchJobTitle: ctx.patchJobTitle,
  };
}

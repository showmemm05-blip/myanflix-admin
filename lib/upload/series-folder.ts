import { parseEpisodeNumber, type DroppedFolder } from "@/lib/upload/read-dropped-folders";

/**
 * Reads a whole series folder, as the transcoder leaves it: every folder
 * holding a master.m3u8 is one finished episode. Source videos and subtitles
 * lying beside them are not uploaded.
 */

/** The transcoder writes this while a bundle is unfinished and removes it when done. */
const UNFINISHED_MARKER = ".transcode-in-progress.json";
/** The containers the transcoder accepts (its movie-input.ts). */
const SOURCE_VIDEO = /\.(mp4|mov|mkv|avi|webm|m4v)$/i;
const SEASON_FOLDER = /^(?:season|s)[ ._-]*(\d{1,3})$/i;
/** "Season 3 (2026)", "My Show Season 3": a season said somewhere in a longer name. */
const SEASON_IN_NAME = /(?:^|[^a-z])season[ ._-]*(\d{1,3})(?!\d)/i;

export type SkipReason = "notTranscoded" | "unfinished" | "noNumber" | "duplicate";

export interface SeriesFolderEpisode {
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  /** The finished bundle, its file paths relative to the bundle itself. */
  folder: DroppedFolder;
}

export interface SeriesFolderPlan {
  name: string;
  year: number | null;
  /** In season, then episode order. */
  episodes: SeriesFolderEpisode[];
  skipped: { path: string; reason: SkipReason }[];
}

export function isSeasonFolderName(name: string): boolean {
  return SEASON_FOLDER.test(name.trim());
}

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** The season said by the parent folder ("Season2") or by "S02E03"; null when neither says. */
function namedSeason(parent: string, name: string): number | null {
  const season = SEASON_FOLDER.exec(parent.trim()) ?? /S(\d{1,3})\s*[._ -]*E\d/i.exec(name);
  return season ? Number(season[1]) : null;
}

/** Every folder below the top that holds a master.m3u8: one finished episode each. */
function bundleRoots(folder: DroppedFolder): string[] {
  return folder.files
    .filter((f) => nameOf(f.relativePath) === "master.m3u8" && dirOf(f.relativePath) !== "")
    .map((f) => dirOf(f.relativePath))
    .sort(byName);
}

/** "Episode1 - The Body" / "S01E04 The Body" -> "The Body". */
function episodeTitle(folderName: string, episodeNumber: number): string {
  const rest = folderName.replace(/^\s*(?:S\d+\s*[._ -]*E\d+|ep(?:isode)?[ ._-]*\d+)\s*[-–—._:]*\s*/i, "").trim();
  return rest || `Episode ${episodeNumber}`;
}

/** The finished episodes of a folder, placed by the season seasonOf() gives, and what was left out. */
function findEpisodes(
  folder: DroppedFolder,
  seasonOf: (parent: string, name: string) => number,
): Pick<SeriesFolderPlan, "episodes" | "skipped"> {
  const found: Pick<SeriesFolderPlan, "episodes" | "skipped"> = { episodes: [], skipped: [] };
  const roots = bundleRoots(folder);
  const seen = new Set<string>();

  for (const root of roots) {
    const parts = root.split("/");
    const episodeName = parts[parts.length - 1];
    const episodeNumber = parseEpisodeNumber(episodeName);
    if (episodeNumber === null) {
      found.skipped.push({ path: root, reason: "noNumber" });
      continue;
    }
    const seasonNumber = seasonOf(parts[parts.length - 2] ?? "", episodeName);
    const key = `${seasonNumber}:${episodeNumber}`;
    if (folder.files.some((f) => f.relativePath === `${root}/${UNFINISHED_MARKER}`)) {
      found.skipped.push({ path: root, reason: "unfinished" });
      seen.add(key);
      continue;
    }
    if (seen.has(key)) {
      found.skipped.push({ path: root, reason: "duplicate" });
      continue;
    }
    seen.add(key);

    const files = folder.files
      .filter((f) => f.relativePath.startsWith(`${root}/`))
      .map((f) => ({ relativePath: f.relativePath.slice(root.length + 1), file: f.file }))
      .filter((f) => !f.relativePath.split("/").some((part) => part.startsWith(".")));
    found.episodes.push({
      seasonNumber,
      episodeNumber,
      title: episodeTitle(episodeName, episodeNumber),
      folder: { folderName: episodeName, files },
    });
  }

  // Source videos with no finished bundle of the same number: say so, rather than leave them out silently.
  for (const { relativePath } of folder.files) {
    if (!SOURCE_VIDEO.test(relativePath) || nameOf(relativePath).startsWith(".")) continue;
    if (roots.some((root) => relativePath.startsWith(`${root}/`))) continue;
    const dir = dirOf(relativePath);
    const episodeName = dir ? nameOf(dir) : nameOf(relativePath).replace(/\.[^.]+$/, "");
    const episodeNumber = parseEpisodeNumber(episodeName);
    if (episodeNumber === null) continue;
    const key = `${seasonOf(nameOf(dirOf(dir)), episodeName)}:${episodeNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.skipped.push({ path: dir || relativePath, reason: "notTranscoded" });
  }

  found.episodes.sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
  return found;
}

export function readSeriesFolder(folder: DroppedFolder): SeriesFolderPlan {
  const yearMatch = /\((\d{4})\)\s*$/.exec(folder.folderName.trim());
  const name = folder.folderName.replace(/\((\d{4})\)\s*$/, "").replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  return {
    name: name || folder.folderName,
    year: yearMatch ? Number(yearMatch[1]) : null,
    // A master.m3u8 at the very top would be one movie's bundle, not a series.
    // A season nothing names is the first.
    ...findEpisodes(folder, (parent, episode) => namedSeason(parent, episode) ?? 1),
  };
}

export type SeasonFolderRead =
  /** The folder is itself one finished episode. */
  | { kind: "episode" }
  /** It names a season other than the one asked for; `seasons` is every season it names. */
  | { kind: "otherSeason"; seasons: number[] }
  | ({ kind: "season" } & Pick<SeriesFolderPlan, "episodes" | "skipped">);

/**
 * Reads a folder picked for one season of a show (the season's "+"). The show
 * and the season are already known, so no name has to say either; a name that
 * does say another season is refused rather than filed under this one.
 */
export function readSeasonFolder(folder: DroppedFolder, seasonNumber: number): SeasonFolderRead {
  if (folder.files.some((f) => f.relativePath === "master.m3u8")) return { kind: "episode" };

  const own = SEASON_FOLDER.exec(folder.folderName.trim()) ?? SEASON_IN_NAME.exec(folder.folderName);
  const named = new Set<number>(own ? [Number(own[1])] : []);
  for (const root of bundleRoots(folder)) {
    const parts = root.split("/");
    const season = namedSeason(parts[parts.length - 2] ?? "", parts[parts.length - 1]);
    if (season !== null) named.add(season);
  }
  if ([...named].some((season) => season !== seasonNumber)) {
    return { kind: "otherSeason", seasons: [...named].sort((a, b) => a - b) };
  }
  return { kind: "season", ...findEpisodes(folder, () => seasonNumber) };
}

const comparable = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

export function sameTitle(a: string, b: string): boolean {
  return comparable(a) === comparable(b);
}

interface ShowCandidate {
  title: string;
  originalTitle: string | null;
  year: number | null;
}

export type ShowPick<T> = { kind: "one"; show: T } | { kind: "choose"; shows: T[] } | { kind: "none" };

/** One show of that exact name is taken; anything less certain is for a person to choose. */
export function pickShow<T extends ShowCandidate>(results: readonly T[], name: string, year: number | null): ShowPick<T> {
  if (results.length === 0) return { kind: "none" };
  let exact = results.filter((r) => sameTitle(r.title, name) || (r.originalTitle !== null && sameTitle(r.originalTitle, name)));
  const thatYear = exact.filter((r) => r.year === year);
  if (thatYear.length > 0) exact = thatYear;
  if (exact.length === 1) return { kind: "one", show: exact[0] };
  return { kind: "choose", shows: exact.length > 1 ? exact : results.slice(0, 5) };
}

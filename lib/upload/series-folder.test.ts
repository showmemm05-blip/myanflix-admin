/**
 * Runs on Node's own test runner: `npm test`. The resolve hook maps the `@/`
 * alias series-folder.ts imports with.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import nodeModule, { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ADMIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

type Resolve = (specifier: string, context: object, next: (specifier: string, context: object) => object) => object;
(nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void }).registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) {
      return { url: pathToFileURL(`${path.join(ADMIN_ROOT, specifier.slice(2))}.ts`).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const load = createRequire(import.meta.url);
const { readSeriesFolder, pickShow, isSeasonFolderName } = load("./series-folder.ts") as typeof import("./series-folder");

function dropped(folderName: string, paths: string[]) {
  return { folderName, files: paths.map((relativePath) => ({ relativePath, file: {} as File })) };
}

/** What the transcoder leaves: the source folders, and the bundles under <series>/<series>/. */
const bundle = (at: string) => [`${at}/master.m3u8`, `${at}/360p/index.m3u8`, `${at}/subtitles/English.srt`];
const source = (at: string) => [`${at}/video.mp4`, `${at}/English.srt`];

describe("readSeriesFolder", () => {
  it("takes each finished bundle as an episode and leaves the source videos", () => {
    const plan = readSeriesFolder(
      dropped("Stranger Things", [
        ...source("Season1/Episode1 - The Vanishing of Will Byers"),
        ...source("Season2/Episode10 - Ten"),
        ...source("Season2/Episode2 - Trick or Treat, Freak"),
        ...bundle("Stranger Things/Season2/Episode10 - Ten"),
        ...bundle("Stranger Things/Season2/Episode2 - Trick or Treat, Freak"),
        ...bundle("Stranger Things/Season1/Episode1 - The Vanishing of Will Byers"),
        "Stranger Things/Season1/Episode1 - The Vanishing of Will Byers/.DS_Store",
      ]),
    );

    assert.equal(plan.name, "Stranger Things");
    assert.deepEqual(
      plan.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.title]),
      [
        [1, 1, "The Vanishing of Will Byers"],
        [2, 2, "Trick or Treat, Freak"],
        [2, 10, "Ten"],
      ],
    );
    assert.deepEqual(
      plan.episodes[0].folder.files.map((f) => f.relativePath),
      ["master.m3u8", "360p/index.m3u8", "subtitles/English.srt"],
    );
    assert.deepEqual(plan.skipped, []);
  });

  it("names what it leaves out", () => {
    const plan = readSeriesFolder(
      dropped("Show (2016)", [
        ...bundle("Season 1/S01E01"),
        ...bundle("Season 1/Episode 2"),
        "Season 1/Episode 2/.transcode-in-progress.json",
        ...source("Season 1/Episode 3"),
        ...bundle("Season 1/Behind the scenes"),
        ...bundle("copy/Season 1/Episode 1"),
      ]),
    );

    assert.equal(plan.name, "Show");
    assert.equal(plan.year, 2016);
    assert.deepEqual(plan.episodes.map((e) => e.title), ["Episode 1"]);
    assert.deepEqual(plan.skipped.map((s) => s.reason).sort(), ["duplicate", "noNumber", "notTranscoded", "unfinished"]);
  });

  it("finds no episodes in a single movie's bundle", () => {
    assert.deepEqual(readSeriesFolder(dropped("The Great Escape", bundle(".").map((p) => p.slice(2)))).episodes, []);
  });

  it("knows a season folder from a series folder", () => {
    assert.equal(isSeasonFolderName("Season1"), true);
    assert.equal(isSeasonFolderName("S02"), true);
    assert.equal(isSeasonFolderName("Seasons of Love"), false);
  });
});

describe("pickShow", () => {
  const show = (title: string, year: number) => ({ title, originalTitle: null, year });

  it("takes the only show with that name", () => {
    const results = [show("Stranger Things", 2016), show("Stranger Things: Tales", 2025)];
    assert.deepEqual(pickShow(results, "stranger things", null), { kind: "one", show: results[0] });
  });

  it("uses the year between two of the same name, and asks without one", () => {
    const results = [show("The Office", 2001), show("The Office", 2005)];
    assert.deepEqual(pickShow(results, "The Office", 2005), { kind: "one", show: results[1] });
    assert.equal(pickShow(results, "The Office", null).kind, "choose");
  });

  it("asks when no name matches exactly, and gives up when there is nothing", () => {
    assert.equal(pickShow([show("Stranger", 2000)], "Stranger Things", null).kind, "choose");
    assert.equal(pickShow([], "Stranger Things", null).kind, "none");
  });
});

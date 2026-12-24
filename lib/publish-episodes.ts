import { movieService } from "@/services/api/movieService";
import { seriesService } from "@/services/api/seriesService";
import type { Series } from "@/types/series";

/** Publishes episodes one at a time; answers which went through. */
export async function publishEpisodes(ids: readonly string[]) {
  const published: string[] = [];
  for (const id of ids) {
    try {
      await movieService.updateMovie(id, { status: "PUBLISHED" });
      published.push(id);
    } catch {
      // Counted below; the rest still go out.
    }
  }
  return { published, failed: ids.length - published.length };
}

/**
 * "Publish all": every episode that is ready, then the show itself. A show
 * whose ready episodes all failed stays as it was.
 */
export async function publishSeriesWithEpisodes(series: Series) {
  const ready = (await seriesService.getEpisodes(series.id)).filter((e) => e.status === "READY_TO_PUBLISH");
  const { published, failed } = await publishEpisodes(ready.map((e) => e.id));
  const leaveShow = series.status === "PUBLISHED" || (ready.length > 0 && published.length === 0);
  return {
    series: leaveShow ? series : await seriesService.updateStatus(series.id, "PUBLISHED"),
    published,
    failed,
  };
}

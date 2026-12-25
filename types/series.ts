import type { AccessType, Movie } from "./movie";
import type { ActorRef } from "./actor";
import type { AgeRating } from "@/lib/constants/movie-options";

/** Show-level visibility — independent of episode MovieStatus. Users only ever see PUBLISHED series. */
export type SeriesStatus = "DRAFT" | "PUBLISHED" | "UNPUBLISHED";

export interface Series {
  id: string;
  title: string;
  /** The English / default description, and the fallback when there is no Burmese one. Can be "" since a show may have only a Burmese text. */
  description: string;
  /** The Burmese description, typed by staff; null = none. */
  descriptionMm: string | null;
  posterUrl: string | null;
  coverUrl: string | null;
  genre: string;
  language: string;
  /** The series TYPE ("Korean", "English"… — MEDIA_TYPES), null = not set. */
  country: string | null;
  releaseYear: number;
  /** Admin-set 0–10, same meaning as Movie.rating: 0 = not rated. */
  rating: number;
  /** Staff-chosen, same meaning as Movie.ageRating: null = not set. */
  ageRating: AgeRating | null;
  /** One access type for the whole show — episodes are never gated individually. */
  accessType: AccessType;
  status: SeriesStatus;
  categories: { id: string; name: string }[];
  /** Show-level cast — episodes carry their own `Movie.actors` on top of this. Always present, possibly empty. */
  actors: ActorRef[];
  createdAt: string;
  updatedAt: string;
}

/** List rows carry an episode count the detail shape doesn't. */
export interface SeriesListItem extends Series {
  episodeCount: number;
}

/** Seasons aren't rows anywhere — this is just "which season numbers exist, and how full is each." */
export interface SeasonSummary {
  seasonNumber: number;
  episodeCount: number;
}

/** One row in the admin's Series > Ready to Publish table — a Movie (episode) plus its owning series' title. */
export interface AdminEpisode extends Movie {
  seriesTitle: string | null;
}

export interface SeriesFormValues {
  title: string;
  description: string;
  /** The Burmese description; "" clears it (stored as null). Omit to leave it alone. */
  descriptionMm?: string;
  genre: string;
  language: string;
  /** The series TYPE word; "" clears it (stored as null). Omit to leave it alone. */
  country?: string;
  releaseYear: number;
  /** 0–10, one decimal; 0 clears it back to "not rated". */
  rating?: number;
  /** null clears it back to "not set". Omit to leave it alone. */
  ageRating?: AgeRating | null;
  posterUrl?: string;
  coverUrl?: string;
  accessType?: AccessType;
  categoryIds?: string[];
  /**
   * The WHOLE show-level cast: PUT replaces the list, so an edit form must seed
   * it from `series.actors` and echo it back, or saving another field wipes
   * the cast. Omit it to leave the cast untouched.
   */
  actorIds?: string[];
}

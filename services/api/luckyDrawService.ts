import { apiClient } from "./apiClient";
export interface CampaignInput {
  name: string;
  description: string;
  pictureUrl: string;
  startsAt: string;
  endsAt: string;
  price: number;
  first: number;
  last: number;
}
export interface Campaign extends CampaignInput {
  id: string;
  sold: number;
  status: "scheduled" | "active" | "ended" | "announced";
  winner?: { id: string; username: string; displayName: string | null } | null;
  winningNumber: number | null;
  drawnAt: string | null;
  beaconAt: string | null;
  beaconRound: number | null;
  poolHash: string | null;
  randomness: string | null;
}
export interface CampaignListItem extends Campaign {
  revenueKs: number;
  buyers: number;
}
export interface Ownership {
  number: number;
  purchase: {
    createdAt: string;
    user: { id: string; username: string; displayName: string | null };
  };
}
interface Page<T> {
  items: T[];
  more: boolean;
  total: number;
}
const path = "/lottery/admin/lucky-draws";
export const luckyDrawService = {
  list: (page: number) =>
    apiClient.get<Page<CampaignListItem> & { serverTime: string }>(
      path + "?page=" + page,
    ),
  detail: (id: string) =>
    apiClient.get<{ campaign: CampaignListItem; serverTime: string }>(
      path + "/" + encodeURIComponent(id),
    ),
  create: (input: CampaignInput & { id: string }) => apiClient.post<Campaign>(path, input),
  tickets: (id: string, page: number, search: string) =>
    apiClient.get<Page<Ownership>>(
      path +
        "/" +
        id +
        "/tickets?page=" +
        page +
        "&search=" +
        encodeURIComponent(search),
    ),
  winner: (id: string) => apiClient.post<Campaign>(path + "/" + id + "/winner"),
};

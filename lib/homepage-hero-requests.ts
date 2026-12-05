export type HomepageHeroRequestStatus = "pending" | "approved" | "declined";

export type HomepageHeroRequest = {
  id: string;
  user_id: string;
  user_name: string;
  link_url: string;
  status: HomepageHeroRequestStatus;
  slot: number | null;
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};

export type UserHomepageHeroRequest = Pick<
  HomepageHeroRequest,
  "id" | "link_url" | "status" | "slot" | "admin_note" | "created_at" | "decided_at"
>;

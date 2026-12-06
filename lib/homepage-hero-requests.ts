export type HomepageHeroRequestStatus = "pending" | "accepted" | "published" | "declined";

export type HomepageHeroRequest = {
  id: string;
  user_id: string;
  user_name: string;
  link_url: string;
  request_title_en: string | null;
  request_title_fr: string | null;
  request_image_url: string | null;
  status: HomepageHeroRequestStatus;
  slot: number | null;
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};

export type UserHomepageHeroRequest = Pick<
  HomepageHeroRequest,
  "id" | "link_url" | "status" | "slot" | "admin_note" | "created_at" | "decided_at" |
  "request_title_en" | "request_title_fr" | "request_image_url"
>;

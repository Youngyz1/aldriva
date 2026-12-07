import {
  IconBrandFacebook,
  IconBrandInstagram,
  IconBrandLinkedin,
  IconBrandTiktok,
  IconBrandX,
  IconBrandYoutube,
} from "@tabler/icons-react";
import type { BusinessSocialPlatform } from "@/lib/business-profile-details.mjs";

type Props = {
  links: Partial<Record<BusinessSocialPlatform, string>>;
  labels: {
    title: string;
    platforms: Record<BusinessSocialPlatform, string>;
  };
};

const icons = {
  facebook: IconBrandFacebook,
  instagram: IconBrandInstagram,
  x: IconBrandX,
  tiktok: IconBrandTiktok,
  youtube: IconBrandYoutube,
  linkedin: IconBrandLinkedin,
};

export function BusinessProfileSocialLinks({ links, labels }: Props) {
  const available = Object.entries(links) as [BusinessSocialPlatform, string][];
  if (available.length === 0) return null;

  return (
    <section aria-labelledby="business-social-heading" className="border-t border-zinc-200 pt-7">
      <h2 id="business-social-heading" className="text-xl font-bold tracking-tight text-zinc-950">{labels.title}</h2>
      <ul className="mt-4 flex flex-wrap gap-3">
        {available.map(([platform, url]) => {
          const Icon = icons[platform];
          return (
            <li key={platform}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={labels.platforms[platform]}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-zinc-300 text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600 focus-visible:ring-offset-2"
              >
                <Icon aria-hidden="true" className="h-5 w-5" stroke={1.8} />
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

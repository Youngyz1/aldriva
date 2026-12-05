import { getCachedHomepageHeroCards } from "@/lib/homepage-hero-cards";
import { HeroCardRing } from "@/components/homepage/HomepageHero";

export default async function HomepageHeroCards() {
  const cards = await getCachedHomepageHeroCards();
  return <HeroCardRing cards={cards} />;
}

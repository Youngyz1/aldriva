import type { Metadata } from "next";
import { BusinessProfilePage, getBusinessProfileMetadata } from "@/components/businesses/BusinessProfilePage";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return getBusinessProfileMetadata(slug);
}

export default function BusinessDetailPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <BusinessProfilePage params={params} searchParams={searchParams} />;
}

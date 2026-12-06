import type { Metadata } from "next";
import { BusinessProfilePage, getBusinessProfileMetadata } from "@/components/businesses/BusinessProfilePage";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return getBusinessProfileMetadata(slug);
}

export default function BusinessDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  return <BusinessProfilePage params={params} />;
}

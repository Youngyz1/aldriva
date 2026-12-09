import { Suspense } from "react";
import type { Metadata } from "next";
import { BusinessProfilePage, getBusinessProfileMetadata } from "@/components/businesses/BusinessProfilePage";

export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return getBusinessProfileMetadata(slug);
}

function BusinessProfileSkeleton() {
  return (
    <main className="mx-auto max-w-[1080px] animate-pulse px-4 py-8 sm:px-6">
      <div className="h-4 w-36 rounded bg-zinc-200" />
      <div className="mt-6 aspect-[2.4/1] rounded-xl bg-zinc-200" />
      <div className="mt-6 h-10 w-72 rounded bg-zinc-200" />
      <div className="mt-4 h-4 w-full max-w-2xl rounded bg-zinc-100" />
    </main>
  );
}

export default function BusinessDetailPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<BusinessProfileSkeleton />}>
      <BusinessProfilePage params={params} searchParams={searchParams} />
    </Suspense>
  );
}

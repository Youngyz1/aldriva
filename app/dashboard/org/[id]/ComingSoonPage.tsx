import Link from "next/link";
import { IconTools as Construction } from "@tabler/icons-react";

export default function ComingSoonPage({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <div className="flex min-h-[50vh] flex-col items-center justify-center rounded-[22px] border border-dashed border-border bg-card/60 p-8 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-[22px] bg-primary/10">
          <Construction className="h-8 w-8 text-primary" />
        </div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          {description ?? "This module is being built and will be available soon. Stay tuned!"}
        </p>
        <Link
          href=".."
          className="mt-6 rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background transition hover:opacity-90"
        >
          ← Back to Overview
        </Link>
      </div>
    </div>
  );
}

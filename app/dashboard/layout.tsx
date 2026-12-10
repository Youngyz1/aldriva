import { ReactNode, Suspense } from "react";
import DashboardSidebar from "./DashboardSidebar";
import DashboardLayoutClient from "./DashboardLayoutClient";
import { TimezoneSync } from "@/components/dashboard/TimezoneSync";

export default function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <DashboardLayoutClient
      sidebar={
        <Suspense fallback={null}>
          <DashboardSidebar />
        </Suspense>
      }
    >
      <TimezoneSync />
      {children}
    </DashboardLayoutClient>
  );
}
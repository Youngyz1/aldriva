import { redirect } from "next/navigation";
import { getDashboardContext } from "@/lib/dashboard-context";
import { getMyThingsData } from "@/lib/my-things";
import { MyThingsView } from "@/components/dashboard/MyThingsView";
import { createSupabaseServer } from "@/lib/supabase-server";
import { isCashierOnlyPosLanding } from "@/lib/pos/scan-match";

export default async function DashboardPage() {
  const ctx = await getDashboardContext();
  if (!ctx) redirect("/login");

  const { user } = ctx;
  const displayName = (user.user_metadata?.display_name as string | undefined)?.trim() || "User";

  const { sections, hasAny, accountData } = await getMyThingsData(ctx);

  // Staff-only landing: a user with nothing of their own here (no organizer,
  // no business) but an active staff record goes to the right area.
  // Anyone who owns or manages something is never redirected. Uses the
  // caller's own session; staff_members' self-read policy allows this lookup.
  if (!hasAny) {
    const supabase = await createSupabaseServer();
    const { data: staffRows } = await supabase
      .from("staff_members")
      .select("id, business_id")
      .eq("auth_user_id", user.id)
      .eq("status", "active")
      .limit(1);
    const staffRow = staffRows?.[0] as { id?: string; business_id?: string } | undefined;
    const businessId = staffRow?.business_id;
    const staffMemberId = staffRow?.id;
    if (businessId && staffMemberId) {
      // Cashier-only POS landing: sole active role is Cashier and no rental
      // assignment waiting. Otherwise keep the previous landing page.
      let cashierOnly = false;
      try {
        const [{ data: roleRows }, { data: waitingRows }] = await Promise.all([
          supabase
            .from("staff_member_roles")
            .select("is_active, role:staff_roles(name, is_active)")
            .eq("business_id", businessId)
            .eq("staff_member_id", staffMemberId)
            .eq("is_active", true),
          supabase
            .from("staff_assignments")
            .select("id")
            .eq("business_id", businessId)
            .eq("assignee_staff_member_id", staffMemberId)
            .eq("subject_type", "rental_booking")
            .eq("status", "assigned")
            .limit(1),
        ]);
        const activeRoleNames = ((roleRows ?? []) as Array<{ is_active?: boolean; role?: { name?: string; is_active?: boolean } | Array<{ name?: string; is_active?: boolean }> | null }>)
          .flatMap((r) => {
            const role = r.role;
            if (!role) return [] as string[];
            const list = Array.isArray(role) ? role : [role];
            return list
              .filter((x) => x?.is_active !== false)
              .map((x) => x?.name)
              .filter((n): n is string => typeof n === "string" && n.length > 0);
          });
        const hasWaitingRentalAssignment = (waitingRows ?? []).length > 0;
        cashierOnly = isCashierOnlyPosLanding({ activeRoleNames, hasWaitingRentalAssignment });
      } catch {
        cashierOnly = false;
      }
      redirect(
        cashierOnly
          ? `/dashboard/businesses/${businessId}/pos`
          : `/dashboard/businesses/${businessId}/staff`
      );
    } else if (businessId) {
      redirect(`/dashboard/businesses/${businessId}/staff`);
    }
  }

  return (
    <MyThingsView
      displayName={displayName}
      sections={sections}
      hasAny={hasAny}
      accountData={accountData}
    />
  );
}

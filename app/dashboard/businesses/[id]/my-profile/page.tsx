import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { createSupabaseServer } from "@/lib/supabase-server";
import { getCurrentUser } from "@/lib/auth";

type OwnProfileRow = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  status: string;
  employment_type: string | null;
  branch_id: string | null;
};

type BranchRow = { id: string; label: string };
type RoleRow = { role: { name: string } | { name: string }[] | null };

function label(fr: boolean, en: string, frText: string) {
  return fr ? frText : en;
}

export default async function MyProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Server guard: must be an active staff member / organizer for this business.
  const auth = await assertCanAccessBusinessStaffArea(id);
  if (!auth.ok) return notFound();

  const user = await getCurrentUser();
  if (!user) return notFound();

  const supabase = await createSupabaseServer();
  // Own record only; select only fields displayed. RLS (self-read) also limits rows.
  const { data: me } = await supabase
    .from("staff_members")
    .select("id, full_name, email, phone, status, employment_type, branch_id")
    .eq("business_id", id)
    .eq("auth_user_id", user.id)
    .eq("status", "active")
    .maybeSingle<OwnProfileRow>();

  const locale = await getLocale();
  const fr = locale === "fr";

  if (!me) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold tracking-tight text-zinc-900">{label(fr, "My profile", "Mon profil")}</h1>
        <p className="text-sm text-zinc-500">{label(fr, "No staff profile found for your account.", "Aucun profil de personnel trouvé pour votre compte.")}</p>
      </div>
    );
  }

  // Branch label (public-readable) and role names (own-row RLS allows staff_member_roles select).
  const [{ data: branch }, { data: roleRows }] = await Promise.all([
    me.branch_id
      ? supabase.from("business_branches").select("id, label").eq("id", me.branch_id).maybeSingle<BranchRow>()
      : Promise.resolve({ data: null as BranchRow | null }),
    supabase
      .from("staff_member_roles")
      .select("role:staff_roles(name)")
      .eq("business_id", id)
      .eq("staff_member_id", me.id)
      .eq("is_active", true),
  ]);

  const roleNames = ((roleRows ?? []) as unknown as RoleRow[])
    .map((r) => {
      const role = r.role;
      if (!role) return null;
      if (Array.isArray(role)) return role[0]?.name ?? null;
      return role.name ?? null;
    })
    .filter((n): n is string => typeof n === "string" && n.length > 0);

  const statusLabel = (() => {
    if (me.status === "active") return label(fr, "Active", "Actif");
    if (me.status === "suspended") return label(fr, "Suspended", "Suspendu");
    if (me.status === "deactivated") return label(fr, "Deactivated", "Désactivé");
    return me.status;
  })();

  const employmentLabel = (() => {
    const v = me.employment_type ?? "";
    const map: Record<string, [string, string]> = {
      full_time: ["Full time", "Temps plein"],
      part_time: ["Part time", "Temps partiel"],
      contract: ["Contract", "Contrat"],
      seasonal: ["Seasonal", "Saisonnier"],
      volunteer: ["Volunteer", "Bénévole"],
    };
    const m = map[v];
    return m ? label(fr, m[0], m[1]) : (v || "-");
  })();

  const fields: Array<{ label: string; value: string }> = [
    { label: label(fr, "Name", "Nom"), value: me.full_name || "-" },
    { label: label(fr, "Email", "Courriel"), value: me.email || "-" },
    { label: label(fr, "Phone", "Téléphone"), value: me.phone || "-" },
    { label: label(fr, "Status", "Statut"), value: statusLabel },
    { label: label(fr, "Employment type", "Type d'emploi"), value: employmentLabel },
    { label: label(fr, "Branch", "Succursale"), value: branch?.label || label(fr, "Unassigned", "Non assigné") },
    { label: label(fr, "Roles", "Rôles"), value: roleNames.length > 0 ? roleNames.join(", ") : label(fr, "No role", "Aucun rôle") },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-zinc-900">{label(fr, "My profile", "Mon profil")}</h1>
        <p className="mt-1 text-sm text-zinc-500">{label(fr, "Your own staff record (read-only).", "Votre fiche de personnel (lecture seule).")}</p>
      </div>
      <dl className="divide-y divide-zinc-200 border-y border-zinc-200">
        {fields.map((f) => (
          <div key={f.label} className="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
            <dt className="text-sm font-medium text-zinc-500">{f.label}</dt>
            <dd className="text-sm text-zinc-900 sm:col-span-2 break-words">{f.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

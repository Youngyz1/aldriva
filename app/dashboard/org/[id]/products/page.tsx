import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { IconPackage as Package, IconPlus as Plus, IconTicket } from "@tabler/icons-react";
import { checkTenantAccess } from "@/lib/entity-auth";
import { listStorePromoCodes } from "@/lib/actions/promo-codes";
import { PromoCodesManager } from "@/components/dashboard/store/PromoCodesManager";
import { OrgSalesTabs } from "@/components/dashboard/OrgSalesTabs";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { cookies } from "next/headers";

export default async function OrgProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab = "products" } = (await searchParams) ?? {};
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const supabase = createSupabaseAdmin();

  // Products are owned by user_id, so we need to resolve user_id from org id
  const { data: org } = await supabase
    .from("organizers")
    .select("user_id")
    .eq("id", id)
    .maybeSingle();

  // Defense-in-depth: verify tenant access
  const access = await checkTenantAccess(user.id, id, [
    "owner",
    "admin",
    "manager",
    "editor",
    "finance",
  ]);
  const isPlatformAdmin = await isAdmin();

  if ((!org || org.user_id !== user.id) && !access.hasAccess && !isPlatformAdmin) {
    redirect("/dashboard");
  }

  const canManage =
    isPlatformAdmin || (access.role ? ["owner", "admin", "manager"].includes(access.role) : org?.user_id === user.id);

  const { data: products } = org
    ? await supabase
        .from("products")
        .select("id, name, slug, status, price_type, stock_quantity, created_at")
        .eq("owner_id", org.user_id)
        .order("created_at", { ascending: false })
    : { data: [] };

  // Fetch website metadata for default currency
  const { data: website } = await supabase
    .from("tenant_websites")
    .select("metadata")
    .eq("tenant_id", id)
    .maybeSingle();

  const metadata = (website?.metadata ?? {}) as Record<string, any>;
  const currency: string = metadata.storefront?.currency ?? "USD";

  // If promo tab is selected, load promo codes
  let promoCodes: any[] = [];
  if (tab === "promos") {
    const promoRes = await listStorePromoCodes(id);
    if (promoRes.success && promoRes.data) {
      promoCodes = promoRes.data;
    }
  }

  const isPromosTab = tab === "promos";
  let showPos = false;
  let showInventory = false;
  try {
    const { data: businesses } = await supabase
      .from("businesses")
      .select("id, name, slug, status, industry, category, business_type, offerings, logo, country, created_at")
      .eq("organizer_id", id);
    const eligible = (businesses ?? []).filter(isOrganizerDashboardBusiness);
    const cookieStore = await cookies();
    const activeBusiness = resolveActiveBusiness(eligible, {
      cookieBusinessId: cookieStore.get(getActiveBusinessCookieName(id))?.value ?? null,
    });
    if (activeBusiness) {
      showInventory = true;
      const posAccess = await getPosAccess(activeBusiness.id);
      showPos = posAccess.canView;
    }
  } catch {}

  return (
    <div className="w-full space-y-6">
      <OrgSalesTabs organizerId={id} showShop showPos={showPos} showInventory={showInventory} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Store Management</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            {isPromosTab ? "Store Promo Codes" : "Products"}
          </h1>
        </div>
        {!isPromosTab && canManage && (
          <Link
            href="/dashboard/products/new"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" /> New Product
          </Link>
        )}
      </div>

      {/* Tabs navigation */}
      <div className="flex gap-2 border-b border-border pb-3">
        <Link
          href={`/dashboard/org/${id}/products`}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${
            !isPromosTab
              ? "bg-foreground text-background"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          <Package className="h-4 w-4" />
          <span>Products</span>
          {(products ?? []).length > 0 && (
            <span className="rounded-full bg-background/20 px-2 py-0.5 text-xs font-semibold">
              {(products ?? []).length}
            </span>
          )}
        </Link>
        <Link
          href={`/dashboard/org/${id}/products?tab=promos`}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${
            isPromosTab
              ? "bg-foreground text-background"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          <IconTicket className="h-4 w-4" />
          <span>Promo Codes</span>
        </Link>
      </div>

      {/* Tab content */}
      {isPromosTab ? (
        <PromoCodesManager
          organizerId={id}
          initialCodes={promoCodes}
          canManage={canManage}
          currency={currency}
        />
      ) : (products ?? []).length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-border bg-card/60 flex flex-col items-center justify-center py-14 text-center">
          <Package className="mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-semibold text-foreground">No products yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Add merchandise, digital goods, or subscriptions.</p>
          {canManage && (
            <Link
              href="/dashboard/products/new"
              className="mt-4 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Add Product
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[22px] border border-border bg-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Product
                </th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Type
                </th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Stock
                </th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Status
                </th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(products ?? []).map((p) => (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="px-5 py-4 font-semibold text-foreground">{p.name}</td>
                  <td className="px-5 py-4 capitalize text-muted-foreground">
                    {p.price_type?.replace("_", " ")}
                  </td>
                  <td className="px-5 py-4 text-muted-foreground tabular-nums">
                    {p.stock_quantity === null ? "Unlimited" : p.stock_quantity}
                  </td>
                  <td className="px-5 py-4">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        p.status === "active"
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : p.status === "out_of_stock"
                          ? "bg-yellow-100 text-yellow-700 dark:bg-yellow-950/60 dark:text-yellow-300"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <Link
                      href={`/dashboard/products/${p.id}/edit`}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

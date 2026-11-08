/**
 * components/dashboard/overview/modules/ProductsSection.tsx
 *
 * Real tenant-scoped Products operational section.
 */

import React from "react";
import Link from "next/link";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { StatCard } from "../StatCard";
import { EmptyState } from "../EmptyState";
import {
  IconShoppingBag as ShoppingBag,
  IconArrowRight as ArrowRight,
  IconPlus as Plus,
} from "@tabler/icons-react";

export interface ProductsSectionProps {
  organizerId: string;
  canManage?: boolean;
}

export async function ProductsSection({
  organizerId,
  canManage = true,
}: ProductsSectionProps) {
  const supabase = createSupabaseAdmin();

  let productCount = 0;
  try {
    const { count, error } = await supabase
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("organizer_id", organizerId);

    if (!error && count !== null) {
      productCount = count;
    }
  } catch (err) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[ProductsSection] query error:", err);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand-700" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-900">
            Products & Inventory
          </h2>
        </div>
        {canManage && (
          <Link
            href={`/dashboard/org/${organizerId}/products`}
            className="inline-flex min-h-[36px] items-center gap-1 text-xs font-bold text-brand-700 hover:text-brand-800"
          >
            <span>Manage products</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatCard
          label="Active Products"
          value={productCount}
          format="count"
          href={`/dashboard/org/${organizerId}/products`}
        />
        <StatCard
          label="Catalog Status"
          value={productCount > 0 ? 100 : 0}
          format="percent"
          hint={productCount > 0 ? "Ready for sales" : "No items yet"}
        />
      </div>

      {productCount === 0 && (
        <EmptyState
          variant="section"
          title="No products in your catalog"
          description="Create digital or physical products to sell through your website."
          action={
            canManage
              ? {
                  label: "+ Add Product",
                  href: `/dashboard/org/${organizerId}/products/new`,
                }
              : undefined
          }
          icon={ShoppingBag}
        />
      )}
    </div>
  );
}

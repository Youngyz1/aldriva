import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addCurrencyAmount,
  createEmptyDailySeries,
  fetchAllRows,
  getDateKeyInTimezone,
  mergeCurrencyComparisons,
  minorToMajorAmount,
  type AnalyticsDateWindows,
} from "./shared";
import type {
  CommerceAnalyticsData,
  LowStockItem,
  RankedMetricItem,
} from "./types";

interface ProductRow {
  id: string;
  name: string;
}

interface ProductOrderRow {
  id: string;
  product_id: string;
  product_name: string | null;
  quantity: number | null;
  total_amount: number | string | null;
  currency: string | null;
  status: string | null;
  created_at: string;
}

interface PosSaleRow {
  id: string;
  status: string | null;
  currency: string | null;
  total_minor: number | string | null;
  sold_at: string | null;
  created_at: string;
}

interface PosSaleItemRow {
  sale_id: string;
  source_id: string | null;
  name_snapshot: string;
  quantity: number | string | null;
  line_total_minor: number | string | null;
}

interface InventoryItemRow {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  min_stock: number | string | null;
}

interface InventoryBalanceRow {
  item_id: string;
  on_hand: number | string | null;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function loadCommerceAnalytics(
  admin: SupabaseClient,
  params: {
    businessId: string;
    organizerUserId: string | null;
    includeShop: boolean;
    includePos: boolean;
    includeInventory: boolean;
    windows: AnalyticsDateWindows;
    locale: string;
  }
): Promise<CommerceAnalyticsData | undefined> {
  const {
    businessId,
    organizerUserId,
    includeShop,
    includePos,
    includeInventory,
    windows,
    locale,
  } = params;

  if (!includeShop && !includePos && !includeInventory) return undefined;

  const dailySeries = createEmptyDailySeries(windows.currentDateKeys, locale);
  const dailyByKey = new Map(dailySeries.map((d) => [d.dateKey, d]));

  const currentFromMs = windows.currentFrom.getTime();
  const currentToMs = windows.currentTo.getTime();
  const previousFromMs = windows.previousFrom.getTime();

  // ── 1. Shop (products + product_orders) ──────────────────────────────────
  const shopCurrentSales: Record<string, number> = {};
  const shopPreviousSales: Record<string, number> = {};
  let shopPaidOrdersCount = 0;
  let previousShopPaidOrdersCount = 0;
  const shopProductStats = new Map<
    string,
    { id: string; name: string; count: number; amountsByCurrency: Record<string, number> }
  >();
  let hasShopData = false;

  if (includeShop && organizerUserId) {
    const products = await fetchAllRows<ProductRow>((from, to) =>
      admin
        .from("products")
        .select("id, name")
        .eq("owner_id", organizerUserId)
        .order("created_at", { ascending: false })
        .range(from, to)
    );

    if (products.length > 0) {
      hasShopData = true;
      const productNameById = new Map(products.map((p) => [p.id, p.name]));
      const productChunks = chunkArray(
        products.map((p) => p.id),
        200
      );

      for (const chunk of productChunks) {
        const orderRows = await fetchAllRows<ProductOrderRow>((from, to) =>
          admin
            .from("product_orders")
            .select(
              "id, product_id, product_name, quantity, total_amount, currency, status, created_at"
            )
            .in("product_id", chunk)
            .in("status", ["paid", "shipped", "completed"])
            .gte("created_at", windows.previousFromIso)
            .lte("created_at", windows.currentToIso)
            .order("created_at", { ascending: true })
            .range(from, to)
        );

        for (const row of orderRows) {
          const createdMs = Date.parse(row.created_at);
          if (!Number.isFinite(createdMs)) continue;
          const amount = Number(row.total_amount ?? 0);
          const qty = Math.max(1, Number(row.quantity ?? 1));
          const currency = (row.currency || "USD").trim().toUpperCase() || "USD";

          if (createdMs >= currentFromMs && createdMs <= currentToMs) {
            shopPaidOrdersCount += 1;
            if (Number.isFinite(amount)) {
              addCurrencyAmount(shopCurrentSales, currency, amount);
            }
            const dateKey = getDateKeyInTimezone(row.created_at, windows.timezone);
            const dayBucket = dailyByKey.get(dateKey);
            if (dayBucket) {
              dayBucket.count += 1;
              if (Number.isFinite(amount)) {
                addCurrencyAmount(dayBucket.amountsByCurrency, currency, amount);
              }
            }

            const prodName =
              (row.product_name && row.product_name.trim()) ||
              productNameById.get(row.product_id) ||
              "Product";
            const existing = shopProductStats.get(row.product_id) ?? {
              id: row.product_id,
              name: prodName,
              count: 0,
              amountsByCurrency: {},
            };
            existing.count += qty;
            if (Number.isFinite(amount)) {
              addCurrencyAmount(existing.amountsByCurrency, currency, amount);
            }
            shopProductStats.set(row.product_id, existing);
          } else if (createdMs >= previousFromMs && createdMs < currentFromMs) {
            previousShopPaidOrdersCount += 1;
            if (Number.isFinite(amount)) {
              addCurrencyAmount(shopPreviousSales, currency, amount);
            }
          }
        }
      }
    }
  }

  // ── 2. POS (pos_sales + pos_sale_items) ──────────────────────────────────
  const posCurrentSales: Record<string, number> = {};
  const posPreviousSales: Record<string, number> = {};
  let posCompletedCount = 0;
  let previousPosCompletedCount = 0;
  let posPartiallyRefundedCount = 0;
  let posRefundsTableAvailable = false;
  const currentCompletedSaleIds: Array<{ id: string; currency: string }> = [];
  const posItemStats = new Map<
    string,
    { id: string; name: string; count: number; amountsByCurrency: Record<string, number> }
  >();
  let hasPosData = false;

  if (includePos) {
    const posRows = await fetchAllRows<PosSaleRow>((from, to) =>
      admin
        .from("pos_sales")
        .select("id, status, currency, total_minor, sold_at, created_at")
        .eq("business_id", businessId)
        .in("status", ["completed", "partially_refunded"])
        .gte("sold_at", windows.previousFromIso)
        .lte("sold_at", windows.currentToIso)
        .order("sold_at", { ascending: true })
        .range(from, to)
    );

    if (posRows.length > 0) {
      hasPosData = true;
    }

    // Subtract exact refund amounts from pos_refunds (migration 322) when available
    const refundedMinorBySaleId = new Map<string, number>();
    const partialSaleIds = posRows
      .filter((r) => r.status === "partially_refunded")
      .map((r) => r.id)
      .filter(Boolean);
    if (partialSaleIds.length > 0) {
      for (const chunk of chunkArray(partialSaleIds, 200)) {
        const { data: refundRows, error: refundErr } = await admin
          .from("pos_refunds")
          .select("sale_id, amount_minor")
          .in("sale_id", chunk);
        if (refundErr) {
          posRefundsTableAvailable = false;
          break;
        }
        posRefundsTableAvailable = true;
        for (const rf of (refundRows ?? []) as Array<{
          sale_id: string;
          amount_minor: number | string | null;
        }>) {
          const minor = Number(rf.amount_minor ?? 0);
          if (Number.isFinite(minor) && minor > 0) {
            refundedMinorBySaleId.set(
              rf.sale_id,
              (refundedMinorBySaleId.get(rf.sale_id) ?? 0) + minor
            );
          }
        }
      }
    }

    for (const row of posRows) {
      const ts = row.sold_at || row.created_at;
      const soldMs = Date.parse(ts);
      if (!Number.isFinite(soldMs)) continue;
      const currency = (row.currency || "USD").trim().toUpperCase() || "USD";
      const grossMinor = Number(row.total_minor ?? 0);
      const refundMinor =
        row.status === "partially_refunded" && posRefundsTableAvailable
          ? refundedMinorBySaleId.get(row.id) ?? 0
          : 0;
      const netMinor = Math.max(0, grossMinor - refundMinor);
      const amount = minorToMajorAmount(netMinor, currency);

      if (soldMs >= currentFromMs && soldMs <= currentToMs) {
        posCompletedCount += 1;
        if (row.status === "partially_refunded") {
          posPartiallyRefundedCount += 1;
        }
        currentCompletedSaleIds.push({ id: row.id, currency });
        addCurrencyAmount(posCurrentSales, currency, amount);

        const dateKey = getDateKeyInTimezone(ts, windows.timezone);
        const dayBucket = dailyByKey.get(dateKey);
        if (dayBucket) {
          dayBucket.count += 1;
          addCurrencyAmount(dayBucket.amountsByCurrency, currency, amount);
        }
      } else if (soldMs >= previousFromMs && soldMs < currentFromMs) {
        previousPosCompletedCount += 1;
        addCurrencyAmount(posPreviousSales, currency, amount);
      }
    }

    if (currentCompletedSaleIds.length > 0) {
      const currencyBySaleId = new Map(
        currentCompletedSaleIds.map((s) => [s.id, s.currency])
      );
      const saleChunks = chunkArray(
        currentCompletedSaleIds.map((s) => s.id),
        200
      );

      for (const chunk of saleChunks) {
        const itemRows = await fetchAllRows<PosSaleItemRow>((from, to) =>
          admin
            .from("pos_sale_items")
            .select("sale_id, source_id, name_snapshot, quantity, line_total_minor")
            .eq("business_id", businessId)
            .in("sale_id", chunk)
            .order("sale_id", { ascending: true })
            .range(from, to)
        );

        for (const item of itemRows) {
          const currency = currencyBySaleId.get(item.sale_id) ?? "USD";
          const qty = Number(item.quantity ?? 0);
          const lineAmount = minorToMajorAmount(item.line_total_minor, currency);
          const key = item.source_id || item.name_snapshot.toLowerCase();

          const existing = posItemStats.get(key) ?? {
            id: key,
            name: item.name_snapshot,
            count: 0,
            amountsByCurrency: {},
          };
          existing.count += Number.isFinite(qty) && qty > 0 ? qty : 0;
          addCurrencyAmount(existing.amountsByCurrency, currency, lineAmount);
          posItemStats.set(key, existing);
        }
      }
    }
  }

  // ── 3. Inventory (inventory_items + inventory_balances) ──────────────────
  let inventoryTrackedCount = 0;
  let lowStockItems: LowStockItem[] = [];
  let hasInventoryData = false;

  if (includeInventory) {
    const items = await fetchAllRows<InventoryItemRow>((from, to) =>
      admin
        .from("inventory_items")
        .select("id, name, sku, unit, min_stock")
        .eq("business_id", businessId)
        .eq("is_active", true)
        .order("name", { ascending: true })
        .range(from, to)
    );

    if (items.length > 0) {
      hasInventoryData = true;
      inventoryTrackedCount = items.length;

      const balances = await fetchAllRows<InventoryBalanceRow>((from, to) =>
        admin
          .from("inventory_balances")
          .select("item_id, on_hand")
          .eq("business_id", businessId)
          .order("item_id", { ascending: true })
          .range(from, to)
      );

      const onHandByItem = new Map<string, number>();
      for (const b of balances) {
        const qty = Number(b.on_hand ?? 0);
        if (!Number.isFinite(qty)) continue;
        onHandByItem.set(b.item_id, (onHandByItem.get(b.item_id) ?? 0) + qty);
      }

      const flagged: LowStockItem[] = [];
      for (const item of items) {
        const minStock = Number(item.min_stock ?? 0);
        if (!Number.isFinite(minStock) || minStock <= 0) continue;
        const onHand = onHandByItem.get(item.id) ?? 0;
        if (onHand <= minStock) {
          flagged.push({
            id: item.id,
            name: item.name,
            sku: item.sku,
            onHand: Math.round(onHand * 1000) / 1000,
            minStock: Math.round(minStock * 1000) / 1000,
            unit: item.unit,
          });
        }
      }

      lowStockItems = flagged.sort((a, b) => a.onHand - b.onHand).slice(0, 12);
    }
  }

  if (!hasShopData && !hasPosData && !hasInventoryData) {
    return undefined;
  }

  const shopBestProducts: RankedMetricItem[] = Array.from(shopProductStats.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const posBestItems: RankedMetricItem[] = Array.from(posItemStats.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    hasShop: hasShopData,
    hasPos: hasPosData || includePos,
    hasInventory: hasInventoryData,
    shopSalesByCurrency: mergeCurrencyComparisons(shopCurrentSales, shopPreviousSales),
    shopPaidOrdersCount,
    previousShopPaidOrdersCount,
    shopBestProducts,
    posSalesByCurrency: mergeCurrencyComparisons(posCurrentSales, posPreviousSales),
    posCompletedCount,
    previousPosCompletedCount,
    posPartiallyRefundedCount,
    posRefundsTableAvailable,
    posBestItems,
    dailySeries,
    inventoryTrackedCount,
    lowStockItems,
  };
}

"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listPosCatalog } from "@/lib/actions/pos-catalog";
import type { PosCatalog, PosCatalogItem } from "@/lib/pos/types";
import { mergeCatalogPage } from "@/lib/pos/catalog-list";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { compareQuantityToStock } from "@/lib/pos/cart-math";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { MAX_CART_LINES } from "@/lib/pos/cart";
import { resolveScanMatch } from "@/lib/pos/scan-match";

type Props = {
  businessId: string;
  registerId: string;
  currency: string;
  initialCatalog: PosCatalog;
  cartLineCount: number;
  onAddItem: (item: PosCatalogItem) => void;
  refreshToken: number;
  locked: boolean;
};

export function PosCatalogPanel({
  businessId,
  registerId,
  currency,
  initialCatalog,
  cartLineCount,
  onAddItem,
  refreshToken,
  locked,
}: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [items, setItems] = useState<PosCatalogItem[]>(initialCatalog.items);
  const [hasMore, setHasMore] = useState(initialCatalog.hasMore);
  const [locationActive, setLocationActive] = useState(initialCatalog.locationActive);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const lastFetchedQueryRef = useRef<string>("");
  const lastRefreshTokenRef = useRef(refreshToken);
  const [isPending, startTransition] = useTransition();

  const [scanCode, setScanCode] = useState("");
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const scanQueueRef = useRef(0);
  const [scanBusy, setScanBusy] = useState(false);
  const locale = useLocale();
  const fr = locale === "fr";

  async function handleScanSubmit() {
    const code = scanCode.trim();
    if (!code || locked) return;
    // Clear immediately so fast repeated scans are not lost.
    setScanCode("");
    setScanMessage(null);
    scanQueueRef.current += 1;
    setScanBusy(true);
    try {
      const res = await listPosCatalog({ businessId, registerId, query: code, limit: 50, offset: 0 });
      if (!res.success) {
        setScanMessage(fr ? "Impossible de vérifier le code. Réessayez." : "Could not check the code. Try again.");
        return;
      }
      const match = resolveScanMatch(res.data.items, code);
      if (match.kind === "exact") {
        onAddItem(match.item);
        setScanMessage(null);
      } else if (match.kind === "none") {
        setScanMessage(fr ? `Aucune correspondance pour « ${code} ».` : `No match for "${code}".`);
      } else {
        setScanMessage(fr ? `Plusieurs correspondances pour « ${code} ».` : `Several matches for "${code}".`);
      }
    } catch {
      setScanMessage(fr ? "Impossible de vérifier le code. Réessayez." : "Could not check the code. Try again.");
    } finally {
      scanQueueRef.current -= 1;
      if (scanQueueRef.current <= 0) {
        scanQueueRef.current = 0;
        setScanBusy(false);
      }
    }
  }

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 300);
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    if (debouncedQuery === lastFetchedQueryRef.current) return;
    const seq = ++requestSeq.current;
    lastFetchedQueryRef.current = debouncedQuery;
    setLoading(true);
    setLoadingMore(false);
    setErrorKey(null);
    startTransition(() => {
      void (async () => {
        try {
          const res = await listPosCatalog({
            businessId,
            registerId,
            query: debouncedQuery || null,
            limit: 50,
            offset: 0,
          });
          if (seq !== requestSeq.current) return;
          if (!res.success) {
            setErrorKey(toPosErrorMessageKey(res.messageKey));
            setItems([]);
            setHasMore(false);
            return;
          }
          setItems(res.data.items);
          setHasMore(res.data.hasMore);
          setLocationActive(res.data.locationActive);
        } catch {
          if (seq !== requestSeq.current) return;
          setErrorKey(toPosErrorMessageKey("generic_error"));
          setItems([]);
          setHasMore(false);
        } finally {
          if (seq === requestSeq.current) setLoading(false);
        }
      })();
    });
  }, [businessId, registerId, debouncedQuery]);

  useEffect(() => {
    if (refreshToken === lastRefreshTokenRef.current) return;
    lastRefreshTokenRef.current = refreshToken;
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadingMore(false);
    setErrorKey(null);
    startTransition(() => {
      void (async () => {
        try {
          const res = await listPosCatalog({
            businessId,
            registerId,
            query: debouncedQuery || null,
            limit: 50,
            offset: 0,
          });
          if (seq !== requestSeq.current) return;
          if (!res.success) {
            setErrorKey(toPosErrorMessageKey(res.messageKey));
            return;
          }
          setItems(res.data.items);
          setHasMore(res.data.hasMore);
          setLocationActive(res.data.locationActive);
        } catch {
          if (seq !== requestSeq.current) return;
          setErrorKey(toPosErrorMessageKey("generic_error"));
        } finally {
          if (seq === requestSeq.current) setLoading(false);
        }
      })();
    });
  }, [refreshToken, businessId, registerId, debouncedQuery]);

  function onLoadMore() {
    const seq = ++requestSeq.current;
    setLoadingMore(true);
    setLoading(false);
    setErrorKey(null);
    startTransition(() => {
      void (async () => {
        try {
          const res = await listPosCatalog({
            businessId,
            registerId,
            query: debouncedQuery || null,
            limit: 50,
            offset: items.length,
          });
          if (seq !== requestSeq.current) return;
          if (!res.success) {
            setErrorKey(toPosErrorMessageKey(res.messageKey));
            return;
          }
          setItems((prev) => mergeCatalogPage(prev, res.data.items));
          setHasMore(res.data.hasMore);
          setLocationActive(res.data.locationActive);
        } catch {
          if (seq !== requestSeq.current) return;
          setErrorKey(toPosErrorMessageKey("generic_error"));
        } finally {
          if (seq === requestSeq.current) setLoadingMore(false);
        }
      })();
    });
  }

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-900">{t("catalogTitle")}</h2>
        <Label htmlFor="pos-barcode-scan">{fr ? "Code-barres / UGS" : "Barcode / SKU"}</Label>
        <Input
          id="pos-barcode-scan"
          value={scanCode}
          onChange={(e) => { setScanCode(e.target.value); setScanMessage(null); }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void handleScanSubmit();
            }
          }}
          maxLength={100}
          autoComplete="off"
          className="h-12"
          placeholder={fr ? "Scanner ou saisir, puis Entrée" : "Scan or type, then press Enter"}
          disabled={locked}
          inputMode="text"
        />
        {scanBusy ? <p className="text-xs text-zinc-500">{fr ? "Vérification..." : "Checking..."}</p> : null}
        {scanMessage ? <p className="text-sm text-amber-700" role="status">{scanMessage}</p> : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="pos-catalog-search">{t("catalogSearchLabel")}</Label>
        <Input
          id="pos-catalog-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={100}
          autoComplete="off"
          className="h-12"
          placeholder={t("catalogSearchPlaceholder")}
        />
      </div>

      {!locationActive ? (
        <p className="text-sm text-amber-700" role="status">
          {t("catalogLocationInactive")}
        </p>
      ) : null}

      {errorKey ? <p className="text-sm text-red-600" role="alert">{te(errorKey as any)}</p> : null}
      {loading || isPending ? <p className="text-sm text-zinc-500">{t("catalogLoading")}</p> : null}

      {!loading && items.length === 0 && !errorKey ? (
        <p className="text-sm text-zinc-500">{t("catalogEmpty")}</p>
      ) : null}

      <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
        {items.map((item) => {
          const priceText = item.priceOk && item.priceMinor !== null
            ? formatMinorForDisplay(item.priceMinor, currency)
            : null;
          const outOfStock = compareQuantityToStock("1", item.onHand) === "short";
          const noPrice = !item.priceOk || item.priceMinor === null || priceText === null;
          const addDisabled = noPrice || cartLineCount >= MAX_CART_LINES || locked;
          return (
            <li key={item.itemId} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-zinc-900">{item.name}</p>
                <p className="text-xs text-zinc-500">
                  {[item.sku, item.barcode].filter(Boolean).join(" · ") || "—"}
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600">
                  <span>{t("catalogOnHand", { onHand: item.onHand })}</span>
                  {outOfStock ? <span className="text-amber-700">{t("catalogOutOfStock")}</span> : null}
                </div>
              </div>
              <div className="flex items-center gap-3 sm:shrink-0">
                <div className="text-sm text-zinc-900">
                  {noPrice ? <span className="text-zinc-500">{t("catalogNoPrice")}</span> : priceText}
                </div>
                <Button
                  type="button"
                  className="h-12 min-w-24"
                  onClick={() => onAddItem(item)}
                  disabled={addDisabled}
                >
                  {t("catalogAdd")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {hasMore ? (
        <Button type="button" variant="outline" className="h-12 w-full sm:w-auto" onClick={onLoadMore} disabled={loadingMore || isPending}>
          {loadingMore ? t("catalogLoading") : t("catalogLoadMore")}
        </Button>
      ) : null}
    </section>
  );
}

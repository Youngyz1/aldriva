"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ensurePosCashierRole } from "@/lib/actions/pos-roles";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";

type Props = {
  businessId: string;
  staffHref: string;
};

type ResultState = {
  created: boolean;
  roleActive: boolean;
  keysAdded: string[];
  extraKeys: string[];
};

export function EnsureCashierRoleButton({ businessId, staffHref }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);

  function onClick() {
    setError(null);
    setResult(null);
    startTransition(async () => {
      try {
        const res = await ensurePosCashierRole(businessId);
        if (!res.success) {
          setError(te(toPosErrorMessageKey(res.messageKey) as any));
          return;
        }
        setResult({
          created: res.data.created,
          roleActive: res.data.roleActive,
          keysAdded: res.data.keysAdded,
          extraKeys: res.data.extraKeys,
        });
      } catch {
        setError(te(toPosErrorMessageKey("generic_error") as any));
      }
    });
  }

  let successMessage: string | null = null;
  if (result) {
    if (result.created) {
      successMessage = t("cashierRoleCreated");
    } else if (result.keysAdded.length === 0) {
      successMessage = t("cashierRoleAlreadySetUp");
    } else {
      successMessage = t("cashierRoleUpdated");
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" className="h-12 w-full sm:w-auto" disabled={isPending} onClick={onClick}>
        {isPending ? t("ensuringCashierRole") : t("ensureCashierRole")}
      </Button>

      <p className="text-xs text-zinc-500">
        {t("cashierRoleAssignHelp")}{" "}
        <Link href={staffHref} className="font-semibold text-zinc-700 underline underline-offset-2">
          {t("cashierRoleStaffPageLink")}
        </Link>
      </p>

      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}

      {successMessage ? <p className="text-sm text-green-700">{successMessage}</p> : null}

      {result && !result.roleActive ? (
        <p className="text-sm text-amber-700" role="alert">
          {t("cashierRoleInactiveWarning")}
        </p>
      ) : null}

      {result && result.extraKeys.length > 0 ? (
        <p className="text-sm text-amber-700" role="alert">
          {t("cashierRoleExtraPermissions", { keys: result.extraKeys.join(", ") })}
        </p>
      ) : null}
    </div>
  );
}

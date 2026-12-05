"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { createPosRegister } from "@/lib/actions/pos-registers";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { getRegisterBranchRule } from "@/lib/pos/register-branch-rule";
import type { PosRegisterFormOptions } from "@/lib/pos/types";

type Props = {
  businessId: string;
  options: PosRegisterFormOptions;
};

export function CreateRegisterForm({ businessId, options }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [defaultLocationId, setDefaultLocationId] = useState(() => {
    const def = options.locations.find((l) => l.isDefault);
    return def?.id ?? options.locations[0]?.id ?? "";
  });
  const [branchId, setBranchId] = useState(() => {
    const def = options.locations.find((l) => l.isDefault) ?? options.locations[0] ?? null;
    return getRegisterBranchRule(def, options.branches).forcedBranchId;
  });
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState(false);

  if (options.locations.length === 0) {
    return (
      <div className="space-y-2">
        <h3 className="text-base font-semibold text-zinc-900">{t("createRegisterTitle")}</h3>
        <p className="text-sm text-zinc-600">{t("registerNoLocations")}</p>
      </div>
    );
  }

  const selectedLocation = options.locations.find((l) => l.id === defaultLocationId) ?? null;
  const branchRule = getRegisterBranchRule(selectedLocation, options.branches);
  const effectiveBranchId = branchRule.disabled
    ? ""
    : (branchId === "" || branchRule.allowedBranchIds.includes(branchId))
      ? branchId
      : branchRule.forcedBranchId;
  const visibleBranches = branchRule.allowedBranchIds.length === 0
    ? []
    : options.branches.filter((b) => branchRule.allowedBranchIds.includes(b.id));

  function onLocationChange(nextLocationId: string) {
    setDefaultLocationId(nextLocationId);
    const nextLocation = options.locations.find((l) => l.id === nextLocationId) ?? null;
    setBranchId(getRegisterBranchRule(nextLocation, options.branches).forcedBranchId);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(false);

    if (!defaultLocationId) {
      setError(t("registerNoLocations"));
      return;
    }

    startTransition(async () => {
      try {
        const result = await createPosRegister({
          businessId,
          branchId: effectiveBranchId || null,
          defaultLocationId,
          code,
          name,
        });
        if (!result.success) {
          setError(te(toPosErrorMessageKey(result.messageKey) as any));
          return;
        }
        setCode("");
        setName("");
        const def = options.locations.find((l) => l.isDefault) ?? options.locations[0] ?? null;
        const nextDefaultId = def?.id ?? options.locations[0]?.id ?? "";
        setDefaultLocationId(nextDefaultId);
        const nextLoc = options.locations.find((l) => l.id === nextDefaultId) ?? null;
        setBranchId(getRegisterBranchRule(nextLoc, options.branches).forcedBranchId);
        setCreated(true);
        router.refresh();
      } catch {
        setError(te(toPosErrorMessageKey("generic_error") as any));
        return;
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="max-w-xl space-y-4">
      <div>
        <h3 className="text-base font-semibold text-zinc-900">{t("createRegisterTitle")}</h3>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pos-register-code">{t("registerCodeLabel")}</Label>
        <Input
          id="pos-register-code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
          maxLength={8}
          autoComplete="off"
          className="h-12"
        />
        <p className="text-xs text-zinc-500">{t("registerCodeHelp")}</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pos-register-name">{t("registerNameLabel")}</Label>
        <Input
          id="pos-register-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          className="h-12"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="pos-register-location">{t("registerLocationLabel")}</Label>
        <Select
          id="pos-register-location"
          value={defaultLocationId}
          onChange={(e) => onLocationChange(e.target.value)}
          className="h-12"
        >
          {options.locations.map((location) => (
            <option key={location.id} value={location.id}>
              {location.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pos-register-branch">{t("registerBranchLabel")}</Label>
        <Select
          id="pos-register-branch"
          value={effectiveBranchId}
          onChange={(e) => setBranchId(e.target.value)}
          className="h-12"
          disabled={branchRule.disabled}
        >
          <option value="">{t("registerNoBranch")}</option>
          {visibleBranches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.label}
            </option>
          ))}
        </Select>
        {branchRule.showNoBranchHelp ? (
          <p className="text-xs text-zinc-500">{t("registerBranchNoBranchLocationHelp")}</p>
        ) : null}
      </div>

      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
      {created ? <p className="text-sm text-green-700">{t("registerCreated")}</p> : null}

      <Button type="submit" className="h-12 w-full sm:w-auto" disabled={isPending}>
        {isPending ? t("creatingRegister") : t("createRegister")}
      </Button>
    </form>
  );
}

import type { PosBranchOption, PosLocationOption } from "./types";

export type RegisterBranchRule = {
  allowedBranchIds: string[];
  forcedBranchId: string;
  disabled: boolean;
  showNoBranchHelp: boolean;
};

export function getRegisterBranchRule(
  location: PosLocationOption | null,
  branches: PosBranchOption[],
): RegisterBranchRule {
  if (!location) {
    return {
      allowedBranchIds: branches.map((b) => b.id),
      forcedBranchId: "",
      disabled: false,
      showNoBranchHelp: false,
    };
  }

  if (location.branchId === null) {
    return {
      allowedBranchIds: [],
      forcedBranchId: "",
      disabled: true,
      showNoBranchHelp: true,
    };
  }

  const match = branches.find((b) => b.id === location.branchId);
  if (!match) {
    return {
      allowedBranchIds: [],
      forcedBranchId: "",
      disabled: false,
      showNoBranchHelp: false,
    };
  }

  return {
    allowedBranchIds: [match.id],
    forcedBranchId: match.id,
    disabled: false,
    showNoBranchHelp: false,
  };
}

export function resolveRegisterBranchSelection(rule: RegisterBranchRule, branchId: string): string {
  if (rule.disabled) return "";
  if (branchId === "" || rule.allowedBranchIds.includes(branchId)) return branchId;
  return rule.forcedBranchId;
}

import assert from "node:assert/strict";
import test from "node:test";

import { getRegisterBranchRule, resolveRegisterBranchSelection } from "../register-branch-rule.ts";
import type { PosBranchOption, PosLocationOption } from "../types.ts";

const branches: PosBranchOption[] = [
  { id: "b1", label: "Branch 1" },
  { id: "b2", label: "Branch 2" },
];

const locNoBranch: PosLocationOption = { id: "l0", name: "Main", branchId: null, isDefault: true };
const locB1: PosLocationOption = { id: "l1", name: "B1 Loc", branchId: "b1", isDefault: false };
const locMissing: PosLocationOption = { id: "l2", name: "Missing", branchId: "b-missing", isDefault: false };

test("location with null branch forces No branch and disables select", () => {
  assert.deepEqual(getRegisterBranchRule(locNoBranch, branches), {
    allowedBranchIds: [],
    forcedBranchId: "",
    disabled: true,
    showNoBranchHelp: true,
  });
});

test("location with a branch present in options forces that branch", () => {
  assert.deepEqual(getRegisterBranchRule(locB1, branches), {
    allowedBranchIds: ["b1"],
    forcedBranchId: "b1",
    disabled: false,
    showNoBranchHelp: false,
  });
});

test("location with branch missing from options allows only No branch", () => {
  assert.deepEqual(getRegisterBranchRule(locMissing, branches), {
    allowedBranchIds: [],
    forcedBranchId: "",
    disabled: false,
    showNoBranchHelp: false,
  });
});

test("switching location recomputes the rule", () => {
  assert.equal(getRegisterBranchRule(locNoBranch, branches).forcedBranchId, "");
  assert.equal(getRegisterBranchRule(locB1, branches).forcedBranchId, "b1");
  assert.equal(getRegisterBranchRule(locMissing, branches).forcedBranchId, "");
  assert.equal(getRegisterBranchRule(locB1, branches).disabled, false);
  assert.equal(getRegisterBranchRule(locNoBranch, branches).disabled, true);
});

test("null location leaves branch selectable", () => {
  assert.deepEqual(getRegisterBranchRule(null, branches), {
    allowedBranchIds: ["b1", "b2"],
    forcedBranchId: "",
    disabled: false,
    showNoBranchHelp: false,
  });
});

test("resolveRegisterBranchSelection handles allowed/forced/disabled cases", () => {
  const ruleNull = getRegisterBranchRule(locNoBranch, branches);
  const ruleB1 = getRegisterBranchRule(locB1, branches);
  const ruleMissing = getRegisterBranchRule(locMissing, branches);
  const ruleNoLocation = getRegisterBranchRule(null, branches);

  // (a) location with null branch -> "" and disabled
  assert.deepEqual({ forcedBranchId: ruleNull.forcedBranchId, disabled: ruleNull.disabled, resolved: resolveRegisterBranchSelection(ruleNull, "b1") }, { forcedBranchId: "", disabled: true, resolved: "" });

  // (b) location with branch B present in options, default state -> B
  assert.deepEqual({ forcedBranchId: ruleB1.forcedBranchId, disabled: ruleB1.disabled, resolved: resolveRegisterBranchSelection(ruleB1, ruleB1.forcedBranchId) }, { forcedBranchId: "b1", disabled: false, resolved: "b1" });

  // (c) same location, user picks "No branch" (branchId "") -> ""
  assert.equal(resolveRegisterBranchSelection(ruleB1, ""), "");

  // (d) location with branch missing from options -> ""
  assert.deepEqual({ forcedBranchId: ruleMissing.forcedBranchId, disabled: ruleMissing.disabled, resolved: resolveRegisterBranchSelection(ruleMissing, "b1") }, { forcedBranchId: "", disabled: false, resolved: "" });

  // (e) no location -> branchId if it is in options, otherwise ""
  assert.equal(resolveRegisterBranchSelection(ruleNoLocation, "b2"), "b2");
  assert.equal(resolveRegisterBranchSelection(ruleNoLocation, "missing"), "");
  assert.equal(resolveRegisterBranchSelection(ruleNoLocation, ""), "");
});


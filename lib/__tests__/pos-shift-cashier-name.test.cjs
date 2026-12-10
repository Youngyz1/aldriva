const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const actionPath = path.join(__dirname, '..', 'actions', 'pos-shift-reports.ts');
const action = fs.readFileSync(actionPath, 'utf8');
const viewPath = path.join(__dirname, '..', 'pos', 'shift-report.ts');
const view = fs.readFileSync(viewPath, 'utf8');
const listPath = path.join(__dirname, '..', '..', 'components', 'pos', 'PosClosedShiftsList.tsx');
const detailPath = path.join(__dirname, '..', '..', 'components', 'pos', 'PosClosedShiftDetail.tsx');
const list = fs.readFileSync(listPath, 'utf8');
const detail = fs.readFileSync(detailPath, 'utf8');

test('cashier name lookup uses session client only (no admin/service role)', () => {
  assert.match(action, /createSupabaseServer/);
  assert.doesNotMatch(action, /supabase-admin|service_role|createClient\(/);
});

test('shift queries include cashier ids for server-side lookup only', () => {
  assert.match(action, /select\("id,business_id,register_id,branch_id,cashier_user_id,staff_member_id,/);
});

test('cashier names are batched by staff_member_id and auth_user_id (no per-row query)', () => {
  assert.match(action, /async function loadCashierNames\(/);
  assert.match(action, /\.from\("staff_members"\)\s+\.select\("id, full_name"\)/);
  assert.match(action, /\.from\("staff_members"\)\s+\.select\("auth_user_id, full_name"\)/);
  assert.match(action, /\.in\("id", staffIds\)/);
  assert.match(action, /\.in\("auth_user_id", authUserIds\)/);
  assert.doesNotMatch(action, /for \(const .* of .*rows\)[\s\S]*?from\("staff_members"\)/);
});

test('cashier name lookup is scoped to business and reads only full_name', () => {
  assert.match(action, /\.eq\("business_id", businessId\)/);
  assert.doesNotMatch(action, /select\("id, full_name, email"\)/);
  assert.doesNotMatch(action, /select\("auth_user_id, full_name, email"\)/);
  assert.doesNotMatch(action, /select\("id, full_name, phone"\)/);
  assert.doesNotMatch(action, /select\("\*"\)[\s\S]*?staff_members/);
});

test('cashier names are resolved only for manageable branches', () => {
  assert.match(action, /const manageableRows = mapped\.filter\(\(r\) => canManage\.get\(r\.branchId \?\? "__null__"\) === true\);/);
  assert.match(action, /const nameLookup = manageableRows\.length > 0/);
  assert.match(action, /canManage: includeCash,/);
  assert.match(action, /cashierName: null/);
});

test('public row type exposes cashierName but not user ids/email/phone', () => {
  const baseType = view.match(/export type ShiftReportRowBase = \{[\s\S]*?\};/)[0];
  const rawType = view.match(/export type ShiftReportRaw = \{[\s\S]*?\};/)[0];
  assert.match(view, /cashierName: string \| null;/);
  assert.doesNotMatch(baseType, /cashierUserId/);
  assert.doesNotMatch(baseType, /staffMemberId/);
  assert.doesNotMatch(baseType, /email/);
  assert.doesNotMatch(baseType, /phone/);
  assert.doesNotMatch(rawType, /cashierUserId/);
  assert.doesNotMatch(rawType, /staffMemberId/);
  assert.doesNotMatch(rawType, /email/);
  assert.doesNotMatch(rawType, /phone/);
});

test('UI falls back to existing Cashier label when name missing', () => {
  assert.match(list, /row\.cashierName \?\? t\("shiftsCashierLabel"\)/);
  assert.match(detail, /shift\.cashierName \?\? t\("shiftsCashierLabel"\)/);
});

import "server-only";

import { getPosSettings, type PosSettings } from "@/lib/actions/pos-settings";
import { listPosRegisterFormOptions, listPosRegisters } from "@/lib/actions/pos-registers";
import { listBusyPosRegisterIds, listMyOpenPosShifts, listOpenPosShiftsForManager, type OpenPosShiftManagerRow } from "@/lib/actions/pos-shifts";
import { getPosPermissions } from "@/lib/staff/pos-access-server";
import type { PosPermissions, PosRegister, PosRegisterFormOptions, PosShift } from "@/lib/pos/types";

export type PosPickerData = {
  settings: PosSettings | null;
  registers: PosRegister[];
  openShifts: PosShift[];
  busyRegisterIds: string[];
  permissions: PosPermissions;
  formOptions: PosRegisterFormOptions | null;
  loadErrorKey: string | null;
  managerOpenShifts: OpenPosShiftManagerRow[];
};

const EMPTY_PERMISSIONS: PosPermissions = {
  canView: false,
  canSell: false,
  canShiftOpen: false,
  canShiftClose: false,
  canShiftManage: false,
  canSalesViewOwn: false,
  canSalesViewAll: false,
  canDiscountOverride: false,
  canPriceOverride: false,
  canCustomItem: false,
  canCashMovement: false,
  canReports: false,
  canManage: false,
};

export async function loadPosPickerData(businessId: string): Promise<PosPickerData> {
  try {
    const permissions = await getPosPermissions(businessId);

    const [settingsRes, registersRes, shiftsRes, busyRes, formOptionsRes, managerShiftsRes] = await Promise.all([
      getPosSettings(businessId),
      listPosRegisters(businessId),
      listMyOpenPosShifts({ businessId }),
      listBusyPosRegisterIds({ businessId }),
      permissions.canManage ? listPosRegisterFormOptions(businessId) : Promise.resolve(null),
      listOpenPosShiftsForManager({ businessId }),
    ]);

    let loadErrorKey: string | null = null;

    const settings = settingsRes.success ? settingsRes.data : null;
    if (!settingsRes.success) loadErrorKey = "generic_error";

    const registers = registersRes.success ? registersRes.data : [];
    if (!registersRes.success && !loadErrorKey) loadErrorKey = registersRes.messageKey;

    const openShifts = shiftsRes.success ? shiftsRes.data : [];
    if (!shiftsRes.success && !loadErrorKey) loadErrorKey = shiftsRes.messageKey;

    // A missing busy-register badge must never block the picker.
    const busyRegisterIds = busyRes.success ? busyRes.data : [];

    let formOptions: PosRegisterFormOptions | null = null;
    if (formOptionsRes) {
      if (formOptionsRes.success) {
        formOptions = formOptionsRes.data;
      } else if (!loadErrorKey) {
        loadErrorKey = formOptionsRes.messageKey;
      }
    }

    const managerOpenShifts = managerShiftsRes.success ? managerShiftsRes.data : [];

    return {
      settings,
      registers,
      openShifts,
      busyRegisterIds,
      permissions,
      formOptions,
      loadErrorKey,
      managerOpenShifts,
    };
  } catch {
    console.error("[loadPosPickerData] unexpected failure");
    return {
      settings: null,
      registers: [],
      openShifts: [],
      busyRegisterIds: [],
      permissions: EMPTY_PERMISSIONS,
      formOptions: null,
      loadErrorKey: "generic_error",
      managerOpenShifts: [],
    };
  }
}


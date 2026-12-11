export type PosPermissions = {
  canView: boolean;
  canSell: boolean;
  canShiftOpen: boolean;
  canShiftClose: boolean;
  canShiftManage: boolean;
  canSalesViewOwn: boolean;
  canSalesViewAll: boolean;
  canDiscountOverride: boolean;
  canPriceOverride: boolean;
  canCustomItem: boolean;
  canCashMovement: boolean;
  canReports: boolean;
  canManage: boolean;
};

export type PosRegister = {
  id: string;
  businessId: string;
  branchId: string | null;
  defaultLocationId: string | null;
  code: string;
  name: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
};

export type PosShift = {
  id: string;
  businessId: string;
  registerId: string;
  branchId: string | null;
  cashierUserId: string;
  staffMemberId: string | null;
  status: "open" | "closed" | "force_closed";
  currency: string;
  openingFloatMinor: string;
  openedAt: string;
  closedAt: string | null;
};

export type PosOpenShiftResult = {
  id: string;
  registerId: string;
  status: string;
  currency: string;
  openingFloatMinor: string;
  openedAt: string;
  replayed: boolean;
};

export type PosCloseShiftResult = {
  id: string;
  status: string;
  closedAt: string;
  replayed: boolean;
  expectedCashMinor?: string;
  countedCashMinor?: string;
  cashDifferenceMinor?: string;
};

export type PosSaleResult = {
  id: string;
  receiptNumber: string;
  status: string;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  tipMinor: string;
  totalMinor: string;
  amountPaidMinor: string;
  changeDueMinor: string;
  lineCount: number;
  soldAt: string;
  replayed: boolean;
};

export type PosSaleSummary = {
  id: string;
  receiptNumber: string;
  status: string;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  amountPaidMinor: string;
  changeDueMinor: string;
  soldAt: string;
};

export type PosCatalogItem = {
  itemId: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  unit: string | null;
  priceOk: boolean;
  priceMinor: string | null;
  onHand: string;
};

export type PosCatalog = {
  currency: string;
  exponent: string;
  locationId: string | null;
  locationActive: boolean;
  items: PosCatalogItem[];
  hasMore: boolean;
};

export type PosStockShortItem = {
  itemId: string;
  name: string;
  requested: string;
  available: string;
};

export type PosSaleLineInput =
  | { itemId: string; quantity: string; unitPriceMinor?: string; discountMinor?: string }
  | { kind: "custom"; name: string; quantity: string; unitPriceMinor: string };

export type PosRefundLine = {
  id: string;
  lineNo: number;
  kind: string;
  name: string;
  quantity: string;
  lineTotalMinor: string;
  refunded: boolean;
};

export type PosRefundSaleData = {
  saleId: string;
  receiptNumber: string;
  status: string;
  currency: string;
  branchId: string | null;
  lines: PosRefundLine[];
  paymentMethods: string[];
};


export type PosSalePaymentInput =
  | { method: "cash"; tenderedMinor: string }
  | { method: "card_external" };
export type PosLocationOption = { id: string; name: string; branchId: string | null; isDefault: boolean };
export type PosBranchOption = { id: string; label: string };
export type PosRegisterFormOptions = { locations: PosLocationOption[]; branches: PosBranchOption[] };

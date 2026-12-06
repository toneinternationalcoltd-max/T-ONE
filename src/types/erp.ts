export type Language = 'en' | 'bn' | 'zh';

export type UserRole =
  | 'Admin'
  | 'Production Manager'
  | 'Inventory Controller'
  | 'Accountant'
  | 'Viewer';

export type DateFilterPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'prev_month'
  | 'this_year'
  | 'custom';

export type NavigationTab =
  | 'dashboard'
  | 'raw_materials'
  | 'products'
  | 'bom'
  | 'production'
  | 'transactions'
  | 'sheets_sync';

export type MaterialStatus = 'Active' | 'Low Stock' | 'Out of Stock' | 'Inactive';
export type ProductStatus = 'Active' | 'Low Stock' | 'Out of Stock' | 'Discontinued';
export type BOMStatus = 'Draft' | 'Pending Approval' | 'Approved' | 'Archived';
export type ProductionStatus = 'Planned' | 'In Progress' | 'Completed' | 'Cancelled';

export interface RawMaterial {
  id: string;
  code: string;
  name: string;
  category: string;
  description: string;
  unit: string;
  minStock: number;
  maxStock: number;
  reorderLevel: number;
  purchasePrice: number;
  averageCost: number;
  supplierName: string;
  supplierContact: string;
  warehouse: string;
  openingStock: number;
  currentStock: number;
  status: MaterialStatus;
  imageUrl?: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  productId: string;
  code: string;
  name: string;
  category: string;
  subcategory: string;
  description: string;
  imageUrl?: string;
  unit: string;
  size: string;
  color: string;
  model: string;
  sku: string;
  barcode: string;
  sellingPrice: number;
  productionCost: number;
  minStock: number;
  openingStock: number;
  currentStock: number;
  warehouse: string;
  status: ProductStatus;
  updatedAt: string;
}

export interface BOMItem {
  id: string;
  rawMaterialId: string;
  rawMaterialCode: string;
  rawMaterialName: string;
  requiredQty: number;
  unit: string;
  unitCost: number;
  wastagePercent: number;
}

export interface BillOfMaterials {
  id: string;
  bomCode: string;
  productId: string;
  productCode: string;
  productName: string;
  version: string;
  effectiveDate: string;
  status: BOMStatus;
  approvedBy?: string;
  overheadCostPerUnit: number;
  items: BOMItem[];
  notes: string;
}

export interface ProductionOrder {
  id: string;
  orderNumber: string;
  productionDate: string;
  productId: string;
  productName: string;
  bomId: string;
  bomVersion: string;
  plannedQty: number;
  actualProducedQty: number;
  wastageQty: number;
  startDate: string;
  expectedCompletionDate: string;
  completedDate?: string;
  supervisor: string;
  assignedWorkers: string;
  productionWarehouse: string;
  rawMaterialWarehouse: string;
  status: ProductionStatus;
  notes: string;
}

export type TransactionType =
  | 'Purchase'
  | 'Sale'
  | 'Stock In'
  | 'Stock Out'
  | 'Damage'
  | 'Wastage'
  | 'Production Issue'
  | 'Production Output';

export interface StockTransaction {
  id: string;
  refNumber: string;
  date: string;
  type: TransactionType;
  itemType: 'raw_material' | 'product';
  itemId: string;
  itemName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalAmount: number;
  counterparty: string;
  paymentStatus: 'Paid' | 'Partial' | 'Pending';
  paidAmount: number;
  warehouse: string;
  notes: string;
}

export interface ExpenseRecord {
  id: string;
  refNumber: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  paymentMethod: string;
  status: 'Paid' | 'Pending';
}

export interface CustomLowStockAlert {
  id: string;
  code: string;
  itemName: string;
  category: 'raw_material' | 'product';
  linkedProducts: string;
  rawMaterialId?: string;
  productId?: string;
  currentStock: number;
  thresholdQty: number;
  unit: string;
  unitCost: number;
  warehouse: string;
  notes: string;
  active: boolean;
  updatedAt: string;
}

export interface ERPState {
  companyId?: string;
  companyName?: string;
  rawMaterials: RawMaterial[];
  products: Product[];
  boms: BillOfMaterials[];
  productionOrders: ProductionOrder[];
  transactions: StockTransaction[];
  expenses: ExpenseRecord[];
  customLowStockAlerts?: CustomLowStockAlert[];
  productCategories: Record<string, string[]>;
  rawMaterialCategories: string[];
  warehouses: string[];
  accounts?: Array<{
    id: string;
    code: string;
    name: string;
    type: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
    balance: number;
    companyId?: string;
  }>;
  vouchers?: Array<{
    id: string;
    voucherNo: string;
    date: string;
    companyId?: string;
    description: string;
    status: string;
    totalAmount: number;
    lines: Array<{
      accountId: string;
      accountName: string;
      debit: number;
      credit: number;
    }>;
  }>;
}

export interface DashboardMetrics {
  totalProducts: number;
  totalRawMaterials: number;
  totalFinishedGoodsQty: number;
  totalStockValue: number;
  totalPurchase: number;
  totalSales: number;
  totalProductionQty: number;
  productionPendingCount: number;
  productionCompletedCount: number;
  totalStockInQty: number;
  totalStockOutQty: number;
  totalStockDamageQty: number;
  totalWastageQty: number;
  totalReceivables: number;
  totalPayables: number;
  totalExpenses: number;
  netProfit: number;
  lowStockAlerts: number;
  pendingPurchaseOrders: number;
  pendingProductionOrders: number;
}

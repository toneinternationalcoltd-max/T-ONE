import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeftRight,
  Boxes,
  ClipboardList,
  Factory,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  Menu,
  Package,
  Volume2,
  X,
} from 'lucide-react';
import {
  COMPANY_CONFIGS,
  INITIAL_COMPANY_A_STATE,
  INITIAL_COMPANY_B_STATE,
  MAIN_WAREHOUSE_NAME,
} from './data/multiCompanySeed';
import type {
  BillOfMaterials,
  CustomLowStockAlert,
  DateFilterPreset,
  ERPState,
  ExpenseRecord,
  Language,
  NavigationTab,
  Product,
  ProductionOrder,
  RawMaterial,
  StockTransaction,
  UserRole,
} from './types/erp';
import {
  applyCompleteProduction,
  applyDeleteTransaction,
  applyQuickRestockPurchase,
  applyRemoveWarehouse,
  applyRenameWarehouse,
  applyStartProduction,
  applyUpdateExpense,
  applyUpdateTransaction,
  applyWarehouseTransfer,
  computeMaterialStatus,
  computeProductStatus,
  generateNextCode,
  type QuickRestockInput,
  type WarehouseTransferInput,
} from './utils/erpCalculations';
import { t } from './utils/i18n';
import {
  getAccessToken,
  googleLogout,
  googleSignIn,
  initGoogleAuth,
} from './services/googleAuth';
import {
  createErpSpreadsheet,
  listErpSpreadsheets,
  pullErpStateFromSheet,
  pushErpStateToSheet,
  type SpreadsheetSummary,
} from './services/googleSheetsService';
import {
  deleteErpRecordFromFirestore,
  loadErpWorkspaceFromFirestore,
  saveErpRecordToFirestore,
  syncFullWorkspaceToFirestore,
} from './services/firestoreService';
import { DashboardView } from './components/DashboardView';
import { RawMaterialManager } from './components/RawMaterialManager';
import { ProductManager } from './components/ProductManager';
import { BOMManager } from './components/BOMManager';
import { ProductionOrderManager } from './components/ProductionOrderManager';
import { TransactionsLedger } from './components/TransactionsLedger';
import { SheetsSyncCenter } from './components/SheetsSyncCenter';
import { LiveTranslatorModal } from './components/LiveTranslatorModal';

export default function App() {
  const [activeCompanyId, setActiveCompanyId] = useState<string>(() => {
    try {
      return localStorage.getItem('erp_active_company_v1') || 'tone-intl';
    } catch {
      return 'tone-intl';
    }
  });

  const [state, setState] = useState<ERPState>(() => {
    const storageKey = activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        return JSON.parse(saved) as ERPState;
      }
    } catch {
      // ignore
    }
    return activeCompanyId === 'tone-2-intl' ? INITIAL_COMPANY_B_STATE : INITIAL_COMPANY_A_STATE;
  });

  const handleCompanyChange = (companyId: string) => {
    const currentKey = activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      localStorage.setItem(currentKey, JSON.stringify(state));
    } catch {
      // ignore
    }
    setActiveCompanyId(companyId);
    try {
      localStorage.setItem('erp_active_company_v1', companyId);
    } catch {
      // ignore
    }
    const targetKey = companyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      const saved = localStorage.getItem(targetKey);
      if (saved) {
        setState(JSON.parse(saved) as ERPState);
        return;
      }
    } catch {
      // ignore
    }
    setState(companyId === 'tone-2-intl' ? INITIAL_COMPANY_B_STATE : INITIAL_COMPANY_A_STATE);
  };

  useEffect(() => {
    const storageKey = activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // ignore
    }
  }, [state, activeCompanyId]);

  const [activeTab, setActiveTab] = useState<NavigationTab>('dashboard');
  const [lang, setLang] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('erp_mfg_lang_v1');
      if (saved === 'en' || saved === 'bn' || saved === 'zh') return saved;
    } catch {
      // ignore storage errors
    }
    return 'en';
  });
  const [role, setRole] = useState<UserRole>('Admin');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('this_year');
  const [customStart, setCustomStart] = useState('2026-01-01');
  const [customEnd, setCustomEnd] = useState('2026-12-31');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [translatorOpen, setTranslatorOpen] = useState(false);

  // Google Sheets OAuth & Sync State
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState<string>('');
  const [spreadsheetTitle, setSpreadsheetTitle] = useState<string>('');
  const [spreadsheets, setSpreadsheets] = useState<SpreadsheetSummary[]>([]);
  const [isSyncBusy, setIsSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [syncError, setSyncError] = useState('');

  useEffect(() => {
    const storageKey = activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [state, activeCompanyId]);

  useEffect(() => {
    try {
      localStorage.setItem('erp_mfg_lang_v1', lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    const initial = activeCompanyId === 'tone-2-intl' ? INITIAL_COMPANY_B_STATE : INITIAL_COMPANY_A_STATE;
    const unsub = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        if (user.emailVerified) {
          void loadErpWorkspaceFromFirestore(user, initial)
            .then((cloudState) => {
              if (cloudState) setState(cloudState);
            })
            .catch(() => {
              // ignore background load failure; explicit sync remains available
            });
        }
      },
      () => {
        setAccessToken(getAccessToken());
      }
    );
    return () => unsub();
  }, []);

  const handleGoogleLogin = async () => {
    setSyncError('');
    setSyncMessage('');
    setIsSyncBusy(true);
    try {
      const res = await googleSignIn();
      setGoogleUser(res.user);
      setAccessToken(res.accessToken);
      let cloudMsg = '';
      if (res.user.emailVerified) {
        const cloudState = await loadErpWorkspaceFromFirestore(res.user, state);
        if (cloudState) {
          setState(cloudState);
          cloudMsg = ' Loaded saved cloud database records.';
        } else {
          const syncedCount = await syncFullWorkspaceToFirestore(res.user, state);
          cloudMsg = ` Synced ${syncedCount} records to cloud database.`;
        }
      }
      const list = await listErpSpreadsheets(res.accessToken);
      setSpreadsheets(list);
      setSyncMessage(`Signed in to Google Workspace.${cloudMsg} Create or select a spreadsheet to sync.`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  const handleGoogleLogout = async () => {
    await googleLogout();
    setGoogleUser(null);
    setAccessToken(null);
    setSyncMessage('');
    setSyncError('');
  };

  const handleRefreshSpreadsheets = async () => {
    if (!accessToken) return;
    setIsSyncBusy(true);
    setSyncError('');
    try {
      const list = await listErpSpreadsheets(accessToken);
      setSpreadsheets(list);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to list spreadsheets.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  const handleCreateSpreadsheet = async (title: string) => {
    if (!accessToken) return;
    setIsSyncBusy(true);
    setSyncError('');
    setSyncMessage('');
    try {
      const created = await createErpSpreadsheet(accessToken, title, state);
      setSpreadsheetId(created.spreadsheetId);
      setSpreadsheetTitle(title);
      await handleRefreshSpreadsheets();
      setSyncMessage(`Created & synced "${title}" in Google Sheets.`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to create Google Sheet.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  const handleSelectSpreadsheet = async (id: string) => {
    setSpreadsheetId(id);
    const match = spreadsheets.find((s) => s.id === id);
    setSpreadsheetTitle(match?.name || id);
    setSyncMessage(`Linked spreadsheet: ${match?.name || id}`);
    setSyncError('');
  };

  const handlePushToSheets = async () => {
    if (!accessToken || !spreadsheetId) return;
    setIsSyncBusy(true);
    setSyncError('');
    setSyncMessage('');
    try {
      await pushErpStateToSheet(accessToken, spreadsheetId, state);
      setSyncMessage('All ERP tables pushed to Google Sheets successfully.');
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to push data to Google Sheets.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  const handlePullFromSheets = async () => {
    if (!accessToken || !spreadsheetId) return;
    setIsSyncBusy(true);
    setSyncError('');
    setSyncMessage('');
    try {
      const pulled = await pullErpStateFromSheet(accessToken, spreadsheetId, state);
      setState(pulled.state);
      setSpreadsheetTitle(pulled.title);
      setSyncMessage(`Loaded live ERP records from "${pulled.title}".`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to read from Google Sheets.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  const handleCloudSync = async () => {
    if (!googleUser?.emailVerified) return;
    setIsSyncBusy(true);
    setSyncError('');
    setSyncMessage('');
    try {
      const count = await syncFullWorkspaceToFirestore(googleUser, state);
      setSyncMessage(`Synced ${count} ERP records to cloud database.`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync to cloud database.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  // Domain CRUD Handlers
  const syncSingleRecord = (
    kind:
      | 'raw_material'
      | 'product'
      | 'bom'
      | 'production_order'
      | 'transaction'
      | 'expense'
      | 'low_stock_alert',
    id: string,
    status: string,
    payload: unknown
  ) => {
    if (!googleUser?.emailVerified) return;
    void saveErpRecordToFirestore(
      googleUser,
      kind,
      id,
      status,
      payload as Record<string, unknown>
    ).catch(() => undefined);
  };

  const removeSingleRecord = (id: string) => {
    if (!googleUser?.emailVerified) return;
    void deleteErpRecordFromFirestore(googleUser, id).catch(() => undefined);
  };

  const addRawMaterial = (rm: RawMaterial) => {
    setState((prev) => ({ ...prev, rawMaterials: [rm, ...prev.rawMaterials] }));
    syncSingleRecord('raw_material', rm.id, rm.status, rm);
  };

  const updateRawMaterial = (rm: RawMaterial) => {
    setState((prev) => ({
      ...prev,
      rawMaterials: prev.rawMaterials.map((item) => (item.id === rm.id ? rm : item)),
    }));
    syncSingleRecord('raw_material', rm.id, rm.status, rm);
  };

  const deleteRawMaterial = (id: string) => {
    setState((prev) => ({
      ...prev,
      rawMaterials: prev.rawMaterials.filter((item) => item.id !== id),
    }));
    removeSingleRecord(id);
  };

  const addProduct = (product: Product) => {
    setState((prev) => ({ ...prev, products: [product, ...prev.products] }));
    syncSingleRecord('product', product.id, product.status, product);
  };

  const updateProduct = (product: Product) => {
    setState((prev) => ({
      ...prev,
      products: prev.products.map((item) => (item.id === product.id ? product : item)),
    }));
    syncSingleRecord('product', product.id, product.status, product);
  };

  const deleteProduct = (id: string) => {
    setState((prev) => ({
      ...prev,
      products: prev.products.filter((item) => item.id !== id),
    }));
    removeSingleRecord(id);
  };

  const addCategory = (category: string, subcategory: string) =>
    setState((prev) => {
      const existing = prev.productCategories[category] || [];
      const merged = existing.includes(subcategory) ? existing : [...existing, subcategory];
      return {
        ...prev,
        productCategories: { ...prev.productCategories, [category]: merged },
      };
    });

  const deleteProductCategory = (category: string, subcategory?: string) =>
    setState((prev) => {
      const nextCats = { ...prev.productCategories };
      if (!subcategory) {
        delete nextCats[category];
      } else {
        nextCats[category] = (nextCats[category] || []).filter((s) => s !== subcategory);
      }
      return { ...prev, productCategories: nextCats };
    });

  const addRawMaterialCategory = (category: string) =>
    setState((prev) => ({
      ...prev,
      rawMaterialCategories: prev.rawMaterialCategories.includes(category)
        ? prev.rawMaterialCategories
        : [...prev.rawMaterialCategories, category],
    }));

  const addWarehouse = (name: string) =>
    setState((prev) => ({
      ...prev,
      warehouses: prev.warehouses.includes(name) ? prev.warehouses : [...prev.warehouses, name],
    }));

  const renameWarehouse = (oldName: string, newName: string) => {
    const res = applyRenameWarehouse(state, oldName, newName);
    if (res.error) return;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
  };

  const removeWarehouse = (targetName: string) => {
    const res = applyRemoveWarehouse(state, targetName);
    if (res.error) return;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
  };

  const addCustomLowStockAlert = (alert: CustomLowStockAlert) => {
    setState((prev) => ({
      ...prev,
      customLowStockAlerts: [alert, ...(prev.customLowStockAlerts || [])],
    }));
    syncSingleRecord('low_stock_alert', alert.id, alert.active ? 'Active' : 'Inactive', alert);
  };

  const updateCustomLowStockAlert = (alert: CustomLowStockAlert) => {
    setState((prev) => ({
      ...prev,
      customLowStockAlerts: (prev.customLowStockAlerts || []).map((a) =>
        a.id === alert.id ? alert : a
      ),
    }));
    syncSingleRecord('low_stock_alert', alert.id, alert.active ? 'Active' : 'Inactive', alert);
  };

  const deleteCustomLowStockAlert = (id: string) => {
    setState((prev) => ({
      ...prev,
      customLowStockAlerts: (prev.customLowStockAlerts || []).filter((a) => a.id !== id),
    }));
    removeSingleRecord(id);
  };

  const quickRestockFromAlert = (input: QuickRestockInput): string | null => {
    const res = applyQuickRestockPurchase(state, input);
    if (res.error) return res.error;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const addBOM = (bom: BillOfMaterials) => {
    setState((prev) => ({ ...prev, boms: [bom, ...prev.boms] }));
    syncSingleRecord('bom', bom.id, bom.status, bom);
  };

  const updateBOM = (bom: BillOfMaterials) => {
    setState((prev) => ({
      ...prev,
      boms: prev.boms.map((b) => (b.id === bom.id ? bom : b)),
    }));
    syncSingleRecord('bom', bom.id, bom.status, bom);
  };

  const deleteBOM = (id: string) => {
    setState((prev) => ({ ...prev, boms: prev.boms.filter((b) => b.id !== id) }));
    removeSingleRecord(id);
  };

  const syncBomCostToProduct = (productId: string, unitCost: number) =>
    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) =>
        p.id === productId
          ? { ...p, productionCost: unitCost, updatedAt: new Date().toISOString() }
          : p
      ),
    }));

  const updateProductionOrder = (order: ProductionOrder) => {
    setState((prev) => ({
      ...prev,
      productionOrders: prev.productionOrders.map((o) => (o.id === order.id ? order : o)),
    }));
    syncSingleRecord('production_order', order.id, order.status, order);
  };

  const createProductionOrder = (order: ProductionOrder) => {
    setState((prev) => ({ ...prev, productionOrders: [order, ...prev.productionOrders] }));
    syncSingleRecord('production_order', order.id, order.status, order);
  };

  const startProductionOrder = (orderId: string): string | null => {
    const res = applyStartProduction(state, orderId);
    if (res.error) return res.error;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const completeProductionOrder = (
    orderId: string,
    actualProducedQty: number,
    wastageQty: number,
    completedDate: string
  ): string | null => {
    const res = applyCompleteProduction(state, orderId, actualProducedQty, wastageQty, completedDate);
    if (res.error) return res.error;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const cancelProductionOrder = (orderId: string) => {
    setState((prev) => ({
      ...prev,
      productionOrders: prev.productionOrders.map((o) =>
        o.id === orderId ? { ...o, status: 'Cancelled' } : o
      ),
    }));
    const existing = state.productionOrders.find((o) => o.id === orderId);
    if (existing) {
      syncSingleRecord('production_order', existing.id, 'Cancelled', {
        ...existing,
        status: 'Cancelled',
      });
    }
  };

  const deleteProductionOrder = (orderId: string) => {
    setState((prev) => ({
      ...prev,
      productionOrders: prev.productionOrders.filter((o) => o.id !== orderId),
    }));
    removeSingleRecord(orderId);
  };

  const createCustomCatalogItem = (
    pool: 'raw_material' | 'product',
    draft: {
      name: string;
      unit: string;
      price: number;
      warehouse: string;
      initialStock: number;
    }
  ): string => {
    const nowIso = new Date().toISOString();
    const warehouse = draft.warehouse || state.warehouses[0] || MAIN_WAREHOUSE_NAME;
    if (pool === 'raw_material') {
      const id = `rm-custom-${Date.now()}`;
      const code = generateNextCode(
        'RM-',
        state.rawMaterials.map((r) => r.code)
      );
      const rm: RawMaterial = {
        id,
        code,
        name: draft.name.trim(),
        category: state.rawMaterialCategories[0] || 'Custom Materials',
        description: 'Added via transaction quick entry',
        unit: draft.unit.trim() || 'PCS',
        minStock: 10,
        maxStock: 5000,
        reorderLevel: 25,
        purchasePrice: Math.max(0, draft.price),
        averageCost: Math.max(0, draft.price),
        supplierName: '',
        supplierContact: '',
        warehouse,
        openingStock: Math.max(0, draft.initialStock),
        currentStock: Math.max(0, draft.initialStock),
        status: 'Active',
        updatedAt: nowIso,
      };
      addRawMaterial(rm);
      return id;
    }

    const id = `prd-custom-${Date.now()}`;
    const code = generateNextCode(
      'PRD-',
      state.products.map((p) => p.code)
    );
    const firstCat = Object.keys(state.productCategories)[0] || 'Custom Products';
    const firstSub = state.productCategories[firstCat]?.[0] || 'Standard';
    const prod: Product = {
      id,
      productId: code,
      code,
      name: draft.name.trim(),
      category: firstCat,
      subcategory: firstSub,
      description: 'Added via transaction quick entry',
      unit: draft.unit.trim() || 'PCS',
      size: '',
      color: '',
      model: '',
      sku: code,
      barcode: '',
      sellingPrice: Math.max(0, draft.price),
      productionCost: Math.max(0, Math.round(draft.price * 0.75 * 100) / 100),
      minStock: 10,
      openingStock: Math.max(0, draft.initialStock),
      currentStock: Math.max(0, draft.initialStock),
      warehouse,
      status: 'Active',
      updatedAt: nowIso,
    };
    addProduct(prod);
    return id;
  };

  const recordTransaction = (tx: StockTransaction) => {
    setState((prev) => {
      const isIncrease = tx.type === 'Purchase' || tx.type === 'Stock In' || tx.type === 'Production Output';
      const delta = isIncrease ? tx.quantity : -tx.quantity;

      const updatedRaw =
        tx.itemType === 'raw_material'
          ? prev.rawMaterials.map((rm) => {
              if (rm.id !== tx.itemId) return rm;
              const nextStock = Math.max(0, Math.round((rm.currentStock + delta) * 100) / 100);
              return {
                ...rm,
                currentStock: nextStock,
                purchasePrice: tx.type === 'Purchase' ? tx.unitPrice : rm.purchasePrice,
                status: computeMaterialStatus(nextStock, rm.reorderLevel, rm.minStock, rm.status),
                updatedAt: new Date().toISOString(),
              };
            })
          : prev.rawMaterials;

      const updatedProducts =
        tx.itemType === 'product'
          ? prev.products.map((p) => {
              if (p.id !== tx.itemId) return p;
              const nextStock = Math.max(0, Math.round((p.currentStock + delta) * 100) / 100);
              return {
                ...p,
                currentStock: nextStock,
                status: computeProductStatus(nextStock, p.minStock, p.status),
                updatedAt: new Date().toISOString(),
              };
            })
          : prev.products;

      return {
        ...prev,
        rawMaterials: updatedRaw,
        products: updatedProducts,
        transactions: [tx, ...prev.transactions],
      };
    });
    syncSingleRecord('transaction', tx.id, tx.paymentStatus, tx);
  };

  const updateTransaction = (tx: StockTransaction): string | null => {
    const res = applyUpdateTransaction(state, tx);
    if (res.error) return res.error;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const settleTransaction = (txId: string) => {
    setState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((tx) =>
        tx.id === txId ? { ...tx, paymentStatus: 'Paid', paidAmount: tx.totalAmount } : tx
      ),
    }));
    const existing = state.transactions.find((tx) => tx.id === txId);
    if (existing) {
      syncSingleRecord('transaction', existing.id, 'Paid', {
        ...existing,
        paymentStatus: 'Paid',
        paidAmount: existing.totalAmount,
      });
    }
  };

  const deleteTransaction = (txId: string) => {
    setState((prev) => applyDeleteTransaction(prev, txId));
    removeSingleRecord(txId);
  };

  const recordExpense = (exp: ExpenseRecord) => {
    setState((prev) => ({ ...prev, expenses: [exp, ...prev.expenses] }));
    syncSingleRecord('expense', exp.id, exp.status, exp);
  };

  const updateExpense = (exp: ExpenseRecord): string | null => {
    const res = applyUpdateExpense(state, exp);
    if (res.error) return res.error;
    setState(res.nextState);
    syncSingleRecord('expense', exp.id, exp.status, exp);
    return null;
  };

  const deleteExpense = (expId: string) => {
    setState((prev) => ({ ...prev, expenses: prev.expenses.filter((e) => e.id !== expId) }));
    removeSingleRecord(expId);
  };

  const transferStock = (input: WarehouseTransferInput): string | null => {
    const res = applyWarehouseTransfer(state, input);
    if (res.error) return res.error;
    setState(res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const resetWorkspace = () => {
    const initial = activeCompanyId === 'tone-2-intl' ? INITIAL_COMPANY_B_STATE : INITIAL_COMPANY_A_STATE;
    const storageKey = activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    setState(initial);
    localStorage.removeItem(storageKey);
    setSyncMessage('Restored factory demo dataset.');
    setSyncError('');
  };

  const clearWorkspace = () => {
    setState((prev) => ({
      ...prev,
      rawMaterials: [],
      products: [],
      boms: [],
      productionOrders: [],
      transactions: [],
      expenses: [],
      customLowStockAlerts: [],
    }));
    setSyncMessage('Workspace cleared. All figures reset to ৳ 0.00.');
    setSyncError('');
  };

  const navItems: Array<{ id: NavigationTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: t(lang, 'navDashboard'), icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'raw_materials', label: t(lang, 'navRawMaterials'), icon: <Boxes className="h-4 w-4" /> },
    { id: 'products', label: t(lang, 'navProducts'), icon: <Package className="h-4 w-4" /> },
    { id: 'bom', label: t(lang, 'navBOM'), icon: <ClipboardList className="h-4 w-4" /> },
    { id: 'production', label: t(lang, 'navProduction'), icon: <Factory className="h-4 w-4" /> },
    { id: 'transactions', label: t(lang, 'navTransactions'), icon: <ArrowLeftRight className="h-4 w-4" /> },
    { id: 'sheets_sync', label: t(lang, 'navSheetsSync'), icon: <FileSpreadsheet className="h-4 w-4" /> },
  ];

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label || '';

  return (
    <div className="relative flex min-h-screen overflow-x-hidden text-slate-900">
      {/* Ambient Fluid Caustic Light Reflections */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="liquid-caustic-a absolute -left-24 -top-24 h-96 w-96 rounded-full" />
        <div className="liquid-caustic-b absolute -right-24 top-[14%] h-[28rem] w-[28rem] rounded-full" />
        <div className="liquid-caustic-c absolute -bottom-24 left-[28%] h-[26rem] w-[26rem] rounded-full" />
      </div>

      {/* Desktop Sidebar */}
      <aside className="liquid-glass-sidebar hidden w-64 shrink-0 flex-col lg:flex">
        <div className="flex h-16 items-center border-b border-white/60 px-5">
          <span className="font-display text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
            {t(lang, 'appTitle')}
          </span>
        </div>

        <nav aria-label="Primary ERP Navigation" className="flex-1 space-y-1.5 p-3">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`liquid-drop-nav flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold whitespace-nowrap ${
                  active
                    ? 'liquid-drop-primary text-white'
                    : 'text-slate-700 hover:bg-white/70 hover:text-slate-950 hover:shadow-sm'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/60 p-4 text-xs">
          <div className="liquid-glass-subsurface p-3">
            <div className="text-[11px] font-medium text-slate-500">{t(lang, 'databaseMode')}</div>
            <div className={`mt-0.5 font-semibold ${accessToken && spreadsheetId ? 'text-emerald-700' : 'text-slate-800'}`}>
              {accessToken && spreadsheetId ? t(lang, 'sheetsConnected') : t(lang, 'localMode')}
            </div>
            <div className="mt-1.5 text-[11px] text-slate-500">Currency: BDT (৳) · DD-MM-YYYY</div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="liquid-glass-backdrop fixed inset-0"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="liquid-glass-sidebar liquid-modal-enter relative z-10 flex w-64 flex-col shadow-2xl">
            <div className="flex h-14 items-center justify-between border-b border-white/60 px-4">
              <span className="font-display text-sm font-bold text-slate-900">ERP System</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="liquid-drop-icon p-1.5 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1.5 p-3">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`liquid-drop-nav flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold ${
                    activeTab === item.id
                      ? 'liquid-drop-primary text-white'
                      : 'text-slate-700 hover:bg-white/70'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
            <div className="space-y-3 border-t border-white/60 p-3">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setTranslatorOpen(true);
                }}
                className="liquid-drop-glass inline-flex w-full items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800"
              >
                <Volume2 className="h-3.5 w-3.5 text-sky-600" />
                {t(lang, 'voiceTranslator')}
              </button>
              <div>
                <label htmlFor="mobile-role-select" className="block text-[11px] font-medium text-slate-600">
                  {t(lang, 'roleLabel')}
                </label>
                <select
                  id="mobile-role-select"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="liquid-input mt-1 w-full px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="Admin">Admin</option>
                  <option value="Production Manager">Production Manager</option>
                  <option value="Inventory Controller">Inventory Controller</option>
                  <option value="Accountant">Accountant</option>
                  <option value="Viewer">Viewer</option>
                </select>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Workspace Header */}
        <header className="liquid-glass-header sticky top-0 z-30 flex h-16 items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="liquid-drop-icon p-2 text-slate-700 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 truncate text-xs text-slate-500">
              <span className="hidden font-semibold text-slate-900 sm:inline">{t(lang, 'shortBrand')}</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900 sm:text-base">
                {activeNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            {/* Language Switcher: English / Bangla / Chinese */}
            <div
              role="group"
              aria-label="Interface language switcher"
              className="liquid-glass-subsurface flex items-center gap-0.5 p-1"
            >
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold whitespace-nowrap sm:px-2.5 sm:text-xs ${
                  lang === 'en' ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                }`}
              >
                <Globe className="hidden h-3 w-3 sm:inline" /> EN
              </button>
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`px-2 py-1 text-[11px] font-semibold whitespace-nowrap sm:px-2.5 sm:text-xs ${
                  lang === 'bn' ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('zh')}
                className={`px-2 py-1 text-[11px] font-semibold whitespace-nowrap sm:px-2.5 sm:text-xs ${
                  lang === 'zh' ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                }`}
              >
                中文
              </button>
            </div>

            {/* Company Selector Switcher */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="company-select" className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Company:
              </label>
              <select
                id="company-select"
                value={activeCompanyId}
                onChange={(e) => handleCompanyChange(e.target.value)}
                className="liquid-input px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white/90"
              >
                {COMPANY_CONFIGS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.shortName}
                  </option>
                ))}
              </select>
            </div>

            {/* Role Switcher */}
            <div className="hidden items-center gap-1.5 sm:flex">
              <label htmlFor="erp-role-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
                {t(lang, 'roleLabel')}:
              </label>
              <select
                id="erp-role-select"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="liquid-input px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="Admin">Admin</option>
                <option value="Production Manager">Production Manager</option>
                <option value="Inventory Controller">Inventory Controller</option>
                <option value="Accountant">Accountant</option>
                <option value="Viewer">Viewer</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setTranslatorOpen(true)}
              className="liquid-drop-glass hidden shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap sm:inline-flex"
            >
              <Volume2 className="h-3.5 w-3.5 text-sky-600" />
              <span>{t(lang, 'voiceTranslator')}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('sheets_sync')}
              className="liquid-drop-primary shrink-0 px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap sm:px-3.5 sm:text-xs"
            >
              <span className="sm:hidden">{accessToken ? 'Sync' : 'Sheets'}</span>
              <span className="hidden sm:inline">{accessToken ? t(lang, 'sheetsSyncBtn') : t(lang, 'connectSheets')}</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6">
          <div key={activeTab} className="liquid-panel-enter mx-auto max-w-[1440px]">
            {role === 'Viewer' && (
              <div className="liquid-glass-subsurface mb-4 border-amber-200/80 bg-amber-50/75 px-4 py-2.5 text-xs font-medium text-amber-800">
                {t(lang, 'readOnlyViewer')}
              </div>
            )}

            {activeTab === 'dashboard' && (
              <DashboardView
                state={state}
                lang={lang}
                role={role}
                datePreset={datePreset}
                customStart={customStart}
                customEnd={customEnd}
                onDatePresetChange={setDatePreset}
                onCustomRangeChange={(s, e) => {
                  setCustomStart(s);
                  setCustomEnd(e);
                }}
                onNavigate={setActiveTab}
                onUpdateRawMaterial={updateRawMaterial}
                onUpdateProduct={updateProduct}
                onAddCustomAlert={addCustomLowStockAlert}
                onUpdateCustomAlert={updateCustomLowStockAlert}
                onDeleteCustomAlert={deleteCustomLowStockAlert}
                onQuickRestockPurchase={quickRestockFromAlert}
              />
            )}

            {activeTab === 'raw_materials' && (
              <RawMaterialManager
                materials={state.rawMaterials}
                boms={state.boms}
                categories={state.rawMaterialCategories}
                warehouses={state.warehouses}
                lang={lang}
                role={role}
                onAdd={addRawMaterial}
                onUpdate={updateRawMaterial}
                onDelete={deleteRawMaterial}
                onAddCategory={addRawMaterialCategory}
              />
            )}

            {activeTab === 'products' && (
              <ProductManager
                products={state.products}
                categories={state.productCategories}
                warehouses={state.warehouses}
                lang={lang}
                role={role}
                onAdd={addProduct}
                onUpdate={updateProduct}
                onDelete={deleteProduct}
                onAddCategory={addCategory}
                onDeleteCategory={deleteProductCategory}
              />
            )}

            {activeTab === 'bom' && (
              <BOMManager
                boms={state.boms}
                products={state.products}
                rawMaterials={state.rawMaterials}
                lang={lang}
                role={role}
                onAdd={addBOM}
                onUpdate={updateBOM}
                onDelete={deleteBOM}
                onSyncCostToProduct={syncBomCostToProduct}
              />
            )}

            {activeTab === 'production' && (
              <ProductionOrderManager
                orders={state.productionOrders}
                products={state.products}
                boms={state.boms}
                rawMaterials={state.rawMaterials}
                warehouses={state.warehouses}
                lang={lang}
                role={role}
                onCreateOrder={createProductionOrder}
                onUpdateOrder={updateProductionOrder}
                onStartProduction={startProductionOrder}
                onCompleteProduction={completeProductionOrder}
                onCancelOrder={cancelProductionOrder}
                onDeleteOrder={deleteProductionOrder}
              />
            )}

            {activeTab === 'transactions' && (
              <TransactionsLedger
                transactions={state.transactions}
                expenses={state.expenses}
                rawMaterials={state.rawMaterials}
                products={state.products}
                warehouses={state.warehouses}
                lang={lang}
                role={role}
                onRecordTransaction={recordTransaction}
                onUpdateTransaction={updateTransaction}
                onCreateCustomCatalogItem={createCustomCatalogItem}
                onSettleTransaction={settleTransaction}
                onDeleteTransaction={deleteTransaction}
                onRecordExpense={recordExpense}
                onUpdateExpense={updateExpense}
                onDeleteExpense={deleteExpense}
                onTransferStock={transferStock}
                onAddWarehouse={addWarehouse}
              />
            )}

            {activeTab === 'sheets_sync' && (
              <SheetsSyncCenter
                user={googleUser}
                accessToken={accessToken}
                spreadsheetId={spreadsheetId}
                spreadsheetTitle={spreadsheetTitle}
                spreadsheets={spreadsheets}
                isBusy={isSyncBusy}
                syncMessage={syncMessage}
                syncError={syncError}
                role={role}
                state={state}
                onGoogleLogin={handleGoogleLogin}
                onGoogleLogout={handleGoogleLogout}
                onRefreshSpreadsheets={handleRefreshSpreadsheets}
                onCreateSpreadsheet={handleCreateSpreadsheet}
                onSelectSpreadsheet={handleSelectSpreadsheet}
                onPushToSheets={handlePushToSheets}
                onPullFromSheets={handlePullFromSheets}
                onSyncCloud={handleCloudSync}
                onAddWarehouse={addWarehouse}
                onRenameWarehouse={renameWarehouse}
                onRemoveWarehouse={removeWarehouse}
                onResetWorkspace={resetWorkspace}
                onClearWorkspace={clearWorkspace}
              />
            )}
          </div>
        </main>
      </div>

      <LiveTranslatorModal
        open={translatorOpen}
        lang={lang}
        onClose={() => setTranslatorOpen(false)}
      />
    </div>
  );
}

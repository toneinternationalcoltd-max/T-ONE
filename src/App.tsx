import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeftRight,
  Boxes,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Eye,
  Factory,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  Package,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sun,
  TrendingUp,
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
  SystemSettings,
  UserRole,
} from './types/erp';
import {
  applyCompleteProduction,
  applyDeleteTransaction,
  applyQuickRestockPurchase,
  applyRecordTransaction,
  applyRemoveWarehouse,
  applyRenameWarehouse,
  applyStartProduction,
  applyUpdateExpense,
  applyUpdateTransaction,
  applyWarehouseTransfer,
  generateNextCode,
  getTodayISO,
  type QuickRestockInput,
  type WarehouseTransferInput,
} from './utils/erpCalculations';
import {
  DEFAULT_MARKETING_PERSONNEL,
  DEFAULT_SYSTEM_SETTINGS,
  FONT_PRESETS,
} from './utils/defaultSettings';
import { t } from './utils/i18n';
import {
  fetchAuthStatus,
  fetchCompanyStateFromServer,
  fetchSystemSettings,
  logoutAdmin,
  resetSystemSettings,
  saveCompanyStateToServer,
  saveSystemSettings,
} from './services/adminApiService';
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
import { loadWorkspaceFromSupabase, syncWorkspaceToSupabase } from './services/supabaseService';
import { DashboardView } from './components/DashboardView';
import { RawMaterialManager } from './components/RawMaterialManager';
import { ProductManager } from './components/ProductManager';
import { BOMManager } from './components/BOMManager';
import { ProductionOrderManager } from './components/ProductionOrderManager';
import { TransactionsLedger } from './components/TransactionsLedger';
import { SalesManager } from './components/SalesManager';
import { PurchaseManager } from './components/PurchaseManager';
import { SheetsSyncCenter } from './components/SheetsSyncCenter';
import { AdminPanel } from './components/AdminPanel';
import { AdminAuthModal } from './components/AdminAuthModal';
import { ModernIcon } from './components/ModernIcon';

function playSubtleChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
  } catch {
    // ignore audio restrictions
  }
}

export default function App() {
  const [activeCompanyId, setActiveCompanyId] = useState<string>(() => {
    try {
      return localStorage.getItem('erp_active_company_v1') || 'tone-intl';
    } catch {
      return 'tone-intl';
    }
  });

  const [state, setState] = useState<ERPState>(() => {
    const storageKey =
      activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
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

  // Strict Two-Mode Role Management: 'Viewer' (public default) vs 'Admin' (password protected in memory)
  const [role, setRole] = useState<UserRole>('Viewer');
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authNeedsSetup, setAuthNeedsSetup] = useState(false);
  const [authManagedByEnv, setAuthManagedByEnv] = useState(false);

  // Admin Customization Settings State
  const [savedSettings, setSavedSettings] = useState<SystemSettings>(DEFAULT_SYSTEM_SETTINGS);
  const [draftSettings, setDraftSettings] = useState<SystemSettings>(DEFAULT_SYSTEM_SETTINGS);
  const [isPreviewActive, setIsPreviewActive] = useState(false);

  const [activeTab, setActiveTab] = useState<NavigationTab>('dashboard');
  const [lang, setLang] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('erp_mfg_lang_v1');
      if (saved === 'en' || saved === 'bn' || saved === 'zh') return saved;
    } catch {
      // ignore
    }
    return 'en';
  });
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('this_year');
  const [customStart, setCustomStart] = useState('2026-01-01');
  const [customEnd, setCustomEnd] = useState('2026-12-31');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Toast notification state
  const [toast, setToast] = useState<{ message: string; kind: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Google Sheets OAuth & Sync State
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState<string>('');
  const [spreadsheetTitle, setSpreadsheetTitle] = useState<string>('');
  const [spreadsheets, setSpreadsheets] = useState<SpreadsheetSummary[]>([]);
  const [isSyncBusy, setIsSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [syncError, setSyncError] = useState('');

  const effectiveSettings =
    role === 'Admin' && activeTab === 'admin_panel'
      ? draftSettings
      : savedSettings;

  const showNotify = useCallback(
    (message: string, kind: 'success' | 'error' = 'success') => {
      if (!savedSettings.notifications.enableActionToasts && kind === 'success') return;
      setToast({ message, kind });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(null), 4000);
    },
    [savedSettings.notifications.enableActionToasts]
  );

  // Load initial server settings, auth status, and company data
  useEffect(() => {
    void fetchAuthStatus(null)
      .then((status) => {
        setAuthNeedsSetup(status.needsSetup);
        setAuthManagedByEnv(status.managedByEnv);
      })
      .catch(() => undefined);

    void fetchSystemSettings()
      .then((srvSettings) => {
        setSavedSettings(srvSettings);
        setDraftSettings(srvSettings);
        try {
          if (!localStorage.getItem('erp_mfg_lang_v1')) {
            setLang(srvSettings.general.defaultLanguage);
          }
        } catch {
          // ignore
        }
      })
      .catch(() => undefined);

    void loadWorkspaceFromSupabase(activeCompanyId)
      .then((supabaseState) => {
        if (supabaseState) {
          setState(supabaseState);
          return;
        }
        return fetchCompanyStateFromServer(activeCompanyId);
      })
      .then((srvState) => {
        if (srvState && typeof srvState === 'object') setState(srvState);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply dynamic theme, dark/light mode, typography, and glass CSS variables to <html>
  useEffect(() => {
    const root = document.documentElement;
    const app = effectiveSettings.appearance;
    if (app.themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    if (app.waterDropButtons) {
      root.classList.remove('uniform-radius');
    } else {
      root.classList.add('uniform-radius');
    }

    const fontPair = FONT_PRESETS[app.fontFamily] || FONT_PRESETS['jakarta-dm'];
    const fontScale = app.fontSize === 'compact' ? '0.94' : app.fontSize === 'comfortable' ? '1.06' : '1';
    const shadowAlpha = app.shadowIntensity === 'subtle' ? '0.10' : app.shadowIntensity === 'deep' ? '0.32' : '0.20';

    root.style.setProperty('--erp-primary', app.primaryColor);
    root.style.setProperty('--erp-secondary', app.secondaryColor);
    root.style.setProperty('--erp-accent-gradient', app.accentGradient);
    root.style.setProperty('--erp-blur', app.liquidGlassEffects ? `${app.blurIntensity}px` : '0px');
    root.style.setProperty('--erp-card-alpha', String(Math.min(0.98, Math.max(0.45, app.cardOpacity / 100))));
    root.style.setProperty('--erp-glass-alpha', String(Math.min(0.98, Math.max(0.40, app.glassTransparency / 100))));
    root.style.setProperty('--erp-radius', `${app.borderRadius}px`);
    root.style.setProperty('--erp-radius-sm', `${Math.max(8, app.borderRadius - 6)}px`);
    root.style.setProperty('--erp-shadow-alpha', shadowAlpha);
    root.style.setProperty('--erp-font-scale', fontScale);
    root.style.setProperty('--font-display', fontPair.display);
    root.style.setProperty('--font-sans', fontPair.sans);
  }, [effectiveSettings]);

  // Global State Subscription & Effect-Based Financial Propagator
  // Ensures that whenever any raw material, product balance, transaction, or expense changes,
  // all dependent financial tables and reports (especially BDT analytics) automatically recalculate and refresh.
  const propagatedFinancials = useMemo(() => {
    const rmVal = state.rawMaterials.reduce(
      (sum, rm) => sum + (rm.currentStock || 0) * (rm.averageCost || rm.purchasePrice || 0),
      0
    );
    const prdVal = state.products.reduce(
      (sum, p) => sum + (p.currentStock || 0) * (p.productionCost || p.sellingPrice || 0),
      0
    );
    const totalSales = state.transactions
      .filter((t) => t.type === 'Sale')
      .reduce((sum, t) => sum + (t.totalAmount || 0), 0);
    const totalPurchases = state.transactions
      .filter((t) => t.type === 'Purchase')
      .reduce((sum, t) => sum + (t.totalAmount || 0), 0);
    const totalExpenses = state.expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const netProfit = Math.max(0, totalSales - totalPurchases - totalExpenses);

    return {
      rawMaterialValuation: rmVal,
      productValuation: prdVal,
      totalInventoryValuation: rmVal + prdVal,
      totalSales,
      totalPurchases,
      totalExpenses,
      netProfit,
      lastPropagatedAt: Date.now(),
    };
  }, [state.rawMaterials, state.products, state.transactions, state.expenses, state.productionOrders, state.boms]);

  useEffect(() => {
    // Effect-based propagation subscription to force reactive propagation across dependent BDT analytics and financial tables
    if (propagatedFinancials.totalInventoryValuation >= 0) {
      try {
        window.dispatchEvent(
          new CustomEvent('erp-financials-propagated', { detail: propagatedFinancials })
        );
      } catch {
        // ignore if window event dispatch fails
      }
    }
  }, [propagatedFinancials]);

  const handleLockToViewMode = useCallback(async (reason?: string) => {
    const token = adminToken;
    setRole('Viewer');
    setAdminToken(null);
    setSessionExpiresAt(null);
    setIsPreviewActive(false);
    setDraftSettings(savedSettings);
    if (activeTab === 'admin_panel') {
      setActiveTab('dashboard');
    }
    if (token) {
      await logoutAdmin(token).catch(() => undefined);
    }
    if (reason) {
      showNotify(reason, 'error');
    } else {
      showNotify('Returned to View Only Mode.', 'success');
    }
  }, [adminToken, activeTab, savedSettings, showNotify]);

  // Automatic Admin Session Timeout Check & Activity Refresh
  useEffect(() => {
    if (role !== 'Admin' || !adminToken) return;

    const interval = window.setInterval(() => {
      if (sessionExpiresAt && Date.now() > sessionExpiresAt) {
        void handleLockToViewMode('Admin session expired. Returned to View Only Mode.');
      } else {
        void fetchAuthStatus(adminToken)
          .then((status) => {
            if (status.role !== 'Admin') {
              void handleLockToViewMode('Admin session timed out.');
            } else if (status.expiresAt) {
              setSessionExpiresAt(status.expiresAt);
            }
          })
          .catch(() => undefined);
      }
    }, 30000);

    return () => window.clearInterval(interval);
  }, [role, adminToken, sessionExpiresAt, handleLockToViewMode]);

  const handleCompanyChange = (companyId: string) => {
    const currentKey =
      activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      localStorage.setItem(currentKey, JSON.stringify(state));
      localStorage.setItem('erp_active_company_v1', companyId);
    } catch {
      // ignore
    }
    setActiveCompanyId(companyId);

    void fetchCompanyStateFromServer(companyId)
      .then((srvState) => {
        setState(srvState);
      })
      .catch(() => {
        const targetKey =
          companyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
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
      });
  };

  useEffect(() => {
    const storageKey =
      activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // ignore
    }
    void syncWorkspaceToSupabase(activeCompanyId, state).catch(() => undefined);
  }, [state, activeCompanyId]);

  useEffect(() => {
    try {
      localStorage.setItem('erp_mfg_lang_v1', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    const initial =
      activeCompanyId === 'tone-2-intl' ? INITIAL_COMPANY_B_STATE : INITIAL_COMPANY_A_STATE;
    const unsub = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        if (user.emailVerified) {
          void loadErpWorkspaceFromFirestore(user, initial)
            .then((cloudState) => {
              if (cloudState) setState(cloudState);
            })
            .catch(() => undefined);
        }
      },
      () => {
        setAccessToken(getAccessToken());
      }
    );
    return () => unsub();
  }, [activeCompanyId]);

  // Persist Admin-authorized company state mutations to server backend
  const commitAdminState = useCallback(
    (updater: (prev: ERPState) => ERPState) => {
      if (role !== 'Admin' || !adminToken) {
        showNotify('View Only Mode: Admin authentication is required to modify records.', 'error');
        return;
      }
      setState((prev) => {
        const next = updater(prev);
        void saveCompanyStateToServer(adminToken, activeCompanyId, next).catch((err) => {
          const msg = err instanceof Error ? err.message : 'Server sync failed.';
          if (msg.toLowerCase().includes('authentication')) {
            void handleLockToViewMode('Admin session expired.');
          } else {
            showNotify(msg, 'error');
          }
        });
        return next;
      });
    },
    [role, adminToken, activeCompanyId, handleLockToViewMode, showNotify]
  );

  // Sync guards to Firestore only in Admin mode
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
    if (role !== 'Admin' || !googleUser?.emailVerified) return;
    void saveErpRecordToFirestore(
      googleUser,
      kind,
      id,
      status,
      payload as Record<string, unknown>
    ).catch(() => undefined);
  };

  const removeSingleRecord = (id: string) => {
    if (role !== 'Admin' || !googleUser?.emailVerified) return;
    void deleteErpRecordFromFirestore(googleUser, id).catch(() => undefined);
  };

  // Google Sheets / Cloud Handlers (strictly Admin-guarded for writes)
  const handleGoogleLogin = async () => {
    if (role !== 'Admin') {
      showNotify('Please unlock Admin Mode to manage Workspace integrations.', 'error');
      return;
    }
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
      setSyncMessage(`Signed in to Google Workspace.${cloudMsg}`);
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
    if (role !== 'Admin' || !accessToken) return;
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
    if (role !== 'Admin' || !accessToken || !spreadsheetId) return;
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
    if (role !== 'Admin' || !accessToken || !spreadsheetId) return;
    setIsSyncBusy(true);
    setSyncError('');
    setSyncMessage('');
    try {
      const pulled = await pullErpStateFromSheet(accessToken, spreadsheetId, state);
      commitAdminState(() => pulled.state);
      setSpreadsheetTitle(pulled.title);
      setSyncMessage(`Loaded live ERP records from "${pulled.title}".`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to read from Google Sheets.');
    } finally {
      setIsSyncBusy(false);
    }
  };

  const handleCloudSync = async () => {
    if (role !== 'Admin' || !googleUser?.emailVerified) return;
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

  // Strict Admin-only Domain CRUD Handlers
  const addRawMaterial = (rm: RawMaterial) => {
    commitAdminState((prev) => ({ ...prev, rawMaterials: [rm, ...prev.rawMaterials] }));
    syncSingleRecord('raw_material', rm.id, rm.status, rm);
  };

  const updateRawMaterial = (rm: RawMaterial) => {
    commitAdminState((prev) => ({
      ...prev,
      rawMaterials: prev.rawMaterials.map((item) => (item.id === rm.id ? rm : item)),
    }));
    syncSingleRecord('raw_material', rm.id, rm.status, rm);
  };

  const deleteRawMaterial = (id: string) => {
    commitAdminState((prev) => ({
      ...prev,
      rawMaterials: prev.rawMaterials.filter((item) => item.id !== id),
    }));
    removeSingleRecord(id);
  };

  const addProduct = (product: Product) => {
    commitAdminState((prev) => ({ ...prev, products: [product, ...prev.products] }));
    syncSingleRecord('product', product.id, product.status, product);
  };

  const updateProduct = (product: Product) => {
    commitAdminState((prev) => ({
      ...prev,
      products: prev.products.map((item) => (item.id === product.id ? product : item)),
    }));
    syncSingleRecord('product', product.id, product.status, product);
  };

  const deleteProduct = (id: string) => {
    commitAdminState((prev) => ({
      ...prev,
      products: prev.products.filter((item) => item.id !== id),
    }));
    removeSingleRecord(id);
  };

  const addCategory = (category: string, subcategory: string) =>
    commitAdminState((prev) => {
      const existing = prev.productCategories[category] || [];
      const merged = existing.includes(subcategory) ? existing : [...existing, subcategory];
      return {
        ...prev,
        productCategories: { ...prev.productCategories, [category]: merged },
      };
    });

  const deleteProductCategory = (category: string, subcategory?: string) =>
    commitAdminState((prev) => {
      const nextCats = { ...prev.productCategories };
      if (!subcategory) {
        delete nextCats[category];
      } else {
        nextCats[category] = (nextCats[category] || []).filter((s) => s !== subcategory);
      }
      return { ...prev, productCategories: nextCats };
    });

  const addRawMaterialCategory = (category: string) =>
    commitAdminState((prev) => ({
      ...prev,
      rawMaterialCategories: prev.rawMaterialCategories.includes(category)
        ? prev.rawMaterialCategories
        : [...prev.rawMaterialCategories, category],
    }));

  const addWarehouse = (name: string) =>
    commitAdminState((prev) => ({
      ...prev,
      warehouses: prev.warehouses.includes(name) ? prev.warehouses : [...prev.warehouses, name],
    }));

  const renameWarehouse = (oldName: string, newName: string) => {
    if (role !== 'Admin') return;
    const res = applyRenameWarehouse(state, oldName, newName);
    if (res.error) return;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
  };

  const removeWarehouse = (targetName: string) => {
    if (role !== 'Admin') return;
    const res = applyRemoveWarehouse(state, targetName);
    if (res.error) return;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
  };

  const addCustomLowStockAlert = (alert: CustomLowStockAlert) => {
    commitAdminState((prev) => ({
      ...prev,
      customLowStockAlerts: [alert, ...(prev.customLowStockAlerts || [])],
    }));
    syncSingleRecord('low_stock_alert', alert.id, alert.active ? 'Active' : 'Inactive', alert);
  };

  const updateCustomLowStockAlert = (alert: CustomLowStockAlert) => {
    commitAdminState((prev) => ({
      ...prev,
      customLowStockAlerts: (prev.customLowStockAlerts || []).map((a) =>
        a.id === alert.id ? alert : a
      ),
    }));
    syncSingleRecord('low_stock_alert', alert.id, alert.active ? 'Active' : 'Inactive', alert);
  };

  const deleteCustomLowStockAlert = (id: string) => {
    commitAdminState((prev) => ({
      ...prev,
      customLowStockAlerts: (prev.customLowStockAlerts || []).filter((a) => a.id !== id),
    }));
    removeSingleRecord(id);
  };

  const quickRestockFromAlert = (input: QuickRestockInput): string | null => {
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyQuickRestockPurchase(state, input);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const addBOM = (bom: BillOfMaterials) => {
    commitAdminState((prev) => ({ ...prev, boms: [bom, ...prev.boms] }));
    syncSingleRecord('bom', bom.id, bom.status, bom);
  };

  const updateBOM = (bom: BillOfMaterials) => {
    commitAdminState((prev) => ({
      ...prev,
      boms: prev.boms.map((b) => (b.id === bom.id ? bom : b)),
    }));
    syncSingleRecord('bom', bom.id, bom.status, bom);
  };

  const deleteBOM = (id: string) => {
    commitAdminState((prev) => ({ ...prev, boms: prev.boms.filter((b) => b.id !== id) }));
    removeSingleRecord(id);
  };

  const syncBomCostToProduct = (productId: string, unitCost: number) =>
    commitAdminState((prev) => ({
      ...prev,
      products: prev.products.map((p) =>
        p.id === productId
          ? { ...p, productionCost: unitCost, updatedAt: new Date().toISOString() }
          : p
      ),
    }));

  const updateProductionOrder = (order: ProductionOrder) => {
    commitAdminState((prev) => ({
      ...prev,
      productionOrders: prev.productionOrders.map((o) => (o.id === order.id ? order : o)),
    }));
    syncSingleRecord('production_order', order.id, order.status, order);
  };

  const createProductionOrder = (order: ProductionOrder) => {
    commitAdminState((prev) => ({ ...prev, productionOrders: [order, ...prev.productionOrders] }));
    syncSingleRecord('production_order', order.id, order.status, order);
  };

  const startProductionOrder = (orderId: string): string | null => {
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyStartProduction(state, orderId);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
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
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyCompleteProduction(state, orderId, actualProducedQty, wastageQty, completedDate);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const cancelProductionOrder = (orderId: string) => {
    commitAdminState((prev) => ({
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
    commitAdminState((prev) => ({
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
    if (role !== 'Admin') return '';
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

  const recordTransaction = (tx: StockTransaction): string | null => {
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyRecordTransaction(state, tx);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const updateTransaction = (tx: StockTransaction): string | null => {
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyUpdateTransaction(state, tx);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const settleTransaction = (
    txId: string,
    addPayment?: { date: string; amount: number; note?: string }
  ) => {
    if (role !== 'Admin') return;
    const existing = state.transactions.find((tx) => tx.id === txId);
    if (!existing) return;

    let updatedTx: StockTransaction;
    if (addPayment && addPayment.amount > 0) {
      const nextPaid = Math.min(
        existing.totalAmount,
        Math.round((existing.paidAmount + addPayment.amount) * 100) / 100
      );
      const nextStatus: StockTransaction['paymentStatus'] =
        nextPaid >= existing.totalAmount ? 'Paid' : nextPaid > 0 ? 'Partial' : 'Pending';
      updatedTx = {
        ...existing,
        paidAmount: nextPaid,
        paymentStatus: nextStatus,
        paymentHistory: [
          ...(existing.paymentHistory || []),
          {
            date: addPayment.date || getTodayISO(),
            amount: Math.round(addPayment.amount * 100) / 100,
            note: addPayment.note,
          },
        ],
      };
    } else {
      const remaining = Math.max(0, Math.round((existing.totalAmount - existing.paidAmount) * 100) / 100);
      updatedTx = {
        ...existing,
        paymentStatus: 'Paid',
        paidAmount: existing.totalAmount,
        paymentHistory:
          remaining > 0
            ? [
                ...(existing.paymentHistory || []),
                {
                  date: getTodayISO(),
                  amount: remaining,
                  note: 'Full settlement',
                },
              ]
            : existing.paymentHistory,
      };
    }

    commitAdminState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((tx) => (tx.id === txId ? updatedTx : tx)),
    }));
    syncSingleRecord('transaction', updatedTx.id, updatedTx.paymentStatus, updatedTx);
  };

  const deleteTransaction = (txId: string) => {
    commitAdminState((prev) => applyDeleteTransaction(prev, txId));
    removeSingleRecord(txId);
  };

  const recordExpense = (exp: ExpenseRecord) => {
    commitAdminState((prev) => ({ ...prev, expenses: [exp, ...prev.expenses] }));
    syncSingleRecord('expense', exp.id, exp.status, exp);
  };

  const updateExpense = (exp: ExpenseRecord): string | null => {
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyUpdateExpense(state, exp);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
    syncSingleRecord('expense', exp.id, exp.status, exp);
    return null;
  };

  const deleteExpense = (expId: string) => {
    commitAdminState((prev) => ({ ...prev, expenses: prev.expenses.filter((e) => e.id !== expId) }));
    removeSingleRecord(expId);
  };

  const transferStock = (input: WarehouseTransferInput): string | null => {
    if (role !== 'Admin') return 'Admin Mode required.';
    const res = applyWarehouseTransfer(state, input);
    if (res.error) return res.error;
    commitAdminState(() => res.nextState);
    if (googleUser?.emailVerified) {
      void syncFullWorkspaceToFirestore(googleUser, res.nextState).catch(() => undefined);
    }
    return null;
  };

  const resetWorkspace = () => {
    if (role !== 'Admin') return;
    const initial = activeCompanyId === 'tone-2-intl' ? INITIAL_COMPANY_B_STATE : INITIAL_COMPANY_A_STATE;
    const storageKey =
      activeCompanyId === 'tone-2-intl' ? 'erp_state_tone_2_intl_v1' : 'erp_state_tone_intl_v1';
    localStorage.removeItem(storageKey);
    commitAdminState(() => initial);
    showNotify('Restored active company demo dataset.', 'success');
  };

  const clearWorkspace = () => {
    if (role !== 'Admin') return;
    commitAdminState((prev) => ({
      ...prev,
      rawMaterials: [],
      products: [],
      boms: [],
      productionOrders: [],
      transactions: [],
      expenses: [],
      customLowStockAlerts: [],
    }));
    showNotify('Active company workspace cleared to ৳ 0.00.', 'success');
  };

  // Admin Settings Handlers
  const handleSaveSettings = async (next: SystemSettings) => {
    if (role !== 'Admin' || !adminToken) return;
    try {
      const saved = await saveSystemSettings(adminToken, next);
      setSavedSettings(saved);
      setDraftSettings(saved);
      setIsPreviewActive(false);
      if (saved.notifications.enableSoundChime) playSubtleChime();
      showNotify('System & UI customization saved permanently.', 'success');
    } catch (err) {
      showNotify(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    }
  };

  const handleResetSettings = async () => {
    if (role !== 'Admin' || !adminToken) return;
    try {
      const reset = await resetSystemSettings(adminToken);
      setSavedSettings(reset);
      setDraftSettings(reset);
      setIsPreviewActive(false);
      showNotify('All system settings restored to factory defaults.', 'success');
    } catch (err) {
      showNotify(err instanceof Error ? err.message : 'Reset failed.', 'error');
    }
  };

  const handleQuickThemeToggle = async () => {
    const nextMode = effectiveSettings.appearance.themeMode === 'dark' ? 'light' : 'dark';
    const updated: SystemSettings = {
      ...savedSettings,
      appearance: { ...savedSettings.appearance, themeMode: nextMode },
    };
    setSavedSettings(updated);
    setDraftSettings(updated);
    if (role === 'Admin' && adminToken) {
      await saveSystemSettings(adminToken, updated).catch(() => undefined);
    }
  };

  const iconStyle = effectiveSettings.appearance.iconStyle;

  const navItems = useMemo(() => {
    const vis = effectiveSettings.navigation.visibleModules;
    const list: Array<{ id: NavigationTab; label: string; icon: React.ReactNode }> = [
      {
        id: 'dashboard',
        label: t(lang, 'navDashboard'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="ocean" size="sm">
            <LayoutDashboard className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'sales',
        label: t(lang, 'navSales'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="emerald" size="sm">
            <TrendingUp className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'purchases',
        label: t(lang, 'navPurchases'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="indigo" size="sm">
            <ShoppingCart className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'raw_materials',
        label: t(lang, 'navRawMaterials'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="amber" size="sm">
            <Boxes className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'products',
        label: t(lang, 'navProducts'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="indigo" size="sm">
            <Package className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'bom',
        label: t(lang, 'navBOM'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="slate" size="sm">
            <ClipboardList className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'production',
        label: t(lang, 'navProduction'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="emerald" size="sm">
            <Factory className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'transactions',
        label: t(lang, 'navTransactions'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="ocean" size="sm">
            <ArrowLeftRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
      {
        id: 'sheets_sync',
        label: t(lang, 'navSheetsSync'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="emerald" size="sm">
            <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      },
    ];

    const filtered = list.filter((item) => {
      if (item.id === 'sheets_sync' && role === 'Viewer' && !effectiveSettings.permissions.viewModeCanAccessSheetsView) {
        return false;
      }
      return vis[item.id as Exclude<NavigationTab, 'admin_panel'>] !== false;
    });

    if (role === 'Admin') {
      filtered.push({
        id: 'admin_panel',
        label: t(lang, 'navAdminPanel'),
        icon: (
          <ModernIcon styleMode={iconStyle} tone="indigo" size="sm">
            <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
          </ModernIcon>
        ),
      });
    }

    return filtered;
  }, [effectiveSettings, iconStyle, lang, role]);

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label || t(lang, 'navDashboard');
  const activeCompanyConfig = COMPANY_CONFIGS.find((c) => c.id === activeCompanyId) || COMPANY_CONFIGS[0];
  const displayCompanyName =
    activeCompanyId === 'tone-2-intl'
      ? effectiveSettings.general.companyBName
      : effectiveSettings.general.companyAName;

  const isTopTabsLayout = effectiveSettings.navigation.layout === 'top-tabs';
  const sidebarWidthClass =
    effectiveSettings.navigation.sidebarStyle === 'compact-rail' ? 'w-56' : 'w-64';

  return (
    <div className="relative flex min-h-screen overflow-x-hidden text-slate-900 dark:text-slate-100">
      {/* Ambient Watercolor Caustic Reflections */}
      {effectiveSettings.appearance.watercolorEffects && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <div className="liquid-caustic-a absolute -left-24 -top-24 h-96 w-96 rounded-full" />
          <div className="liquid-caustic-b absolute -right-24 top-[14%] h-[28rem] w-[28rem] rounded-full" />
          <div className="liquid-caustic-c absolute -bottom-24 left-[28%] h-[26rem] w-[26rem] rounded-full" />
        </div>
      )}

      {/* Desktop Sidebar (unless Top-Tabs layout selected by Admin) */}
      {!isTopTabsLayout && (
        <aside className={`liquid-glass-sidebar hidden shrink-0 flex-col lg:flex ${sidebarWidthClass}`}>
          <div className="flex h-16 items-center border-b border-white/60 px-5 dark:border-slate-800/80">
            <span className="truncate font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {effectiveSettings.general.systemTitle || t(lang, 'appTitle')}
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
                  className={`liquid-drop-nav flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-semibold whitespace-nowrap ${
                    active
                      ? 'liquid-drop-primary text-white'
                      : 'text-slate-700 hover:bg-white/70 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/60 dark:hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-white/60 p-4 text-xs dark:border-slate-800/80">
            <div className="liquid-glass-subsurface p-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {displayCompanyName}
              </div>
              <div
                className={`mt-1 font-semibold ${
                  role === 'Admin'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {role === 'Admin' ? t(lang, 'adminMode') : t(lang, 'viewOnlyMode')}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {effectiveSettings.general.currencySymbol} BDT · {effectiveSettings.general.dateFormat}
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="liquid-glass-backdrop fixed inset-0"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="liquid-glass-sidebar liquid-modal-enter relative z-10 flex w-64 flex-col shadow-2xl">
            <div className="flex h-14 items-center justify-between border-b border-white/60 px-4 dark:border-slate-800">
              <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                {effectiveSettings.general.shortBrand}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="liquid-drop-icon p-1.5 text-slate-600 dark:text-slate-300"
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
                  className={`liquid-drop-nav flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-semibold ${
                    activeTab === item.id
                      ? 'liquid-drop-primary text-white'
                      : 'text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </nav>
            <div className="space-y-2.5 border-t border-white/60 p-3 dark:border-slate-800">
              {role === 'Viewer' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setAuthModalOpen(true);
                  }}
                  className="liquid-drop-primary flex w-full items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold"
                >
                  <Lock className="h-3.5 w-3.5" /> {t(lang, 'switchToAdmin')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void handleLockToViewMode();
                  }}
                  className="liquid-drop-danger flex w-full items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold"
                >
                  <Lock className="h-3.5 w-3.5" /> {t(lang, 'logoutToView')}
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Workspace Header */}
        <header className="liquid-glass-header sticky top-0 z-30 flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="liquid-drop-icon p-2 text-slate-700 lg:hidden dark:text-slate-200"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 truncate text-xs text-slate-500 dark:text-slate-400">
              <span className="hidden font-semibold text-slate-900 sm:inline dark:text-slate-100 whitespace-nowrap">
                {effectiveSettings.general.shortBrand}
              </span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900 sm:text-base dark:text-slate-100">
                {activeNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Language Switcher: English / Bangla / Chinese */}
            <div
              role="group"
              aria-label="Interface language switcher"
              className="liquid-glass-subsurface hidden items-center gap-0.5 p-1 md:flex"
            >
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  lang === 'en' ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                }`}
              >
                <Globe className="h-3 w-3" /> EN
              </button>
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  lang === 'bn' ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('zh')}
                className={`px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  lang === 'zh' ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                }`}
              >
                中文
              </button>
            </div>

            {/* Company Selector Switcher */}
            {effectiveSettings.navigation.showCompanyBadge && (
              <div className="flex items-center gap-1.5">
                <select
                  id="company-select"
                  aria-label="Select active company"
                  value={activeCompanyId}
                  onChange={(e) => handleCompanyChange(e.target.value)}
                  className="liquid-input px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap"
                >
                  {COMPANY_CONFIGS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.shortName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Theme Quick Toggle */}
            <button
              type="button"
              onClick={() => void handleQuickThemeToggle()}
              aria-label="Toggle dark and light theme"
              title={effectiveSettings.appearance.themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="liquid-drop-icon p-2 text-slate-700 dark:text-slate-200"
            >
              {effectiveSettings.appearance.themeMode === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-700" />
              )}
            </button>

            {/* Strict Two-Mode Access Control: VIEW MODE vs ADMIN MODE */}
            {role === 'Viewer' ? (
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 text-[11px] font-semibold text-amber-700 sm:inline-flex dark:text-amber-300 whitespace-nowrap">
                  <Eye className="h-3.5 w-3.5" />
                  {t(lang, 'viewOnlyMode')}
                </span>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="liquid-drop-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>{t(lang, 'switchToAdmin')}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('admin_panel')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                    activeTab === 'admin_panel' ? 'liquid-drop-primary' : 'liquid-drop-glass'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden sm:inline">{t(lang, 'adminMode')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleLockToViewMode()}
                  title={t(lang, 'logoutToView')}
                  className="liquid-drop-danger inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Logout</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Optional Top-Tabs Navigation Bar when Admin selects Top Navigation Layout */}
        {isTopTabsLayout && (
          <nav
            aria-label="Top ERP Module Bar"
            className="hidden items-center gap-1.5 overflow-x-auto border-b border-white/50 bg-white/40 px-6 py-2 backdrop-blur-md lg:flex dark:border-slate-800 dark:bg-slate-900/50"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                    active ? 'liquid-drop-tab-active' : 'liquid-drop-tab'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6">
          <div key={activeTab} className="liquid-panel-enter mx-auto max-w-[1440px]">
            {activeTab === 'dashboard' && (
              <DashboardView
                state={state}
                lang={lang}
                role={role}
                settings={effectiveSettings}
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

            {activeTab === 'sales' && (
              <SalesManager
                transactions={state.transactions}
                products={state.products}
                rawMaterials={state.rawMaterials}
                warehouses={state.warehouses}
                marketingPersonnel={
                  effectiveSettings.general.marketingPersonnel?.length
                    ? effectiveSettings.general.marketingPersonnel
                    : DEFAULT_MARKETING_PERSONNEL
                }
                companyName={displayCompanyName}
                lang={lang}
                role={role}
                onRecordSale={recordTransaction}
                onUpdateSale={updateTransaction}
                onDeleteSale={deleteTransaction}
                onSettleSale={settleTransaction}
                onOpenMarketingSettings={
                  role === 'Admin' ? () => setActiveTab('admin_panel') : undefined
                }
              />
            )}

            {activeTab === 'purchases' && (
              <PurchaseManager
                transactions={state.transactions}
                rawMaterials={state.rawMaterials}
                products={state.products}
                warehouses={state.warehouses}
                companyName={displayCompanyName}
                lang={lang}
                role={role}
                onRecordPurchase={recordTransaction}
                onUpdatePurchase={updateTransaction}
                onCreateCustomCatalogItem={createCustomCatalogItem}
                onSettlePurchase={(txId) => settleTransaction(txId)}
                onDeletePurchase={deleteTransaction}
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

            {activeTab === 'admin_panel' && role === 'Admin' && (
              <AdminPanel
                savedSettings={savedSettings}
                draftSettings={draftSettings}
                isPreviewActive={isPreviewActive}
                adminToken={adminToken}
                managedByEnv={authManagedByEnv}
                sessionExpiresAt={sessionExpiresAt}
                activeCompanyName={displayCompanyName}
                onDraftChange={setDraftSettings}
                onTogglePreview={setIsPreviewActive}
                onSave={handleSaveSettings}
                onResetDefaults={handleResetSettings}
                onCancelDraft={() => {
                  setDraftSettings(savedSettings);
                  setIsPreviewActive(false);
                }}
                onLogout={() => void handleLockToViewMode()}
                onRestoreBackupData={(companies, restoredSettings) => {
                  if (restoredSettings) {
                    setSavedSettings(restoredSettings);
                    setDraftSettings(restoredSettings);
                  }
                  if (companies[activeCompanyId]) {
                    setState(companies[activeCompanyId]);
                  }
                  showNotify('Backup data restored across companies.', 'success');
                }}
                onResetActiveCompany={resetWorkspace}
                onClearActiveCompany={clearWorkspace}
                onNotify={showNotify}
              />
            )}
          </div>
        </main>
      </div>

      {/* Password-Protected Admin Authentication Modal */}
      <AdminAuthModal
        open={authModalOpen}
        needsSetup={authNeedsSetup}
        managedByEnv={authManagedByEnv}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token, expiresAt) => {
          setAdminToken(token);
          setSessionExpiresAt(expiresAt);
          setRole('Admin');
          setAuthNeedsSetup(false);
          setAuthModalOpen(false);
          showNotify('Admin Mode unlocked. All administrative controls enabled.', 'success');
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-semibold shadow-xl backdrop-blur-xl ${
            toast.kind === 'error'
              ? 'border-rose-300 bg-rose-50/95 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/90 dark:text-rose-200'
              : 'border-emerald-300 bg-white/95 text-slate-900 dark:border-emerald-500/40 dark:bg-slate-900/95 dark:text-slate-100'
          }`}
        >
          <CheckCircle2
            className={`h-4 w-4 shrink-0 ${
              toast.kind === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          />
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

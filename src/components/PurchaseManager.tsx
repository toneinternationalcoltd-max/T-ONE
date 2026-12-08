import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit2,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Language,
  Product,
  RawMaterial,
  StockTransaction,
  UserRole,
} from '../types/erp';
import {
  canPerformRoleAction,
  formatBDT,
  formatDateDDMMYYYY,
  formatNumber,
  generateNextCode,
  getTodayISO,
} from '../utils/erpCalculations';
import { t } from '../utils/i18n';
import { exportRowsToExcel, exportTableToPDF } from '../services/exportService';
import { evaluateErpDecision, type ErpDecisionResult } from '../services/erpAiService';
import { ConfirmDialog } from './ConfirmDialog';

interface CustomCatalogDraft {
  name: string;
  unit: string;
  price: number;
  warehouse: string;
  initialStock: number;
}

interface PurchaseManagerProps {
  transactions: StockTransaction[];
  rawMaterials: RawMaterial[];
  products: Product[];
  warehouses: string[];
  companyName: string;
  lang: Language;
  role: UserRole;
  onRecordPurchase: (tx: StockTransaction) => string | null;
  onUpdatePurchase: (tx: StockTransaction) => string | null;
  onCreateCustomCatalogItem?: (
    pool: 'raw_material' | 'product',
    draft: CustomCatalogDraft
  ) => string;
  onSettlePurchase: (txId: string) => void;
  onDeletePurchase: (txId: string) => void;
}

export const PurchaseManager: React.FC<PurchaseManagerProps> = ({
  transactions,
  rawMaterials,
  products,
  warehouses,
  companyName,
  lang,
  role,
  onRecordPurchase,
  onUpdatePurchase,
  onCreateCustomCatalogItem,
  onSettlePurchase,
  onDeletePurchase,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Paid' | 'Partial' | 'Pending'>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<StockTransaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StockTransaction | null>(null);
  const [formError, setFormError] = useState('');

  // Form state
  const [itemType, setItemType] = useState<'raw_material' | 'product'>('raw_material');
  const [useCustomItem, setUseCustomItem] = useState(false);
  const [itemId, setItemId] = useState(rawMaterials[0]?.id || '');
  const [customItemName, setCustomItemName] = useState('');
  const [customUnit, setCustomUnit] = useState('KG');
  const [saveToCatalog, setSaveToCatalog] = useState(false);
  const [quantity, setQuantity] = useState('100');
  const [unitPrice, setUnitPrice] = useState('140');
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(getTodayISO());
  const [warehouse, setWarehouse] = useState(warehouses[0] || '');
  const [notes, setNotes] = useState('');

  // AI Triage
  const [triageLabel, setTriageLabel] = useState('');
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageError, setTriageError] = useState('');
  const [triageResult, setTriageResult] = useState<ErpDecisionResult | null>(null);
  const [triageOpen, setTriageOpen] = useState(false);

  const canWrite =
    canPerformRoleAction(role, 'edit_inventory') || canPerformRoleAction(role, 'manage_finance');
  const canDelete = canPerformRoleAction(role, 'delete_records');

  const purchaseTransactions = useMemo(
    () => transactions.filter((tx) => tx.type === 'Purchase'),
    [transactions]
  );

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchaseTransactions.filter((tx) => {
      if (statusFilter !== 'ALL' && tx.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        tx.refNumber.toLowerCase().includes(q) ||
        tx.itemName.toLowerCase().includes(q) ||
        tx.counterparty.toLowerCase().includes(q) ||
        tx.warehouse.toLowerCase().includes(q)
      );
    });
  }, [purchaseTransactions, search, statusFilter]);

  const summary = useMemo(() => {
    let total = 0;
    let paid = 0;
    let due = 0;
    for (const tx of filteredPurchases) {
      total += tx.totalAmount;
      paid += tx.paidAmount;
      due += Math.max(0, tx.totalAmount - tx.paidAmount);
    }
    return { count: filteredPurchases.length, total, paid, due };
  }, [filteredPurchases]);

  const openCreateModal = () => {
    if (!canWrite) return;
    setEditingTx(null);
    setItemType('raw_material');
    const firstRm = rawMaterials[0];
    setUseCustomItem(!firstRm);
    setItemId(firstRm?.id || '');
    setCustomItemName(firstRm?.name || '');
    setCustomUnit(firstRm?.unit || 'KG');
    setSaveToCatalog(false);
    setQuantity('100');
    setUnitPrice(firstRm ? String(firstRm.purchasePrice) : '0');
    setSupplierName(firstRm?.supplierName || '');
    setSupplierPhone(firstRm?.supplierContact || '');
    setPaidAmount('');
    setPurchaseDate(getTodayISO());
    setWarehouse(firstRm?.warehouse || warehouses[0] || '');
    setNotes('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (tx: StockTransaction) => {
    if (!canWrite) return;
    setEditingTx(tx);
    setItemType(tx.itemType);
    const matched =
      tx.itemType === 'raw_material'
        ? rawMaterials.some((r) => r.id === tx.itemId)
        : products.some((p) => p.id === tx.itemId);
    setUseCustomItem(!matched || tx.itemId.startsWith('custom-'));
    setItemId(matched ? tx.itemId : '');
    setCustomItemName(tx.itemName);
    setCustomUnit(tx.unit);
    setSaveToCatalog(false);
    setQuantity(String(tx.quantity));
    setUnitPrice(String(tx.unitPrice));
    setSupplierName(tx.counterparty);
    setSupplierPhone(tx.dealerPhone || '');
    setPaidAmount(String(tx.paidAmount));
    setPurchaseDate(tx.date);
    setWarehouse(tx.warehouse || warehouses[0] || '');
    setNotes(tx.notes);
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const qty = parseFloat(quantity);
    const price = parseFloat(unitPrice);
    if (!Number.isFinite(qty) || qty <= 0) {
      setFormError('Quantity must be greater than zero.');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setFormError('Unit price must be non-negative.');
      return;
    }

    let resolvedId = itemId;
    let resolvedName = customItemName.trim();
    let resolvedUnit = customUnit.trim() || (itemType === 'raw_material' ? 'KG' : 'PCS');

    if (useCustomItem) {
      if (!resolvedName) {
        setFormError('Please enter item name.');
        return;
      }
      if (!editingTx && saveToCatalog && onCreateCustomCatalogItem) {
        resolvedId = onCreateCustomCatalogItem(itemType, {
          name: resolvedName,
          unit: resolvedUnit,
          price,
          warehouse,
          initialStock: 0,
        });
      } else {
        resolvedId = editingTx?.itemId.startsWith('custom-')
          ? editingTx.itemId
          : `custom-${Date.now()}`;
      }
    } else {
      const cat =
        itemType === 'raw_material'
          ? rawMaterials.find((r) => r.id === itemId)
          : products.find((p) => p.id === itemId);
      if (!cat) {
        setFormError('Select a valid catalog item or switch to Custom Item.');
        return;
      }
      resolvedId = cat.id;
      resolvedName = resolvedName || cat.name;
      resolvedUnit = resolvedUnit || cat.unit;
    }

    const total = Math.round(qty * price * 100) / 100;
    const paid =
      paidAmount.trim() === ''
        ? total
        : Math.max(0, Math.min(total, parseFloat(paidAmount) || 0));
    const paymentStatus: StockTransaction['paymentStatus'] =
      paid >= total ? 'Paid' : paid > 0 ? 'Partial' : 'Pending';

    const payload: StockTransaction = {
      id: editingTx ? editingTx.id : `pur-${Date.now()}`,
      refNumber: editingTx
        ? editingTx.refNumber
        : generateNextCode('PUR-', transactions.map((t) => t.refNumber)),
      date: purchaseDate || getTodayISO(),
      type: 'Purchase',
      itemType,
      itemId: resolvedId,
      itemName: resolvedName,
      quantity: qty,
      unit: resolvedUnit,
      unitPrice: price,
      totalAmount: total,
      counterparty: supplierName.trim() || 'Supplier',
      dealerPhone: supplierPhone.trim(),
      paymentStatus,
      paidAmount: paid,
      warehouse: warehouse || warehouses[0] || '',
      notes: notes.trim(),
    };

    const err = editingTx ? onUpdatePurchase(payload) : onRecordPurchase(payload);
    if (err) {
      setFormError(err);
      return;
    }
    setModalOpen(false);
  };

  const handleExportXLSX = () => {
    exportRowsToExcel(
      'Purchases_Register',
      filteredPurchases.map((tx) => ({
        Ref: tx.refNumber,
        Date: formatDateDDMMYYYY(tx.date),
        Pool: tx.itemType === 'raw_material' ? 'Raw Material' : 'Product',
        Item: tx.itemName,
        Supplier: tx.counterparty,
        Quantity: tx.quantity,
        Unit: tx.unit,
        Unit_Cost_BDT: tx.unitPrice,
        Total_BDT: tx.totalAmount,
        Paid_BDT: tx.paidAmount,
        Payable_Due_BDT: Math.max(0, tx.totalAmount - tx.paidAmount),
        Status: tx.paymentStatus,
      })),
      'T_ONE_Purchases_Register.xlsx'
    );
  };

  const handleExportPDF = () => {
    exportTableToPDF(
      `${companyName} — Purchases & Supplier Buying Register`,
      `Orders: ${filteredPurchases.length} | Total Value: BDT ${formatNumber(summary.total)}`,
      ['Ref', 'Date', 'Item', 'Supplier', 'Qty', 'Total (BDT)', 'Paid (BDT)', 'Status'],
      filteredPurchases.map((tx) => [
        tx.refNumber,
        formatDateDDMMYYYY(tx.date),
        tx.itemName,
        tx.counterparty,
        `${tx.quantity} ${tx.unit}`,
        formatNumber(tx.totalAmount),
        formatNumber(tx.paidAmount),
        tx.paymentStatus,
      ]),
      'T_ONE_Purchases_Register.pdf'
    );
  };

  const runDecisionTriage = async (tx: StockTransaction) => {
    setTriageLabel(tx.refNumber);
    setTriageResult(null);
    setTriageError('');
    setTriageLoading(true);
    setTriageOpen(true);
    try {
      const result = await evaluateErpDecision('transaction', tx as unknown as Record<string, unknown>, {
        totalProducts: products.length,
        totalRawMaterials: rawMaterials.length,
        currency: 'BDT',
      });
      setTriageResult(result);
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Unable to run AI Triage.');
    } finally {
      setTriageLoading(false);
    }
  };

  const previewTotal = (parseFloat(quantity) || 0) * (parseFloat(unitPrice) || 0);

  return (
    <div className="space-y-5">
      {/* Dedicated Purchases KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="liquid-glass-card p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Purchase Entries</div>
          <div className="mt-1 font-mono-num text-lg font-bold text-slate-900 dark:text-slate-100">{summary.count}</div>
        </div>
        <div className="liquid-glass-card p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Purchased</div>
          <div className="mt-1 font-mono-num text-lg font-bold text-slate-900 dark:text-slate-100">{formatBDT(summary.total)}</div>
        </div>
        <div className="liquid-glass-card p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Paid to Suppliers</div>
          <div className="mt-1 font-mono-num text-lg font-bold text-emerald-700 dark:text-emerald-400">{formatBDT(summary.paid)}</div>
        </div>
        <div className="liquid-glass-card p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Supplier Payable Due</div>
          <div className="mt-1 font-mono-num text-lg font-bold text-amber-700 dark:text-amber-400">{formatBDT(summary.due)}</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="liquid-glass-card p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="liquid-glass-subsurface flex items-center gap-1 p-1">
              {(['ALL', 'Paid', 'Partial', 'Pending'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-xl px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                    statusFilter === st ? 'liquid-drop-tab-active' : 'liquid-drop-tab text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {st === 'ALL' ? 'All Purchases' : st}
                </button>
              ))}
            </div>

            <div className="relative w-full min-w-0 sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ref, material, supplier..."
                aria-label="Search purchase orders"
                className="liquid-input w-full py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleExportXLSX} className="liquid-drop-glass px-2.5 py-1.5 text-xs font-medium">
              <FileSpreadsheet className="mr-1 inline h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" /> XLSX
            </button>
            <button type="button" onClick={handleExportPDF} className="liquid-drop-glass px-2.5 py-1.5 text-xs font-medium">
              <FileText className="mr-1 inline h-3.5 w-3.5" /> PDF
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={openCreateModal}
                className="liquid-drop-primary px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="mr-1 inline h-3.5 w-3.5" /> New Purchase Entry
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Purchases Table */}
      <div className="liquid-table-wrap overflow-hidden">
        <div className="divide-y divide-sky-900/15 dark:divide-slate-700/60 md:hidden">
          {filteredPurchases.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No purchase entries found.</div>
          ) : (
            filteredPurchases.map((tx) => {
              const due = Math.max(0, tx.totalAmount - tx.paidAmount);
              return (
                <div key={tx.id} className="space-y-2 p-4 text-xs">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-mono-num font-bold text-indigo-700 dark:text-indigo-300">{tx.refNumber}</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{tx.itemName}</div>
                      <div className="text-[11px] text-slate-500">Supplier: {tx.counterparty}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono-num font-bold">{formatBDT(tx.totalAmount)}</div>
                      <div className="text-[11px] text-slate-500">{formatDateDDMMYYYY(tx.date)}</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span>{formatNumber(tx.quantity, 2)} {tx.unit}</span>
                    <div className="flex items-center gap-1.5">
                      {due > 0 ? (
                        <button type="button" onClick={() => onSettlePurchase(tx.id)} className="liquid-drop-glass px-2 py-0.5 text-[11px]">
                          Mark Paid
                        </button>
                      ) : (
                        <span className="text-emerald-600 font-semibold">Paid</span>
                      )}
                      {canWrite && (
                        <button type="button" onClick={() => openEditModal(tx)} aria-label={`Edit ${tx.refNumber}`} className="liquid-drop-icon p-1.5">
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" onClick={() => setDeleteTarget(tx)} aria-label={`Delete ${tx.refNumber}`} className="liquid-drop-icon p-1.5 text-rose-500">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs">
            <thead className="liquid-thead text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-4 py-3 font-semibold">Purchase Ref</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Purchased Item</th>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 text-right font-semibold">Qty</th>
                <th className="px-4 py-3 text-right font-semibold">Unit Cost</th>
                <th className="px-4 py-3 text-right font-semibold">Total (BDT)</th>
                <th className="px-4 py-3 font-semibold">Payment</th>
                <th className="px-4 py-3 text-right font-semibold">{t(lang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sky-900/10 dark:divide-slate-700/60">
              {filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-500">
                    No purchase entries recorded yet.
                  </td>
                </tr>
              ) : (
                filteredPurchases.map((tx) => {
                  const due = Math.max(0, tx.totalAmount - tx.paidAmount);
                  return (
                    <tr key={tx.id} className="transition-colors hover:bg-white/60 dark:hover:bg-slate-800/45">
                      <td className="px-4 py-3 font-mono-num font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                        {tx.refNumber}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDateDDMMYYYY(tx.date)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{tx.itemName}</div>
                        <div className="text-[11px] text-slate-500">{tx.warehouse}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{tx.counterparty}</td>
                      <td className="px-4 py-3 text-right font-mono-num whitespace-nowrap">
                        {formatNumber(tx.quantity, 2)} {tx.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num whitespace-nowrap">
                        {formatBDT(tx.unitPrice)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold whitespace-nowrap">
                        {formatBDT(tx.totalAmount)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {tx.paymentStatus === 'Paid' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Paid
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-num font-medium text-amber-700 dark:text-amber-400">
                              Due {formatBDT(due)}
                            </span>
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => onSettlePurchase(tx.id)}
                                className="liquid-drop-glass px-2 py-0.5 text-[11px] font-medium"
                              >
                                Mark Paid
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => runDecisionTriage(tx)}
                            aria-label={`AI Triage ${tx.refNumber}`}
                            className="liquid-drop-icon p-1.5 text-slate-500 hover:text-blue-700"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditModal(tx)}
                              aria-label={`Edit ${tx.refNumber}`}
                              className="liquid-drop-icon p-1.5 text-slate-500 hover:text-blue-700"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(tx)}
                              aria-label={`Void ${tx.refNumber}`}
                              className="liquid-drop-icon p-1.5 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Purchase Modal */}
      {canWrite && modalOpen && (
        <div
          className="liquid-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purchase-modal-title"
        >
          <div className="liquid-glass-modal liquid-modal-enter flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between border-b border-white/60 px-4 py-3 sm:px-6 dark:border-slate-700/70">
              <h3 id="purchase-modal-title" className="text-base font-semibold">
                {editingTx ? `Edit Purchase (${editingTx.refNumber})` : 'Record New Purchase'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close purchase modal" className="liquid-drop-icon p-1.5">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-6">
              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs text-rose-700">
                  {formError}
                </div>
              )}

              <div>
                <label htmlFor="pur-pool" className="block text-xs font-medium">Inventory Pool</label>
                <select
                  id="pur-pool"
                  value={itemType}
                  onChange={(e) => {
                    const next = e.target.value as 'raw_material' | 'product';
                    setItemType(next);
                    const first = next === 'raw_material' ? rawMaterials[0] : products[0];
                    setItemId(first?.id || '');
                    if (first) {
                      setCustomItemName(first.name);
                      setCustomUnit(first.unit);
                      setUnitPrice(
                        String(next === 'raw_material' ? (first as RawMaterial).purchasePrice : (first as Product).productionCost)
                      );
                    }
                  }}
                  className="liquid-input mt-1 w-full px-3 py-2 text-xs"
                >
                  <option value="raw_material">Raw Material</option>
                  <option value="product">Finished Product</option>
                </select>
              </div>

              <div className="liquid-glass-subsurface space-y-2.5 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Item Selection</span>
                  <div className="inline-flex gap-1">
                    <button
                      type="button"
                      onClick={() => setUseCustomItem(false)}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium ${!useCustomItem ? 'liquid-drop-tab-active' : 'liquid-drop-tab'}`}
                    >
                      Catalog Item
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseCustomItem(true)}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium ${useCustomItem ? 'liquid-drop-tab-active' : 'liquid-drop-tab'}`}
                    >
                      Custom Item
                    </button>
                  </div>
                </div>

                {!useCustomItem && (
                  <select
                    value={itemId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setItemId(nextId);
                      const found =
                        itemType === 'raw_material'
                          ? rawMaterials.find((r) => r.id === nextId)
                          : products.find((p) => p.id === nextId);
                      if (found) {
                        setCustomItemName(found.name);
                        setCustomUnit(found.unit);
                        setUnitPrice(
                          String(
                            itemType === 'raw_material'
                              ? (found as RawMaterial).purchasePrice
                              : (found as Product).productionCost
                          )
                        );
                        if (found.warehouse) setWarehouse(found.warehouse);
                      }
                    }}
                    className="liquid-input w-full px-2.5 py-2 text-xs"
                  >
                    {(itemType === 'raw_material' ? rawMaterials : products).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.code} · {it.name} (Stock: {it.currentStock} {it.unit})
                      </option>
                    ))}
                  </select>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={customItemName}
                      onChange={(e) => setCustomItemName(e.target.value)}
                      placeholder="Item name *"
                      className="liquid-input w-full px-2.5 py-2 text-xs"
                    />
                  </div>
                  <input
                    type="text"
                    value={customUnit}
                    onChange={(e) => setCustomUnit(e.target.value)}
                    placeholder="Unit"
                    className="liquid-input w-full px-2.5 py-2 text-xs"
                  />
                </div>

                {useCustomItem && !editingTx && onCreateCustomCatalogItem && (
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={saveToCatalog}
                      onChange={(e) => setSaveToCatalog(e.target.checked)}
                    />
                    <span>Also add this custom item to catalog</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium">Qty *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="liquid-input mt-1 w-full px-2.5 py-2 font-mono-num text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Unit Cost (BDT)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    className="liquid-input mt-1 w-full px-2.5 py-2 font-mono-num text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Paid (BDT)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    placeholder="Full"
                    className="liquid-input mt-1 w-full px-2.5 py-2 font-mono-num text-xs"
                  />
                </div>
              </div>

              <div className="liquid-glass-subsurface flex items-center justify-between px-3 py-2 text-xs">
                <span>Calculated Purchase Total:</span>
                <strong className="font-mono-num">{formatBDT(previewTotal)}</strong>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium">Supplier Name *</label>
                  <input
                    type="text"
                    required
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    className="liquid-input mt-1 w-full px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Purchase Date</label>
                  <input
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    className="liquid-input mt-1 w-full px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Receiving Warehouse</label>
                  <select
                    value={warehouse}
                    onChange={(e) => setWarehouse(e.target.value)}
                    className="liquid-input mt-1 w-full px-2.5 py-2 text-xs"
                  >
                    {warehouses.map((w) => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium">Supplier Contact / Notes</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="liquid-input mt-1 w-full px-2.5 py-2 text-xs"
                  />
                </div>
              </div>

              </div>
              <div className="flex shrink-0 justify-end gap-2 border-t border-white/60 px-4 py-3 sm:px-6 dark:border-slate-700/70">
                <button type="button" onClick={() => setModalOpen(false)} className="liquid-drop-glass px-4 py-2 text-xs font-medium">
                  Cancel
                </button>
                <button type="submit" className="liquid-drop-primary px-4 py-2 text-xs font-semibold text-white">
                  {editingTx ? 'Save Changes' : 'Record Purchase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {triageOpen && (
        <div className="liquid-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="liquid-glass-modal w-full max-w-md p-5">
            <div className="flex items-center justify-between border-b border-white/60 pb-3 dark:border-slate-700">
              <h3 className="text-sm font-bold">AI Triage · {triageLabel}</h3>
              <button type="button" onClick={() => setTriageOpen(false)} aria-label="Close triage modal" className="liquid-drop-icon p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 text-xs">
              {triageLoading && <p className="text-slate-500">Analyzing purchase entry...</p>}
              {triageError && <p className="text-rose-600">{triageError}</p>}
              {triageResult && (
                <div className="space-y-2">
                  <div>Routing Priority: <strong>{triageResult.routingPriority?.choice || 'Standard'}</strong></div>
                  <div>Risk Score: <strong>{triageResult.operationalRisk?.score ?? 0}/{triageResult.operationalRisk?.maxScore ?? 3}</strong></div>
                  <div>Approval Needed: <strong>{triageResult.approvalRequired?.recommended ? 'Yes' : 'No'}</strong></div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Void Purchase Entry & Reverse Stock"
        message={
          deleteTarget
            ? `Void purchase "${deleteTarget.refNumber}" (${deleteTarget.itemName})? Added stock will be reversed.`
            : ''
        }
        confirmLabel="Void Purchase"
        variant="danger"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeletePurchase(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
};

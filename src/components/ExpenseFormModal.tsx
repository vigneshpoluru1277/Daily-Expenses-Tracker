import React, { useEffect, useState } from 'react';
import { Plus, Upload, X } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { useApp } from '../lib/authContext.tsx';
import {
  CATEGORY_COLOR_PALETTE,
  CATEGORY_ICONS,
  PAYMENT_METHODS,
  resolveUpiAppValue,
  splitUpiAppValue,
  todayISO,
  UPI_APPS,
  type Category,
  type Expense,
  type PaymentMethod,
  type PublicUser,
} from '../shared/types.ts';
import { Button, Card, Field, Input, Modal, Select, Textarea } from './ui/Primitives.tsx';

export function ExpenseForm({
  expense,
  categories,
  onCategoriesChange,
  onSaved,
  onCancel,
  isAdminMode = false,
  usersList = [],
  defaultUserId,
  compact = false,
}: {
  expense?: Expense | null;
  categories: Category[];
  onCategoriesChange: () => void;
  onSaved: (saved: Expense) => void;
  onCancel?: () => void;
  isAdminMode?: boolean;
  usersList?: PublicUser[];
  defaultUserId?: string;
  compact?: boolean;
}) {
  const { user, notify, bumpSync } = useApp();
  const [title, setTitle] = useState(expense?.title ?? '');
  const [categoryId, setCategoryId] = useState(expense?.categoryId ?? categories[0]?.id ?? '');
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [expenseDate, setExpenseDate] = useState(expense?.expenseDate ?? todayISO(user?.preferences.timezone));
  const [expenseTime, setExpenseTime] = useState(expense?.expenseTime ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(expense?.paymentMethod ?? 'UPI');
  const initialUpi = splitUpiAppValue(expense?.upiApp);
  const [upiAppChoice, setUpiAppChoice] = useState<string>(initialUpi.choice);
  const [customUpiApp, setCustomUpiApp] = useState<string>(initialUpi.custom);
  const [comment, setComment] = useState(expense?.comment ?? '');
  const [targetUserId, setTargetUserId] = useState(expense?.userId ?? defaultUserId ?? user?.id ?? '');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inline new category creation
  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLOR_PALETTE[0]);
  const [newCatIcon, setNewCatIcon] = useState(CATEGORY_ICONS[0]);
  const [creatingCat, setCreatingCat] = useState(false);

  useEffect(() => {
    if (!categoryId && categories.length > 0) {
      setCategoryId(categories[0].id);
    }
  }, [categories, categoryId]);

  const handleQuickCategory = async () => {
    if (!newCatName.trim()) return;
    setCreatingCat(true);
    try {
      const res = await apiFetch<{ category: Category; revision: number }>('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName.trim(), color: newCatColor, icon: newCatIcon }),
      });
      notify('success', `Category "${res.category.name}" created.`);
      setCategoryId(res.category.id);
      setNewCatName('');
      setShowNewCat(false);
      onCategoriesChange();
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to create category.');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const numAmount = Number.parseFloat(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Please enter a valid positive amount.');
      return;
    }
    if (!categoryId) {
      setError('Please select or create an expense category.');
      return;
    }

    if (paymentMethod === 'UPI' && upiAppChoice === 'Other' && !customUpiApp.trim()) {
      setError('Please enter the name of the UPI app.');
      return;
    }

    setSaving(true);
    try {
      const upiApp = paymentMethod === 'UPI' ? resolveUpiAppValue(upiAppChoice, customUpiApp) : null;
      const payload = {
        title: title.trim(),
        categoryId,
        amount: numAmount,
        expenseDate,
        expenseTime: expenseTime || null,
        paymentMethod,
        upiApp,
        comment: comment.trim() || null,
        ...(isAdminMode && targetUserId ? { userId: targetUserId } : {}),
      };

      const res = expense
        ? await apiFetch<{ expense: Expense; revision: number }>(`/api/expenses/${encodeURIComponent(expense.id)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await apiFetch<{ expense: Expense; revision: number }>('/api/expenses', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      let finalExpense = res.expense;

      if (receiptFile) {
        const fd = new FormData();
        fd.append('receipt', receiptFile);
        const uploadRes = await apiFetch<{ expense: Expense; revision: number }>(
          `/api/expenses/${encodeURIComponent(res.expense.id)}/receipt`,
          { method: 'POST', body: fd }
        );
        finalExpense = uploadRes.expense;
      }

      bumpSync(res.revision);
      notify('success', expense ? 'Expense updated.' : 'Expense added and reports updated.');
      if (!expense) {
        setTitle('');
        setAmount('');
        setComment('');
        setExpenseTime('');
        setUpiAppChoice('');
        setCustomUpiApp('');
        setReceiptFile(null);
      }
      onSaved(finalExpense);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  };

  const formContent = (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {isAdminMode && usersList.length > 0 && !expense && (
        <Field label="Record on behalf of user">
          <Select value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)} required>
            {usersList.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.email})
              </option>
            ))}
          </Select>
        </Field>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Expense title">
          <Input
            required
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Lunch with friends"
          />
        </Field>

        <Field label="Amount">
          <Input
            required
            type="number"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="150.00"
            className="font-mono tabular-nums"
          />
        </Field>
      </div>

      <div className="space-y-2">
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="Category">
              <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
                {categories
                  .filter((c) => !c.isArchived)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowNewCat((v) => !v)}
            title="Create new category"
          >
            <Plus className="w-4 h-4" />
            New
          </Button>
        </div>

        {showNewCat && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Create quick category</p>
              <button
                type="button"
                onClick={() => setShowNewCat(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <Input
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="Category name"
              />
              <Select value={newCatIcon} onChange={(e) => setNewCatIcon(e.target.value)}>
                {CATEGORY_ICONS.map((ic) => (
                  <option key={ic} value={ic}>
                    Icon: {ic}
                  </option>
                ))}
              </Select>
              <div className="flex items-center gap-1.5 flex-wrap">
                {CATEGORY_COLOR_PALETTE.slice(0, 7).map((clr) => (
                  <button
                    key={clr}
                    type="button"
                    aria-label={`Select color ${clr}`}
                    onClick={() => setNewCatColor(clr)}
                    className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                      newCatColor === clr ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110' : ''
                    }`}
                    style={{ backgroundColor: clr }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="button" size="sm" variant="secondary" disabled={creatingCat} onClick={handleQuickCategory}>
                {creatingCat ? 'Adding…' : 'Add & select'}
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <Field label="Date">
          <Input type="date" required value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
        </Field>
        <Field label="Time (optional)">
          <Input type="time" value={expenseTime} onChange={(e) => setExpenseTime(e.target.value)} />
        </Field>
        <Field label="Payment method">
          <Select
            value={paymentMethod}
            onChange={(e) => {
              const next = e.target.value as PaymentMethod;
              setPaymentMethod(next);
              if (next !== 'UPI') {
                setUpiAppChoice('');
                setCustomUpiApp('');
              }
            }}
          >
            {PAYMENT_METHODS.map((pm) => (
              <option key={pm} value={pm}>
                {pm}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {paymentMethod === 'UPI' && (
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="UPI app (optional)">
            <Select
              value={upiAppChoice}
              onChange={(e) => {
                setUpiAppChoice(e.target.value);
                if (e.target.value !== 'Other') setCustomUpiApp('');
              }}
            >
              <option value="">Not specified</option>
              {UPI_APPS.map((app) => (
                <option key={app} value={app}>
                  {app}
                </option>
              ))}
            </Select>
          </Field>

          {upiAppChoice === 'Other' && (
            <Field label="Enter UPI app name">
              <Input
                required
                maxLength={60}
                value={customUpiApp}
                onChange={(e) => setCustomUpiApp(e.target.value)}
                placeholder="e.g., BHIM, Amazon Pay, CRED"
              />
            </Field>
          )}
        </div>
      )}

      <Field label="Description / comment (optional)">
        <Textarea
          rows={3}
          maxLength={1000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Add notes, vendor details, or split information..."
        />
      </Field>

      <Field label="Receipt or bill attachment (optional)" hint="JPG, PNG, WebP, or PDF up to 5 MB">
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer min-h-[40px]">
            <Upload className="w-3.5 h-3.5" />
            <span>{receiptFile ? 'Change file' : expense?.receiptFileName ? 'Replace receipt' : 'Choose file'}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {receiptFile ? receiptFile.name : expense?.receiptFileName || 'No file selected'}
          </span>
          {receiptFile && (
            <button
              type="button"
              onClick={() => setReceiptFile(null)}
              className="text-xs text-red-600 hover:underline cursor-pointer"
            >
              Remove
            </button>
          )}
        </div>
      </Field>

      <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : expense ? 'Save changes' : 'Add expense'}
        </Button>
      </div>
    </form>
  );

  if (compact) return formContent;
  return <Card className="p-6 max-w-3xl">{formContent}</Card>;
}

export function ExpenseFormModal({
  open,
  onClose,
  expense,
  categories,
  onCategoriesChange,
  onSaved,
  isAdminMode,
  usersList,
  defaultUserId,
}: {
  open: boolean;
  onClose: () => void;
  expense?: Expense | null;
  categories: Category[];
  onCategoriesChange: () => void;
  onSaved: (saved: Expense) => void;
  isAdminMode?: boolean;
  usersList?: PublicUser[];
  defaultUserId?: string;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={expense ? 'Edit expense' : 'Add new expense'}
      description="Changes immediately recalculate all dashboards, budgets, and reports."
      maxWidth="max-w-2xl"
    >
      <ExpenseForm
        expense={expense}
        categories={categories}
        onCategoriesChange={onCategoriesChange}
        onSaved={(e) => {
          onSaved(e);
          onClose();
        }}
        onCancel={onClose}
        isAdminMode={isAdminMode}
        usersList={usersList}
        defaultUserId={defaultUserId}
        compact
      />
    </Modal>
  );
}

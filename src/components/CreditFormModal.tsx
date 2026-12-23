import React, { useState } from 'react';
import { Banknote, Smartphone } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api.ts';
import { useApp } from '../lib/authContext.tsx';
import {
  resolveUpiAppValue,
  splitUpiAppValue,
  todayISO,
  UPI_APPS,
  type Credit,
  type CreditSourceMethod,
} from '../shared/types.ts';
import { Button, Field, Input, Modal, Select, Textarea } from './ui/Primitives.tsx';

export function CreditFormModal({
  open,
  onClose,
  credit,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  credit?: Credit | null;
  onSaved?: (saved: Credit) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={credit ? 'Edit credited amount' : 'Add credited amount'}
      description="Record money received via UPI or Cash. Your available balance updates automatically with expenses."
      maxWidth="max-w-lg"
    >
      <CreditFormInner
        key={credit?.id ?? (open ? 'new-open' : 'new-closed')}
        credit={credit}
        onCancel={onClose}
        onSaved={(saved) => {
          onSaved?.(saved);
          onClose();
        }}
      />
    </Modal>
  );
}

function CreditFormInner({
  credit,
  onSaved,
  onCancel,
}: {
  credit?: Credit | null;
  onSaved: (saved: Credit) => void;
  onCancel: () => void;
}) {
  const { user, notify, bumpSync } = useApp();
  const initialUpi = splitUpiAppValue(credit?.upiApp);

  const [title, setTitle] = useState(credit?.title ?? '');
  const [amount, setAmount] = useState(credit ? String(credit.amount) : '');
  const [creditDate, setCreditDate] = useState(credit?.creditDate ?? todayISO(user?.preferences.timezone));
  const [creditTime, setCreditTime] = useState(credit?.creditTime ?? '');
  const [receivedVia, setReceivedVia] = useState<CreditSourceMethod>(credit?.receivedVia ?? 'UPI');
  const [upiAppChoice, setUpiAppChoice] = useState<string>(initialUpi.choice);
  const [customUpiApp, setCustomUpiApp] = useState<string>(initialUpi.custom);
  const [comment, setComment] = useState(credit?.comment ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const numAmount = Number.parseFloat(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Please enter a valid positive amount.');
      return;
    }
    if (!title.trim()) {
      setError('Please enter a source or title for this credited amount.');
      return;
    }
    if (receivedVia === 'UPI' && upiAppChoice === 'Other' && !customUpiApp.trim()) {
      setError('Please enter the name of the UPI app.');
      return;
    }

    setSaving(true);
    try {
      const upiApp = receivedVia === 'UPI' ? resolveUpiAppValue(upiAppChoice, customUpiApp) : null;
      const payload = {
        title: title.trim(),
        amount: numAmount,
        creditDate,
        creditTime: creditTime || null,
        receivedVia,
        upiApp,
        comment: comment.trim() || null,
      };

      const res = credit
        ? await apiFetch<{ credit: Credit; revision: number }>(`/api/credits/${encodeURIComponent(credit.id)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await apiFetch<{ credit: Credit; revision: number }>('/api/credits', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      bumpSync(res.revision);
      notify('success', credit ? 'Credited amount updated.' : 'Credited amount added and balance updated.');
      onSaved(res.credit);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save credited amount.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Source / title">
          <Input
            required
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Salary, Refund, Cash received"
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
            placeholder="5000.00"
            className="font-mono tabular-nums"
          />
        </Field>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Date">
          <Input type="date" required value={creditDate} onChange={(e) => setCreditDate(e.target.value)} />
        </Field>
        <Field label="Time (optional)">
          <Input type="time" value={creditTime} onChange={(e) => setCreditTime(e.target.value)} />
        </Field>
      </div>

      <Field label="Amount received from">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setReceivedVia('UPI')}
            className={`h-10 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              receivedVia === 'UPI'
                ? 'border-[#172554] bg-[#172554] text-white dark:border-indigo-500 dark:bg-indigo-600'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            UPI
          </button>
          <button
            type="button"
            onClick={() => {
              setReceivedVia('Cash');
              setUpiAppChoice('');
              setCustomUpiApp('');
            }}
            className={`h-10 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              receivedVia === 'Cash'
                ? 'border-[#172554] bg-[#172554] text-white dark:border-indigo-500 dark:bg-indigo-600'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Banknote className="w-4 h-4" />
            Cash
          </button>
        </div>
      </Field>

      {receivedVia === 'UPI' && (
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

      <Field label="Notes (optional)">
        <Textarea
          rows={2}
          maxLength={600}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Add sender details or remarks..."
        />
      </Field>

      <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : credit ? 'Save changes' : 'Add credited amount'}
        </Button>
      </div>
    </form>
  );
}

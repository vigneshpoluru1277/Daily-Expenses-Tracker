import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Pencil, Plus, Search, Trash2, Wallet } from 'lucide-react';
import { apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import { formatCurrency, formatDateDisplay, type Credit } from '../../shared/types.ts';
import {
  Button,
  Card,
  ConfirmModal,
  EmptyState,
  Input,
  Select,
  SkeletonRows,
  StatCard,
} from '../../components/ui/Primitives.tsx';
import { CreditFormModal } from '../../components/CreditFormModal.tsx';

export function CreditsPage() {
  const { user, currency, syncVersion, bumpSync, notify } = useApp();

  const [credits, setCredits] = useState<Credit[]>([]);
  const [totalCredited, setTotalCredited] = useState(0);
  const [totalSpent, setTotalSpent] = useState(0);
  const [availableBalance, setAvailableBalance] = useState(0);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [receivedVia, setReceivedVia] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState('newest');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Credit | null>(null);
  const [deleting, setDeleting] = useState<Credit | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = buildQuery({ search, receivedVia, startDate, endDate, sortBy });
    apiFetch<{
      credits: Credit[];
      filteredTotal: number;
      totalCredited: number;
      totalSpent: number;
      availableBalance: number;
    }>(`/api/credits${qs}`)
      .then((res) => {
        if (!active) return;
        setCredits(res.credits);
        setFilteredTotal(res.filteredTotal);
        setTotalCredited(res.totalCredited);
        setTotalSpent(res.totalSpent);
        setAvailableBalance(res.availableBalance);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'Unable to load credited amounts.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, receivedVia, startDate, endDate, sortBy, syncVersion]);

  const handleConfirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      const res = await apiFetch<{ revision: number }>(`/api/credits/${encodeURIComponent(deleting.id)}`, {
        method: 'DELETE',
      });
      notify('success', 'Credited entry deleted and balance updated.');
      setDeleting(null);
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to delete entry.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setReceivedVia('');
    setStartDate('');
    setEndDate('');
    setSortBy('newest');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Credited Amounts
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Track money received via UPI or Cash. Available balance updates automatically as you log expenses.
          </p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
        >
          <Plus className="w-4 h-4" />
          Add credited amount
        </Button>
      </div>

      {/* Live Balance Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Total Credited"
          value={formatCurrency(totalCredited, currency)}
          subtext={`${credits.length} matching entr${credits.length === 1 ? 'y' : 'ies'}`}
          icon={<ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
        />
        <StatCard
          label="Total Expenses"
          value={formatCurrency(totalSpent, currency)}
          subtext="Deducted from credits"
          icon={<ArrowUpRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
        />
        <StatCard
          label="Available Balance"
          value={formatCurrency(availableBalance, currency)}
          subtext={availableBalance >= 0 ? 'Remaining credited funds' : 'Over credited amount'}
          icon={<Wallet className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
        />
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-center">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              className="pl-9"
              placeholder="Search source, UPI app, notes…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select value={receivedVia} onChange={(e) => setReceivedVia(e.target.value)}>
            <option value="">All sources (UPI &amp; Cash)</option>
            <option value="UPI">UPI</option>
            <option value="Cash">Cash</option>
          </Select>
          <Input
            type="date"
            aria-label="Start date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <Input
            type="date"
            aria-label="End date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="highest">Highest amount</option>
            <option value="lowest">Lowest amount</option>
          </Select>
        </div>
        {(search || receivedVia || startDate || endDate || sortBy !== 'newest') && (
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono tabular-nums">
              Filtered credited total: <strong className="text-slate-900 dark:text-white">{formatCurrency(filteredTotal, currency)}</strong>
            </span>
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              Reset filters
            </Button>
          </div>
        )}
      </Card>

      {/* Table */}
      <Card className="overflow-hidden">
        {error ? (
          <div className="p-8 text-center text-sm text-red-600 dark:text-red-400 max-w-xl mx-auto">
            {error}
          </div>
        ) : loading ? (
          <SkeletonRows rows={5} />
        ) : credits.length === 0 ? (
          <EmptyState
            icon={<Wallet className="w-9 h-9" />}
            title="No credited amounts recorded yet"
            description="Add money received via UPI or Cash to monitor your available balance automatically as you spend."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                <Plus className="w-4 h-4" />
                Add credited amount
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Date</th>
                  <th className="text-left font-medium px-4 py-3">Source &amp; Notes</th>
                  <th className="text-left font-medium px-4 py-3">Received Via</th>
                  <th className="text-left font-medium px-4 py-3">UPI App</th>
                  <th className="text-right font-medium px-4 py-3">Amount</th>
                  <th className="text-right font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {credits.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {formatDateDisplay(c.creditDate, user?.preferences.dateFormat)}
                      {c.creditTime && <span className="block text-[11px] text-slate-400">{c.creditTime}</span>}
                    </td>
                    <td className="px-4 py-3 max-w-[260px]">
                      <p className="font-medium text-slate-900 dark:text-white truncate">{c.title}</p>
                      {c.comment && <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{c.comment}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {c.receivedVia}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {c.receivedVia === 'UPI' ? c.upiApp || '—' : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                      +{formatCurrency(c.amount, currency)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(c);
                            setModalOpen(true);
                          }}
                          title="Edit entry"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(c)}
                          title="Delete entry"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <CreditFormModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        credit={editing}
      />

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleConfirmDelete}
        title="Delete credited amount?"
        message={
          deleting
            ? `Permanently delete "${deleting.title}" (${formatCurrency(deleting.amount, currency)})? Your available balance will recalculate immediately.`
            : ''
        }
        confirmLabel="Delete entry"
        busy={deleteBusy}
      />
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Download, Eye, FileText, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { apiFetch, apiFetchBlobUrl, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import {
  formatCurrency,
  formatDateDisplay,
  PAYMENT_METHODS,
  type Category,
  type Expense,
  type PublicUser,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  ConfirmModal,
  EmptyState,
  Input,
  Modal,
  Pagination,
  Select,
  SkeletonRows,
} from '../../components/ui/Primitives.tsx';
import { ExpenseFormModal } from '../../components/ExpenseFormModal.tsx';

export function ExpenseHistoryPage({
  isAdminGlobal = false,
  fixedUserId,
  title = 'Expense History',
  subtitle = 'Search, filter, inspect, edit, or delete recorded transactions.',
}: {
  isAdminGlobal?: boolean;
  fixedUserId?: string;
  title?: string;
  subtitle?: string;
}) {
  const { user, currency, syncVersion, bumpSync, notify } = useApp();

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [usersList, setUsersList] = useState<PublicUser[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalAmount, setTotalAmount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [filterUserId, setFilterUserId] = useState(fixedUserId ?? (isAdminGlobal ? 'all' : ''));
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [sort, setSort] = useState('newest');

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [viewing, setViewing] = useState<Expense | null>(null);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const effectiveUserIdParam = fixedUserId ?? (isAdminGlobal ? filterUserId : undefined);

  const loadCategories = useCallback(async () => {
    try {
      const qs = buildQuery({ userId: isAdminGlobal ? 'all' : fixedUserId });
      const res = await apiFetch<{ categories: Category[] }>(`/api/categories${qs}`);
      setCategories(res.categories);
    } catch {
      // ignore
    }
  }, [fixedUserId, isAdminGlobal]);

  useEffect(() => {
    void loadCategories();
    if (isAdminGlobal) {
      apiFetch<{ users: PublicUser[] }>('/api/admin/users?pageSize=100')
        .then((r) => setUsersList(r.users))
        .catch(() => {});
    }
  }, [loadCategories, isAdminGlobal, syncVersion]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = buildQuery({
      userId: effectiveUserIdParam,
      search,
      categoryId,
      paymentMethod,
      startDate,
      endDate,
      minAmount,
      maxAmount,
      sort,
      page,
      pageSize: 15,
    });
    apiFetch<{
      expenses: Expense[];
      totalCount: number;
      totalAmount: number;
      totalPages: number;
    }>(`/api/expenses${qs}`)
      .then((res) => {
        if (!active) return;
        setExpenses(res.expenses);
        setTotalCount(res.totalCount);
        setTotalAmount(res.totalAmount);
        setTotalPages(res.totalPages);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'Unable to load expenses.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveUserIdParam, search, categoryId, paymentMethod, startDate, endDate, minAmount, maxAmount, sort, page, syncVersion]);

  useEffect(() => {
    let revoked = false;
    let objUrl: string | null = null;
    if (viewing?.receiptUrl) {
      apiFetchBlobUrl(viewing.receiptUrl)
        .then((url) => {
          if (revoked) {
            URL.revokeObjectURL(url);
          } else {
            objUrl = url;
            setReceiptUrl(url);
          }
        })
        .catch(() => setReceiptUrl(null));
    } else {
      setReceiptUrl(null);
    }
    return () => {
      revoked = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [viewing]);

  const handleConfirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      const res = await apiFetch<{ revision: number }>(`/api/expenses/${encodeURIComponent(deleting.id)}`, {
        method: 'DELETE',
      });
      notify('success', 'Expense deleted and totals recalculated.');
      setDeleting(null);
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to delete expense.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryId('');
    setPaymentMethod('');
    setStartDate('');
    setEndDate('');
    setMinAmount('');
    setMaxAmount('');
    setSort('newest');
    if (isAdminGlobal) setFilterUserId('all');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <Plus className="w-4 h-4" />
          Add expense
        </Button>
      </div>

      {/* Filters Card */}
      <Card className="p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              className="pl-9"
              placeholder="Search title, comment, category…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <Select
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>

          <Select
            value={paymentMethod}
            onChange={(e) => {
              setPaymentMethod(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All payment methods</option>
            {PAYMENT_METHODS.map((pm) => (
              <option key={pm} value={pm}>
                {pm}
              </option>
            ))}
          </Select>

          <Select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
          >
            <option value="newest">Sort: Newest first</option>
            <option value="oldest">Sort: Oldest first</option>
            <option value="highest">Sort: Highest amount</option>
            <option value="lowest">Sort: Lowest amount</option>
          </Select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-center">
          {isAdminGlobal && (
            <Select
              value={filterUserId}
              onChange={(e) => {
                setFilterUserId(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All users</option>
              {usersList.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </Select>
          )}
          <Input
            type="date"
            aria-label="Start date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
          />
          <Input
            type="date"
            aria-label="End date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
          />
          <Input
            type="number"
            placeholder="Min amount"
            value={minAmount}
            onChange={(e) => {
              setMinAmount(e.target.value);
              setPage(1);
            }}
          />
          <Input
            type="number"
            placeholder="Max amount"
            value={maxAmount}
            onChange={(e) => {
              setMaxAmount(e.target.value);
              setPage(1);
            }}
          />
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            Reset filters
          </Button>
        </div>
      </Card>

      {/* Summary line */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <span className="tabular-nums">
          Showing {expenses.length} of {totalCount} matching transaction(s)
        </span>
        <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
          Filtered total: {formatCurrency(totalAmount, currency)}
        </span>
      </div>

      {/* Table Card */}
      <Card className="overflow-hidden">
        {error ? (
          <div className="p-8 text-center text-sm text-red-600 dark:text-red-400">{error}</div>
        ) : loading ? (
          <SkeletonRows rows={6} />
        ) : expenses.length === 0 ? (
          <EmptyState
            icon={<FileText className="w-9 h-9" />}
            title="No matching expenses"
            description="Adjust your search or date filters, or record a new expense."
            action={
              <Button
                variant="outline"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="w-4 h-4" />
                Add expense
              </Button>
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Date</th>
                    <th className="text-left font-medium px-4 py-3">Title &amp; Notes</th>
                    {isAdminGlobal && <th className="text-left font-medium px-4 py-3">User</th>}
                    <th className="text-left font-medium px-4 py-3">Category</th>
                    <th className="text-left font-medium px-4 py-3">Method</th>
                    <th className="text-right font-medium px-4 py-3">Amount</th>
                    <th className="text-right font-medium px-5 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {expenses.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatDateDisplay(tx.expenseDate, user?.preferences.dateFormat)}
                        {tx.expenseTime && <span className="block text-[11px] text-slate-400">{tx.expenseTime}</span>}
                      </td>
                      <td className="px-4 py-3 max-w-[240px]">
                        <p className="font-medium text-slate-900 dark:text-white truncate">{tx.title}</p>
                        {tx.comment && <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{tx.comment}</p>}
                      </td>
                      {isAdminGlobal && (
                        <td className="px-4 py-3 text-xs">
                          <p className="font-medium text-slate-800 dark:text-slate-200">{tx.userName}</p>
                          <p className="text-slate-400 truncate max-w-[160px]">{tx.userEmail}</p>
                        </td>
                      )}
                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: tx.categoryColor || '#475569' }} />
                          {tx.categoryName}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <span>{tx.paymentMethod}</span>
                        {tx.upiApp && (
                          <span className="block text-[11px] text-slate-400 dark:text-slate-500">{tx.upiApp}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                        {formatCurrency(tx.amount, currency)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewing(tx)}
                            title="View details"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditing(tx);
                              setFormOpen(true);
                            }}
                            title="Edit expense"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleting(tx)}
                            title="Delete expense"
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
            <Pagination page={page} totalPages={totalPages} totalCount={totalCount} onPageChange={setPage} />
          </>
        )}
      </Card>

      {/* Expense Details Modal */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing?.title || 'Expense details'}
        description={viewing ? `${viewing.categoryName} · ${formatDateDisplay(viewing.expenseDate, user?.preferences.dateFormat)}` : ''}
      >
        {viewing && (
          <div className="space-y-4 text-sm">
            <div className="flex items-baseline justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Amount</span>
              <span className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(viewing.amount, currency)}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Category</dt>
                <dd className="font-medium text-slate-900 dark:text-white mt-0.5">{viewing.categoryName}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Payment Method</dt>
                <dd className="font-medium text-slate-900 dark:text-white mt-0.5">
                  {viewing.paymentMethod}
                  {viewing.upiApp ? ` (${viewing.upiApp})` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Date &amp; Time</dt>
                <dd className="font-medium font-mono text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {viewing.expenseDate} {viewing.expenseTime ?? ''}
                </dd>
              </div>
              {isAdminGlobal && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Recorded By</dt>
                  <dd className="font-medium text-slate-900 dark:text-white mt-0.5">{viewing.userName}</dd>
                </div>
              )}
            </dl>
            {viewing.comment && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Description / comment</p>
                <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{viewing.comment}</p>
              </div>
            )}
            {viewing.receiptFileName && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Receipt: {viewing.receiptFileName}</p>
                  {receiptUrl && (
                    <a
                      href={receiptUrl}
                      download={viewing.receiptFileName}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </a>
                  )}
                </div>
                {receiptUrl && viewing.receiptMimeType?.startsWith('image/') && (
                  <img
                    src={receiptUrl}
                    alt={`Receipt for ${viewing.title}`}
                    className="max-h-64 rounded-lg border border-slate-200 dark:border-slate-700 object-contain"
                  />
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const target = viewing;
                  setViewing(null);
                  setEditing(target);
                  setFormOpen(true);
                }}
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setViewing(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ExpenseFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        expense={editing}
        categories={categories}
        onCategoriesChange={loadCategories}
        onSaved={() => {}}
        isAdminMode={isAdminGlobal}
        usersList={usersList}
        defaultUserId={fixedUserId}
      />

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleConfirmDelete}
        title="Delete expense?"
        message={
          deleting
            ? `Permanently delete "${deleting.title}" (${formatCurrency(deleting.amount, currency)})? All totals and reports will recalculate immediately.`
            : ''
        }
        confirmLabel="Delete expense"
        busy={deleteBusy}
      />
    </div>
  );
}

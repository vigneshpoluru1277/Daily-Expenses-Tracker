import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, KeyRound, Lock, Pencil, Search, Trash2, UserCheck, UserX } from 'lucide-react';
import { apiDownload, apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import {
  formatCurrency,
  type DashboardSummary,
  type PublicUser,
  type UserStatus,
} from '../../shared/types.ts';
import {
  Button,
  Card,
  ConfirmModal,
  Field,
  Input,
  Modal,
  Pagination,
  Select,
  SkeletonRows,
  StatCard,
} from '../../components/ui/Primitives.tsx';
import { ExpenseHistoryPage } from '../user/ExpenseHistoryPage.tsx';
import { ReportsAnalyticsPage } from '../user/ReportsAnalyticsPage.tsx';

interface AdminUserRow extends PublicUser {
  expenseCount: number;
  totalSpent: number;
}

export function AdminUsersPage() {
  const { currency, syncVersion, bumpSync, notify } = useApp();

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [regFrom, setRegFrom] = useState('');
  const [regTo, setRegTo] = useState('');

  // Selected user inspection view
  const [selectedUser, setSelectedUser] = useState<PublicUser | null>(null);
  const [selectedSummary, setSelectedSummary] = useState<DashboardSummary | null>(null);
  const [inspectTab, setInspectTab] = useState<'expenses' | 'reports'>('expenses');

  // Edit modal
  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editStatus, setEditStatus] = useState<UserStatus>('active');
  const [saving, setSaving] = useState(false);

  // Password reset token modal
  const [resetResult, setResetResult] = useState<{ email: string; token: string } | null>(null);

  // Delete confirm
  const [deleting, setDeleting] = useState<AdminUserRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = buildQuery({
      search,
      status: statusFilter,
      role: roleFilter,
      regFrom,
      regTo,
      page,
      pageSize: 12,
    });
    apiFetch<{ users: AdminUserRow[]; totalCount: number; totalPages: number }>(`/api/admin/users${qs}`)
      .then((res) => {
        if (!active) return;
        setUsers(res.users);
        setTotalCount(res.totalCount);
        setTotalPages(res.totalPages);
      })
      .catch((err) => notify('error', err instanceof ApiError ? err.message : 'Unable to load users.'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, statusFilter, roleFilter, regFrom, regTo, page, syncVersion, notify]);

  const openInspect = async (u: AdminUserRow) => {
    try {
      const res = await apiFetch<{ user: PublicUser; summary: DashboardSummary }>(`/api/admin/users/${encodeURIComponent(u.id)}`);
      setSelectedUser(res.user);
      setSelectedSummary(res.summary);
      setInspectTab('expenses');
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to load user profile.');
    }
  };

  const openEdit = (u: AdminUserRow) => {
    if (u.role === 'admin') {
      notify('error', 'Admin accounts are protected and cannot be edited from the website.');
      return;
    }
    setEditing(u);
    setEditName(u.fullName);
    setEditEmail(u.email);
    setEditStatus(u.status);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || editing.role === 'admin') return;
    setSaving(true);
    try {
      const res = await apiFetch<{ revision: number }>(`/api/admin/users/${encodeURIComponent(editing.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editName.trim(),
          email: editEmail.trim(),
          status: editStatus,
        }),
      });
      notify('success', 'User account updated.');
      setEditing(null);
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Failed to update user.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (u: AdminUserRow) => {
    const nextStatus: UserStatus = u.status === 'active' ? 'inactive' : 'active';
    try {
      const res = await apiFetch<{ revision: number }>(`/api/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify('success', `${u.fullName} is now ${nextStatus}.`);
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Status update failed.');
    }
  };

  const handleIssuePasswordReset = async (u: AdminUserRow) => {
    try {
      const res = await apiFetch<{ resetToken: string }>(`/api/admin/users/${encodeURIComponent(u.id)}/reset-password`, {
        method: 'POST',
      });
      setResetResult({ email: u.email, token: res.resetToken });
      notify('info', `Password reset token generated for ${u.email}.`);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Could not issue password reset.');
    }
  };

  const handleDeleteUser = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      const res = await apiFetch<{ revision: number }>(`/api/admin/users/${encodeURIComponent(deleting.id)}`, {
        method: 'DELETE',
      });
      notify('success', `Deleted ${deleting.email} and associated records.`);
      setDeleting(null);
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to delete user.');
    } finally {
      setDeleteBusy(false);
    }
  };

  if (selectedUser && selectedSummary) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                setSelectedUser(null);
                setSelectedSummary(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to all users
            </button>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">{selectedUser.fullName}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedUser.email} · ID: {selectedUser.id} · {selectedUser.role} · {selectedUser.status}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                apiDownload(`/api/exports/excel?userId=${encodeURIComponent(selectedUser.id)}`, `${selectedUser.email}-report.xlsx`)
                  .then(() => notify('success', 'User Excel report downloaded.'))
                  .catch((e) => notify('error', e instanceof Error ? e.message : 'Export failed.'))
              }
            >
              Export Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                apiDownload(`/api/exports/csv?userId=${encodeURIComponent(selectedUser.id)}`, `${selectedUser.email}-expenses.csv`)
                  .then(() => notify('success', 'User CSV downloaded.'))
                  .catch((e) => notify('error', e instanceof Error ? e.message : 'Export failed.'))
              }
            >
              Export CSV
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="This Month" value={formatCurrency(selectedSummary.monthTotal, currency)} />
          <StatCard label="This Year" value={formatCurrency(selectedSummary.yearTotal, currency)} />
          <StatCard label="Transactions" value={String(selectedSummary.transactionCount)} />
          <StatCard
            label="Top Category"
            value={selectedSummary.highestCategory ? formatCurrency(selectedSummary.highestCategory.total, currency) : '—'}
            subtext={selectedSummary.highestCategory?.categoryName ?? 'None'}
          />
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setInspectTab('expenses')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              inspectTab === 'expenses' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            User Expense History
          </button>
          <button
            type="button"
            onClick={() => setInspectTab('reports')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              inspectTab === 'reports' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            User Dashboards &amp; Reports
          </button>
        </div>

        {inspectTab === 'expenses' ? (
          <ExpenseHistoryPage
            fixedUserId={selectedUser.id}
            title={`${selectedUser.fullName}'s Expenses`}
            subtitle="Manage individual user expense entries."
          />
        ) : (
          <ReportsAnalyticsPage
            fixedUserId={selectedUser.id}
            title={`${selectedUser.fullName}'s Reports`}
            subtitle="Daily, weekly, monthly, and yearly reports calculated from this user's records."
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          User Management
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Search, inspect, edit, deactivate, or reset passwords for user accounts. Admin accounts and roles are protected.
        </p>
      </div>

      <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            className="pl-9"
            placeholder="Search name, email, or user ID…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <Select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
        <Select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All roles</option>
          <option value="user">User</option>
          <option value="admin">Admin</option>
        </Select>
        <div className="flex gap-2">
          <Input type="date" aria-label="Registered from" value={regFrom} onChange={(e) => { setRegFrom(e.target.value); setPage(1); }} />
          <Input type="date" aria-label="Registered to" value={regTo} onChange={(e) => { setRegTo(e.target.value); setPage(1); }} />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">User</th>
                    <th className="text-left font-medium px-4 py-3">Role / Status</th>
                    <th className="text-left font-medium px-4 py-3">Registered</th>
                    <th className="text-right font-medium px-4 py-3">Entries</th>
                    <th className="text-right font-medium px-4 py-3">Total Spent</th>
                    <th className="text-right font-medium px-5 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {users.map((u) => {
                    const isAdminAccount = u.role === 'admin';
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-5 py-3">
                          <p className="font-semibold text-slate-900 dark:text-white">{u.fullName}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{u.email}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-medium text-slate-800 dark:text-slate-200">{u.role}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className={u.status === 'active' ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {u.createdAt.slice(0, 10)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{u.expenseCount}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          {formatCurrency(u.totalSpent, currency)}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openInspect(u)}
                              title="View profile & expenses"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {isAdminAccount ? (
                              <span
                                title="Admin accounts and roles cannot be edited from the website"
                                className="inline-flex items-center gap-1 pl-1.5 pr-1 text-xs font-medium text-slate-400 dark:text-slate-500 select-none"
                              >
                                <Lock className="w-3.5 h-3.5" />
                                Protected
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEdit(u)}
                                  title="Edit user"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleIssuePasswordReset(u)}
                                  title="Issue password reset token"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <KeyRound className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(u)}
                                  title={u.status === 'active' ? 'Deactivate user' : 'Activate user'}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  {u.status === 'active' ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleting(u)}
                                  title="Delete user"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} totalPages={totalPages} totalCount={totalCount} onPageChange={setPage} />
          </>
        )}
      </Card>

      {/* Edit User Modal */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit user account" maxWidth="max-w-md">
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <Field label="Full name">
            <Input required value={editName} onChange={(e) => setEditName(e.target.value)} />
          </Field>
          <Field label="Email">
            <Input type="email" required value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Role" hint="Locked from website">
              <Input value={editing?.role === 'admin' ? 'Admin' : 'User'} disabled readOnly className="opacity-70 cursor-not-allowed" />
            </Field>
            <Field label="Status">
              <Select value={editStatus} onChange={(e) => setEditStatus(e.target.value as UserStatus)}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Password Reset Token Modal */}
      <Modal
        open={Boolean(resetResult)}
        onClose={() => setResetResult(null)}
        title="Password Reset Token Generated"
        maxWidth="max-w-md"
      >
        {resetResult && (
          <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
            <p>
              Share this single-use reset token securely with <strong className="text-slate-900 dark:text-white">{resetResult.email}</strong>. It expires in 30 minutes and has been recorded in the audit log.
            </p>
            <p className="font-mono text-xs break-all p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white">
              {resetResult.token}
            </p>
            <div className="flex justify-end pt-2">
              <Button onClick={() => setResetResult(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDeleteUser}
        title="Delete user account?"
        message={
          deleting
            ? `Permanently delete ${deleting.fullName} (${deleting.email}) along with all ${deleting.expenseCount} recorded expense(s), custom categories, and budgets?`
            : ''
        }
        confirmLabel="Delete user"
        busy={deleteBusy}
      />
    </div>
  );
}

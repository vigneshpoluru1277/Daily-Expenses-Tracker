import React, { useEffect, useState } from 'react';
import { Archive, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch, ApiError, buildQuery } from '../../lib/api.ts';
import { useApp } from '../../lib/authContext.tsx';
import {
  CATEGORY_COLOR_PALETTE,
  CATEGORY_ICONS,
  formatCurrency,
  fromCents,
  type Category,
} from '../../shared/types.ts';
import { CategoryIcon } from '../../components/CategoryIcon.tsx';
import { Button, Card, Field, Input, Modal, Select } from '../../components/ui/Primitives.tsx';

export function CategoriesPage({ isAdminScope = false }: { isAdminScope?: boolean }) {
  const { user, currency, syncVersion, bumpSync, notify } = useApp();
  const isAdmin = user?.role === 'admin' && isAdminScope;

  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(CATEGORY_COLOR_PALETTE[0]);
  const [icon, setIcon] = useState(CATEGORY_ICONS[0]);
  const [isSystem, setIsSystem] = useState(false);
  const [saving, setSaving] = useState(false);

  // Delete / Reassign Modal
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [reassignToId, setReassignToId] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = buildQuery({
      includeArchived: showArchived,
      userId: isAdmin ? 'all' : undefined,
    });
    apiFetch<{ categories: Category[] }>(`/api/categories${qs}`)
      .then((res) => {
        if (active) setCategories(res.categories);
      })
      .catch((err) => notify('error', err instanceof ApiError ? err.message : 'Unable to load categories.'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showArchived, isAdmin, syncVersion, notify]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setColor(CATEGORY_COLOR_PALETTE[categories.length % CATEGORY_COLOR_PALETTE.length]);
    setIcon('tag');
    setIsSystem(isAdmin);
    setModalOpen(true);
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setColor(cat.color);
    setIcon(cat.icon);
    setIsSystem(cat.userId === null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const res = editing
        ? await apiFetch<{ revision: number }>(`/api/categories/${encodeURIComponent(editing.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: name.trim(), color, icon }),
          })
        : await apiFetch<{ revision: number }>('/api/categories', {
            method: 'POST',
            body: JSON.stringify({ name: name.trim(), color, icon, isSystem }),
          });
      notify('success', editing ? 'Category updated.' : 'Category created.');
      setModalOpen(false);
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Failed to save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async (cat: Category) => {
    try {
      const res = await apiFetch<{ revision: number }>(`/api/categories/${encodeURIComponent(cat.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isArchived: !cat.isArchived }),
      });
      notify('success', cat.isArchived ? 'Category restored.' : 'Category archived.');
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Action failed.');
    }
  };

  const handleDelete = async (archiveOnly = false) => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const qs = buildQuery({
        reassignToId: !archiveOnly && (deleteTarget.expenseCount ?? 0) > 0 ? reassignToId : undefined,
        archive: archiveOnly ? 'true' : undefined,
      });
      const res = await apiFetch<{ revision: number }>(`/api/categories/${encodeURIComponent(deleteTarget.id)}${qs}`, {
        method: 'DELETE',
      });
      notify('success', archiveOnly ? 'Category archived.' : 'Category deleted.');
      setDeleteTarget(null);
      setReassignToId('');
      bumpSync(res.revision);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : 'Unable to delete category.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const activeOthers = categories.filter((c) => !c.isArchived && c.id !== deleteTarget?.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {isAdmin ? 'Global Categories' : 'Expense Categories'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Organize spending with custom colors and icons. Categories with transactions require reassignment or archiving before removal.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" size="sm" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Hide archived' : 'Show archived'}
          </Button>
          <Button onClick={openCreate}>
            <Plus className="w-4 h-4" />
            New category
          </Button>
        </div>
      </div>

      {loading && categories.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {categories.map((cat) => {
            const canEdit = true;
            return (
              <Card
                key={cat.id}
                className={`p-5 flex flex-col justify-between gap-4 ${cat.isArchived ? 'opacity-65' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-lg flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: cat.color }}
                    >
                      <CategoryIcon name={cat.icon} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">{cat.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {cat.userId === null ? 'Default' : 'Custom'}
                        {cat.isArchived ? ' · Archived' : ''}
                      </p>
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(cat)}
                        title="Edit category"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleArchiveToggle(cat)}
                        title={cat.isArchived ? 'Restore category' : 'Archive category'}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget(cat);
                          const fallback = categories.find((c) => c.id !== cat.id && !c.isArchived);
                          setReassignToId(fallback?.id ?? '');
                        }}
                        title="Delete category"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {cat.expenseCount ?? 0} transaction{(cat.expenseCount ?? 0) === 1 ? '' : 's'}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrency(fromCents(cat.totalSpentCents ?? 0), currency)}
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create/Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit category' : 'Create category'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Field label="Category name">
            <Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Pet Care" />
          </Field>
          <Field label="Icon">
            <Select value={icon} onChange={(e) => setIcon(e.target.value)}>
              {CATEGORY_ICONS.map((ic) => (
                <option key={ic} value={ic}>
                  {ic}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Color">
            <div className="flex flex-wrap gap-2 pt-1">
              {CATEGORY_COLOR_PALETTE.map((clr) => (
                <button
                  key={clr}
                  type="button"
                  onClick={() => setColor(clr)}
                  aria-label={`Color ${clr}`}
                  className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                    color === clr ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110' : ''
                  }`}
                  style={{ backgroundColor: clr }}
                />
              ))}
            </div>
          </Field>
          {isAdmin && !editing && (
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isSystem}
                onChange={(e) => setIsSystem(e.target.checked)}
                className="rounded border-slate-300"
              />
              Create as system-wide default category (visible to all users)
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create category'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Safe Delete / Reassign Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Remove "${deleteTarget?.name ?? ''}"`}
        maxWidth="max-w-md"
      >
        {deleteTarget && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
            {(deleteTarget.expenseCount ?? 0) > 0 ? (
              <>
                <p>
                  This category is linked to <strong className="text-slate-900 dark:text-white">{deleteTarget.expenseCount}</strong> expense(s).
                  To protect your financial history, choose a replacement category or archive it instead.
                </p>
                <Field label="Reassign existing expenses to">
                  <Select value={reassignToId} onChange={(e) => setReassignToId(e.target.value)}>
                    {activeOthers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                    Cancel
                  </Button>
                  <Button variant="secondary" disabled={deleteBusy} onClick={() => handleDelete(true)}>
                    Archive instead
                  </Button>
                  <Button variant="danger" disabled={deleteBusy || !reassignToId} onClick={() => handleDelete(false)}>
                    Reassign &amp; delete
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p>This category has no recorded expenses and can be safely deleted.</p>
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                    Cancel
                  </Button>
                  <Button variant="danger" disabled={deleteBusy} onClick={() => handleDelete(false)}>
                    Delete category
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

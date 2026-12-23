import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  BarChart3,
  FileDown,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  PlusCircle,
  Settings,
  Shield,
  Sun,
  Tag,
  User as UserIcon,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from './lib/api.ts';
import { AppProvider, useApp } from './lib/authContext.tsx';
import type { Category, PublicUser } from './shared/types.ts';
import { Button, ToastContainer } from './components/ui/Primitives.tsx';
import { ExpenseForm, ExpenseFormModal } from './components/ExpenseFormModal.tsx';
import { EntryAuthPage } from './pages/EntryAuthPage.tsx';
import { UserDashboardPage } from './pages/user/UserDashboardPage.tsx';
import { ExpenseHistoryPage } from './pages/user/ExpenseHistoryPage.tsx';
import { CreditsPage } from './pages/user/CreditsPage.tsx';
import { CategoriesPage } from './pages/user/CategoriesPage.tsx';
import { BudgetsPage } from './pages/user/BudgetsPage.tsx';
import { ReportsAnalyticsPage } from './pages/user/ReportsAnalyticsPage.tsx';
import { ExportCenterPage } from './pages/user/ExportCenterPage.tsx';
import { ProfileSettingsPage } from './pages/user/ProfileSettingsPage.tsx';
import { AdminOverviewPage } from './pages/admin/AdminOverviewPage.tsx';
import { AdminUsersPage } from './pages/admin/AdminUsersPage.tsx';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage.tsx';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage.tsx';

type NavItem = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

const USER_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'credits', label: 'Credited Amounts', icon: ArrowDownLeft },
  { id: 'add-expense', label: 'Add Expense', icon: PlusCircle },
  { id: 'expenses', label: 'All Expenses', icon: History },
  { id: 'categories', label: 'Categories', icon: Tag },
  { id: 'budgets', label: 'Budgets', icon: Wallet },
  { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
  { id: 'exports', label: 'Export Reports', icon: FileDown },
  { id: 'profile', label: 'Profile', icon: UserIcon },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ADMIN_NAV: NavItem[] = [
  { id: 'admin-overview', label: 'Admin Overview', icon: Shield },
  { id: 'admin-users', label: 'All Users', icon: Users },
  { id: 'admin-expenses', label: 'User Expenses', icon: History },
  { id: 'admin-reports', label: 'Global Reports', icon: BarChart3 },
  { id: 'admin-categories', label: 'Categories', icon: Tag },
  { id: 'admin-exports', label: 'Export Reports', icon: FileDown },
  { id: 'admin-settings', label: 'System Settings', icon: Settings },
  { id: 'admin-audit', label: 'Audit Logs', icon: FileText },
  { id: 'profile', label: 'Profile', icon: UserIcon },
];

function WorkspaceShell() {
  const { user, theme, toggleTheme, signOut, toasts, dismissToast, syncVersion } = useApp();
  const [activePage, setActivePage] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);

  const loadCategories = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ categories: Category[] }>('/api/categories');
      setCategories(res.categories);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadCategories();
    }
  }, [user, syncVersion, loadCategories]);

  const handleAuthenticated = (authedUser: PublicUser) => {
    setActivePage(authedUser.role === 'admin' ? 'admin-overview' : 'dashboard');
  };

  if (!user) {
    return (
      <>
        <EntryAuthPage onAuthenticated={handleAuthenticated} />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const isAdmin = user.role === 'admin';
  const navItems = isAdmin ? ADMIN_NAV : USER_NAV;
  const currentNav = navItems.find((n) => n.id === activePage) ?? navItems[0];

  const navigate = (page: string) => {
    setActivePage(page);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0 });
  };

  const renderPage = () => {
    // Protected Admin routes strictly guarded on both UI and server API
    if (isAdmin) {
      switch (activePage) {
        case 'admin-overview':
          return <AdminOverviewPage onNavigate={navigate} />;
        case 'admin-users':
          return <AdminUsersPage />;
        case 'admin-expenses':
          return (
            <ExpenseHistoryPage
              isAdminGlobal
              title="Global Expense Management"
              subtitle="View, filter, add, edit, or delete transactions across all registered users."
            />
          );
        case 'admin-reports':
          return (
            <ReportsAnalyticsPage
              isAdminGlobal
              title="Global Reports & Analytics"
              subtitle="Consolidated organization-wide charts and period reports."
            />
          );
        case 'admin-categories':
          return <CategoriesPage isAdminScope />;
        case 'admin-exports':
          return <ExportCenterPage isAdminScope />;
        case 'admin-settings':
          return <AdminSettingsPage />;
        case 'admin-audit':
          return <AdminAuditLogsPage />;
        case 'profile':
          return <ProfileSettingsPage mode="profile" />;
        default:
          return <AdminOverviewPage onNavigate={navigate} />;
      }
    }

    // Standard User routes
    switch (activePage) {
      case 'dashboard':
        return <UserDashboardPage onOpenAddExpense={() => setQuickAddOpen(true)} onNavigate={navigate} />;
      case 'credits':
        return <CreditsPage />;
      case 'add-expense':
        return (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Add Daily Expense
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Record a transaction with category, payment method, notes, and optional receipt attachment.
              </p>
            </div>
            <ExpenseForm
              categories={categories}
              onCategoriesChange={loadCategories}
              onSaved={() => navigate('expenses')}
            />
          </div>
        );
      case 'expenses':
        return <ExpenseHistoryPage />;
      case 'categories':
        return <CategoriesPage />;
      case 'budgets':
        return <BudgetsPage />;
      case 'reports':
        return <ReportsAnalyticsPage />;
      case 'exports':
        return <ExportCenterPage />;
      case 'profile':
        return <ProfileSettingsPage mode="profile" />;
      case 'settings':
        return <ProfileSettingsPage mode="settings" />;
      default:
        return <UserDashboardPage onOpenAddExpense={() => setQuickAddOpen(true)} onNavigate={navigate} />;
    }
  };

  const SidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => navigate(isAdmin ? 'admin-overview' : 'dashboard')}
          className="font-display text-lg font-bold tracking-tight text-[#172554] dark:text-white cursor-pointer"
        >
          ExpenseFlow
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Close menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer min-h-[40px] ${
                active
                  ? 'bg-[#172554] text-white dark:bg-indigo-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        <div className="px-3 py-2">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.fullName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {isAdmin ? 'Administrator' : 'User'} · {user.email}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void signOut();
          }}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer min-h-[40px]"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 sticky top-0 h-screen no-print">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 h-full z-10">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span>{isAdmin ? 'Admin Console' : 'Workspace'}</span>
              <span className="mx-2 text-slate-300 dark:text-slate-600">/</span>
              <span className="font-semibold text-slate-900 dark:text-white">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {!isAdmin && (
              <Button size="sm" onClick={() => setQuickAddOpen(true)}>
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Add expense</span>
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {renderPage()}
        </main>
      </div>

      <ExpenseFormModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        categories={categories}
        onCategoriesChange={loadCategories}
        onSaved={() => {}}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <WorkspaceShell />
    </AppProvider>
  );
}

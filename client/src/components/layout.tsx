import { useState, useEffect, useRef } from 'react';
import { Link, useLocation } from 'wouter';
import { LayoutDashboard, FilePlus, Settings, Calculator, ClipboardList, UtensilsCrossed, ShoppingCart, LogOut, User, Menu, X, Users, CalendarDays, Wallet, FileText, BookOpen, HardHat, ChevronDown, ChevronRight, IndianRupee, Smartphone, Download, Share, MoreHorizontal, Receipt, BarChart3, Languages, Package, History, QrCode, Fingerprint, BookUser } from 'lucide-react';
import logoImg from '@assets/logo1_1771660912341.png';
import { useCurrentUser, useLogout } from '@/hooks/use-reports';
import { Button } from '@/components/ui/button';
import { useLang } from '@/contexts/language-context';
import type { Lang } from '@/lib/translations';
import { hasAnyPermission, hasPermission, LABOUR_PERMISSION_KEYS, SALES_PERMISSION_KEYS } from '@shared/permissions';

// 'nomination-forms' added here so the menu stays open when you are on that page
const labourWorksPaths = ['/employee-master', '/licence-agreements', '/muster-roll', '/salary', '/salary-calculation-state-wise', '/skill-wage-rates', '/shift-duty', '/registers', '/form-xiii', '/form-vi-a', '/bonus-return', '/half-yearly-return', '/leave-with-wages', '/epfo-esic', '/letterhead', '/ptax-report', '/nomination-forms'];

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { data: user } = useCurrentUser();
  const logoutMutation = useLogout();
  const { tr, lang, setLang } = useLang();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [sidebarFocused, setSidebarFocused] = useState(false);
  const desktopMenuRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);
  const [labourOpen, setLabourOpen] = useState(() => labourWorksPaths.some(p => location.startsWith(p)));
  const [langMenuOpen, setLangMenuOpen] = useState(false);

  const can = (key: string) => hasPermission(user, key);

  const deferredPrompt = useRef<any>(null);
  const [showInstallBanner, setShowInstallBanner] = useState(false);
  const [isIos, setIsIos] = useState(false);

  useEffect(() => {
    if (!user) return;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
    if (isStandalone) return;

    const dismissKey = `pwa-install-dismissed:${user.id}`;
    const dismissed = localStorage.getItem(dismissKey);
    if (dismissed) return;

    const ua = navigator.userAgent;
    const isiOS = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream;
    if (isiOS) {
      setIsIos(true);
      setShowInstallBanner(true);
      return;
    }

    const handler = (e: Event) => {
      e.preventDefault();
      deferredPrompt.current = e;
      setShowInstallBanner(true);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, [user]);

  const handleInstall = async () => {
    if (deferredPrompt.current) {
      deferredPrompt.current.prompt();
      const result = await deferredPrompt.current.userChoice;
      if (result.outcome === 'accepted') {
        setShowInstallBanner(false);
      }
      deferredPrompt.current = null;
    }
  };

  const dismissInstallBanner = () => {
    setShowInstallBanner(false);
    if (user) {
      localStorage.setItem(`pwa-install-dismissed:${user.id}`, 'true');
    }
  };

  useEffect(() => {
    if (labourWorksPaths.some(p => location.startsWith(p))) {
      setLabourOpen(true);
    }
  }, [location]);

  const mainNavItems = [
    { href: '/', label: tr('dashboard'), icon: LayoutDashboard, perm: null },
    { href: '/new', label: tr('dailyCashExpense'), icon: FilePlus, perm: 'expense' },
    { href: '/cash-seal', label: tr('dailyCashSeal'), icon: Calculator, perm: 'cashseal' },
    { href: '/inventory', label: tr('dailyInventory'), icon: ClipboardList, perm: 'inventory' },
    { href: '/menu', label: tr('menuManager'), icon: UtensilsCrossed, perm: 'menu_manager' },
    { href: '/bom', label: 'Bill of Material', icon: Package, perm: 'bom' },
    { href: '/weekly-bom', label: 'Weekly Menu BOM', icon: CalendarDays, perm: 'weekly_bom' },
    { href: '/purchase-request', label: tr('purchaseRequest'), icon: ShoppingCart, perm: 'purchase_request' },
    { href: '/purchase-invoice', label: tr('purchaseInvoices'), icon: Receipt, perm: 'purchase_invoice' },
    { href: '/price-history', label: 'Price History', icon: History, perm: 'price_history' },
    { href: '/item-stock-report', label: 'Item Stock Report', icon: BarChart3, perm: 'item_stock_report' },
    { href: '/sales-invoice', label: tr('salesInvoiceLedger'), icon: FileText, perm: SALES_PERMISSION_KEYS as string[] },
    { href: '/contractor-meals', label: 'Contractor Meal Entry', icon: Users, perm: 'contractor_meal_entry' },
    ...(user?.role === 'admin' ? [{ href: '/canteen-coupons', label: 'Canteen Coupons', icon: Receipt, perm: null as string | null }] : []),
    { href: '/meal-register', label: tr('canteenRegister'), icon: UtensilsCrossed, perm: 'canteen_register' },
    { href: '/meal-diners', label: tr('canteenEmployeeMaster'), icon: BookUser, perm: 'canteen_employee_master' },
    { href: '/daily-pnl', label: tr('dailyPnl'), icon: BarChart3, perm: 'daily_pnl' },
    { href: '/monthly-pnl', label: tr('monthlyPnl'), icon: IndianRupee, perm: 'monthly_pnl' },
    ...(user?.role === 'admin' ? [{ href: '/yearly-client-report', label: 'Client Yearly Summary', icon: BarChart3, perm: null }] : []),
    { href: '/fixed-assets', label: 'Fixed Assets', icon: Package, perm: 'fixed_assets' },
    { href: '/qr-scanner', label: 'QR Scanner', icon: QrCode, perm: 'qr_scanner' },
    { href: '/daily-attendance', label: 'Fingerprint Entry', icon: Fingerprint, perm: 'fingerprint_entry' },
    { href: '/attendance-report', label: 'Attendance Report', icon: CalendarDays, perm: 'attendance_report' },
  ].filter(item => item.perm === null || hasAnyPermission(user, Array.isArray(item.perm) ? item.perm : [item.perm]));

  const labourSubItems = [
    { href: '/employee-master', label: tr('employeeMaster'), icon: Users, perm: 'labour_employee_master' },
    { href: '/licence-agreements', label: 'Licence & Agreement', icon: FileText, perm: 'labour_licence_agreement' },
    { href: '/muster-roll', label: tr('musterRoll'), icon: CalendarDays, perm: 'labour_muster_roll' },
    { href: '/salary', label: tr('salaryRegister'), icon: Wallet, perm: 'labour_salary_register' },
    { href: '/salary-calculation-state-wise', label: 'Salary Calculation State Wise', icon: IndianRupee, perm: 'labour_salary_state_wise' },
    { href: '/skill-wage-rates', label: tr('baseWageRates'), icon: IndianRupee, perm: 'labour_skill_wage_rates' },
    { href: '/shift-duty', label: tr('shiftDutyChart'), icon: CalendarDays, perm: 'labour_shift_duty' },
    { href: '/registers', label: tr('registers'), icon: BookOpen, perm: 'labour_registers' },
    { href: '/form-xiii', label: tr('workmenRegister'), icon: FileText, perm: 'labour_form_xiii' },
    { href: '/form-vi-a', label: tr('formVIA'), icon: FileText, perm: 'labour_form_vi_a' },
    { href: '/bonus-return', label: tr('bonusReturn'), icon: FileText, perm: 'labour_bonus_return' },
    { href: '/half-yearly-return', label: tr('halfYearlyReturn'), icon: FileText, perm: 'labour_half_yearly_return' },
    { href: '/leave-with-wages', label: tr('leaveWithWages'), icon: FileText, perm: 'labour_leave_with_wages' },
    { href: '/epfo-esic', label: tr('epfoEsic'), icon: FileText, perm: 'labour_epfo_esic' },
    { href: '/ptax-report', label: tr('ptaxReport'), icon: IndianRupee, perm: 'labour_ptax_report' },
    { href: '/letterhead', label: tr('letterheadLetters'), icon: FileText, perm: 'labour_letterhead' },
    { href: '/nomination-forms', label: 'Nomination Forms', icon: FileText, perm: 'labour_nomination_forms' },
  ].filter(item => can(item.perm));

  const bottomNavItems = [
    ...(user?.role === 'admin' ? [{ href: '/admin', label: tr('admin'), icon: Settings, perm: null }] : []),
  ];

  const isLabourActive = labourWorksPaths.some(p => location.startsWith(p));

  const sidebarVisible = sidebarOpen || sidebarHovered || sidebarFocused;
  const closeSidebar = () => {
    setSidebarOpen(false);
    setSidebarHovered(false);
    setSidebarFocused(false);
  };
  const closeSidebarAndFocusMenu = () => {
    const menuButton = window.matchMedia('(min-width: 768px)').matches ? desktopMenuRef.current : mobileMenuRef.current;
    menuButton?.focus();
    closeSidebar();
  };

  useEffect(() => {
    if (sidebarOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [sidebarOpen]);

  useEffect(() => {
    if (!sidebarVisible) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const active = document.activeElement;
        if (active instanceof HTMLElement && document.getElementById('main-sidebar')?.contains(active)) closeSidebarAndFocusMenu();
        else closeSidebar();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [sidebarVisible]);

  const renderNavLink = (item: { href: string; label: string; icon: any }, indent = false) => {
    const isActive = location === item.href;
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={closeSidebar}
        className={`
          flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-200
          ${indent ? 'ml-4 pl-4' : ''}
          ${isActive
            ? 'bg-primary text-primary-foreground shadow-md shadow-primary/20'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }
        `}
      >
        <Icon className="w-4 h-4" />
        {item.label}
      </Link>
    );
  };

  return (
    <div className="min-h-screen bg-muted/20 flex flex-col md:flex-row">
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 print:hidden"
          onClick={closeSidebar}
          data-testid="sidebar-overlay"
        />
      )}

      <button
        ref={desktopMenuRef}
        type="button"
        className="hidden md:flex fixed left-2 top-2 z-20 h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white shadow-md hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary print:hidden"
        aria-label={tr('openNavigation')}
        aria-controls="main-sidebar"
        aria-expanded={sidebarVisible}
        onClick={() => setSidebarOpen(true)}
        data-testid="button-menu-toggle-desktop"
      >
        <Menu className="h-5 w-5" />
      </button>

      <header className="md:hidden flex items-center justify-between px-4 py-2.5 bg-gradient-to-r from-slate-900 to-teal-900 sticky top-0 z-20 shadow-md">
        <div className="flex items-center gap-2.5">
          <button
            ref={mobileMenuRef}
            onClick={() => setSidebarOpen(true)}
            aria-label={tr('openNavigation')}
            aria-controls="main-sidebar"
            aria-expanded={sidebarVisible}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors"
            data-testid="button-menu-toggle"
          >
            <Menu className="w-5 h-5" />
          </button>
          <img src={logoImg} alt="DJ Hospitality" className="w-7 h-7 rounded-lg object-cover ring-1 ring-white/20" />
          <div>
            <h1 className="font-bold text-sm leading-tight text-white">DJ Hospitality</h1>
            <p className="text-[10px] text-teal-300/80 leading-tight">{tr('canteenManagement')}</p>
          </div>
        </div>
        {user && (
          <div className="flex items-center gap-2">
            <div className="text-right hidden sm:block">
              <p className="text-xs font-medium text-white leading-tight">{user.displayName}</p>
              <p className="text-[10px] text-teal-300/70 leading-tight capitalize">{user.role}</p>
            </div>
            <button
              onClick={() => logoutMutation.mutate()}
              disabled={logoutMutation.isPending}
              data-testid="button-logout-mobile"
              className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </header>

      <div
        className={`fixed inset-y-0 left-0 z-40 print:hidden ${sidebarVisible ? 'w-64' : 'hidden w-2 md:block'}`}
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
      >
      <aside
        id="main-sidebar"
        aria-hidden={!sidebarVisible}
        onFocus={(event) => setSidebarFocused(event.target.matches(':focus-visible'))}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setSidebarFocused(false);
        }}
        className={`
        fixed inset-y-0 left-0 w-64 bg-card border-r border-border z-40 flex flex-col
        transform transition-transform duration-200 ease-in-out
        ${sidebarVisible ? 'translate-x-0' : 'invisible -translate-x-full'}
      `}>
        <div className="p-6 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={logoImg} alt="DJ Hospitality" className="w-10 h-10 rounded-xl object-cover shadow-lg" />
            <div>
              <h1 className="font-bold text-lg leading-none">DJ Hospitality</h1>
              <p className="text-xs text-muted-foreground mt-1">{tr('canteenManagement')}</p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={closeSidebarAndFocusMenu}
            aria-label={tr('closeNavigation')}
            data-testid="button-close-sidebar"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>
        
        <nav className="p-4 space-y-1 flex-1 overflow-y-auto">
          {mainNavItems.map(item => renderNavLink(item))}

          {hasAnyPermission(user, LABOUR_PERMISSION_KEYS) && (
          <div className="pt-1">
            <button
              onClick={() => setLabourOpen(!labourOpen)}
              data-testid="button-labour-works-menu"
              className={`
                w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-200
                ${isLabourActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }
              `}
            >
              <HardHat className="w-4 h-4" />
              <span className="flex-1 text-left">{tr('labourWorks')}</span>
              {labourOpen
                ? <ChevronDown className="w-4 h-4" />
                : <ChevronRight className="w-4 h-4" />
              }
            </button>

            {labourOpen && (
              <div className="mt-1 space-y-0.5 border-l-2 border-border ml-6">
                {labourSubItems.map(item => renderNavLink(item, true))}
              </div>
            )}
          </div>
          )}

          {bottomNavItems.map(item => renderNavLink(item))}
        </nav>

        {user && (
          <div className="p-4 border-t border-border space-y-2">
            <div className="flex items-center gap-2 px-4 py-2">
              <User className="w-4 h-4 text-muted-foreground" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{user.displayName}</p>
                <p className="text-xs text-muted-foreground truncate">{user.clientName || user.role}</p>
              </div>
            </div>

            {/* Language switcher */}
            <div className="flex items-center gap-1.5 px-4">
              <Languages className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              {(["en", "hi", "bn"] as Lang[]).map(l => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  data-testid={`button-lang-${l}`}
                  className={`flex-1 text-xs py-1 rounded font-semibold transition-colors ${
                    lang === l
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:bg-muted/80"
                  }`}
                >
                  {l === "en" ? "EN" : l === "hi" ? "हिं" : "বাং"}
                </button>
              ))}
            </div>

            <Button
              variant="ghost"
              className="w-full justify-start gap-3 px-4 text-muted-foreground hover:text-destructive"
              onClick={() => logoutMutation.mutate()}
              disabled={logoutMutation.isPending}
              data-testid="button-logout"
            >
              <LogOut className="w-4 h-4" />
              {tr('logout')}
            </Button>
          </div>
        )}
      </aside>
      </div>

      <main className="flex-1 p-3 sm:p-4 md:p-8 md:pl-16 overflow-x-hidden pb-20 md:pb-8">
        {showInstallBanner && (
          <div className="max-w-6xl mx-auto mb-4">
            <div className="bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl p-4 shadow-lg text-white relative" data-testid="banner-install-app">
              <button onClick={dismissInstallBanner} className="absolute top-2 right-2 p-1 rounded-full hover:bg-white/20 transition" data-testid="button-dismiss-install">
                <X className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <Smartphone className="w-6 h-6" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-bold text-sm">{tr('installApp')}</h3>
                  <p className="text-xs text-blue-100 mt-0.5">
                    {isIos ? tr('installIosDesc') : tr('installDesc')}
                  </p>
                </div>
              </div>
              {isIos ? (
                <div className="mt-3 flex items-center justify-center gap-2 bg-white/10 rounded-lg p-2 text-xs">
                  <span>{tr('installTapShare')}</span>
                  <Share className="w-4 h-4" />
                  <span>{tr('installThenAdd')}</span>
                </div>
              ) : (
                <Button
                  onClick={handleInstall}
                  className="mt-3 w-full bg-white text-blue-700 hover:bg-blue-50 font-bold shadow"
                  size="sm"
                  data-testid="button-install-app"
                >
                  <Download className="w-4 h-4 mr-2" /> {tr('installBtn')}
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500">
          {children}
        </div>
      </main>

      {/* ── Bottom Navigation Bar (mobile only) ───────────────────── */}
      {user && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-slate-900/95 backdrop-blur border-t border-slate-700/60 shadow-2xl safe-area-inset-bottom">
          <div className="flex items-stretch h-16">
            {/* Dashboard — always visible */}
            <Link href="/" onClick={closeSidebar}
              className={`flex-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${location === '/' ? 'text-teal-400' : 'text-slate-400 hover:text-slate-200'}`}
              data-testid="bottom-nav-dashboard">
              <LayoutDashboard className="w-5 h-5" />
              <span className="text-[10px] font-medium">{tr('home')}</span>
            </Link>

            {/* Expense — if permitted */}
            {can('expense') && (
              <Link href="/new" onClick={closeSidebar}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${location === '/new' || location.startsWith('/report') ? 'text-teal-400' : 'text-slate-400 hover:text-slate-200'}`}
                data-testid="bottom-nav-expense">
                <FilePlus className="w-5 h-5" />
                <span className="text-[10px] font-medium">{tr('expense')}</span>
              </Link>
            )}

            {/* Cash Seal — if permitted */}
            {can('cashseal') && (
              <Link href="/cash-seal" onClick={closeSidebar}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${location.startsWith('/cash-seal') ? 'text-teal-400' : 'text-slate-400 hover:text-slate-200'}`}
                data-testid="bottom-nav-cashseal">
                <Calculator className="w-5 h-5" />
                <span className="text-[10px] font-medium">{tr('cashSeal')}</span>
              </Link>
            )}

            {/* Inventory — if permitted */}
            {can('inventory') && (
              <Link href="/inventory" onClick={closeSidebar}
                className={`flex-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${location.startsWith('/inventory') ? 'text-teal-400' : 'text-slate-400 hover:text-slate-200'}`}
                data-testid="bottom-nav-inventory">
                <ClipboardList className="w-5 h-5" />
                <span className="text-[10px] font-medium">{tr('inventory')}</span>
              </Link>
            )}

            {/* More — opens sidebar */}
            <button onClick={() => setSidebarOpen(true)}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 text-slate-400 hover:text-slate-200 transition-colors"
              data-testid="bottom-nav-more">
              <MoreHorizontal className="w-5 h-5" />
              <span className="text-[10px] font-medium">{tr('more')}</span>
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}

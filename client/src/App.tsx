import { Router, Switch, Route, Redirect, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Dashboard from "./pages/dashboard";
import NominationFormsPage from "./pages/nomination-forms";
import ReportForm from "./pages/report-form";
import Admin from "./pages/admin";
import CashSeal from "./pages/cash-seal";
import DailyInventory from "./pages/daily-inventory";
import MenuManager from "./pages/menu-manager";
import PurchaseRequest from "./pages/purchase-request";
import PurchaseRequestPDF from "./pages/purchase-request-pdf";
import PurchaseRequestReview from "./pages/purchase-request-review";
import PurchaseInvoice from "./pages/purchase-invoice";
import PurchaseInvoicePDF from "./pages/purchase-invoice-pdf";
import ReportPDF from "./pages/report-pdf";
import CashSealPDF from "./pages/cash-seal-pdf";
import CashSealMonthly from "./pages/cash-seal-monthly";
import InventoryPDF from "./pages/inventory-pdf";
import VendorReport from "./pages/vendor-report";
import EmployeeMaster from "./pages/employee-master";
import MusterRoll from "./pages/muster-roll";
import Salary from "./pages/salary";
import SalaryCalculationStateWise from "./pages/salary-calculation-state-wise";
import WageSlip from "./pages/wage-slip";
import Registers from "./pages/registers";
import FormXIII from "./pages/form-xiii";
import FormXIV from "./pages/form-xiv";
import FormXV from "./pages/form-xv";
import FormVIA from "./pages/form-vi-a";
import BonusReturn from "./pages/bonus-return";
import HalfYearlyReturn from "./pages/half-yearly-return";
import LeaveWithWages from "./pages/leave-with-wages";
import SkillWageRates from "./pages/skill-wage-rates";
import ShiftDuty from "./pages/shift-duty";
import EpfoEsic from "./pages/epfo-esic";
import LetterheadPage from "./pages/letterhead";
import PtaxReport from "./pages/ptax-report";
import SalesInvoicePage from "./pages/sales-invoice";
import FixedAssetsPage from "./pages/fixed-assets";
import DepreciationReportPage from "./pages/depreciation-report";
import SalesDashboard from "./pages/sales-dashboard";
import DailyPnlPage from "./pages/daily-pnl";
import MonthlyPnlPage from "./pages/monthly-pnl";
import YearlyClientReport from "./pages/yearly-client-report";
import BomPage from "./pages/bom";
import WeeklyBomPage from "./pages/weekly-bom";
import PriceHistoryPage from "./pages/price-history";
import ItemStockReportPage from "./pages/item-stock-report";
import EmployeeDashboard from "./pages/employee-dashboard";
import LicenceAgreementsPage from "./pages/licence-agreements";
import CanteenCouponsPage from "./pages/canteen-coupons";
import MealRegisterPage from "./pages/meal-register";
import MealDinersPage from "./pages/meal-diners";
import QrScannerPage from "./pages/qr-scanner";
import DailyAttendancePage from "./pages/daily-attendance";
import AttendanceReportPage from "./pages/attendance-report";
import ContractorMealsPage from "./pages/contractor-meals";
import AttendanceKiosk from "./pages/attendance-kiosk";
import Login from "./pages/login";
import { useCurrentUser } from "./hooks/use-reports";
import { hasAnyPermission, SALES_PERMISSION_KEYS } from "@shared/permissions";
import { LanguageProvider } from "./contexts/language-context";
import logoImg from "@assets/logo1_1771660912341.png";

function SplashScreen() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-teal-950 to-slate-900 relative overflow-hidden">
      {/* Background decorative circles */}
      <div className="absolute top-[-80px] left-[-80px] w-64 h-64 rounded-full bg-teal-500/10 blur-3xl" />
      <div className="absolute bottom-[-60px] right-[-60px] w-56 h-56 rounded-full bg-cyan-400/10 blur-3xl" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-teal-700/10 blur-3xl" />

      {/* Logo + title */}
      <div className="relative flex flex-col items-center gap-5 z-10">
        <div className="relative">
          <div className="absolute inset-0 rounded-3xl bg-teal-400/30 blur-xl scale-110 animate-pulse" />
          <img src={logoImg} alt="DJ Hospitality" className="relative w-24 h-24 rounded-3xl object-cover shadow-2xl shadow-teal-900/60 ring-2 ring-white/10" />
        </div>
        <div className="text-center">
          <h1 className="text-2xl font-bold text-white tracking-wide">DJ Hospitality</h1>
          <p className="text-sm text-teal-300/80 mt-1 font-medium">& Facility Management</p>
          <p className="text-xs text-slate-400 mt-0.5">Daily Cash Expance</p>
        </div>
        {/* Animated dots */}
        <div className="flex items-center gap-2 mt-2">
          {[0, 1, 2].map(i => (
            <span
              key={i}
              className="w-2 h-2 rounded-full bg-teal-400 animate-bounce"
              style={{ animationDelay: `${i * 0.15}s`, animationDuration: "0.8s" }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PermRoute({ perm, children }: { perm: string | string[]; children: React.ReactNode }) {
  const { data: user } = useCurrentUser();
  const keys = Array.isArray(perm) ? perm : [perm];
  if (!hasAnyPermission(user, keys)) return <Redirect to="/" />;
  return <>{children}</>;
}

function AdminRoute() {
  const { data: user } = useCurrentUser();
  if (user?.role !== "admin") return <Redirect to="/" />;
  return <Admin />;
}

function AdminOnlyRoute({ children }: { children: React.ReactNode }) {
  const { data: user } = useCurrentUser();
  if (user?.role !== "admin") return <Redirect to="/" />;
  return <>{children}</>;
}

function AuthenticatedRouter() {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/new">{() => <PermRoute perm="expense"><ReportForm /></PermRoute>}</Route>
      <Route path="/report/:id/pdf">{() => <PermRoute perm="expense"><ReportPDF /></PermRoute>}</Route>
      <Route path="/report/:id">{(params) => <PermRoute perm="expense"><ReportForm /></PermRoute>}</Route>
      <Route path="/admin" component={AdminRoute} />
      <Route path="/cash-seal/monthly">{() => <PermRoute perm="cashseal"><CashSealMonthly /></PermRoute>}</Route>
      <Route path="/cash-seal/yearly">{() => <PermRoute perm="cashseal"><CashSealMonthly yearly /></PermRoute>}</Route>
      <Route path="/cash-seal/:id/pdf">{() => <PermRoute perm="cashseal"><CashSealPDF /></PermRoute>}</Route>
      <Route path="/cash-seal">{() => <PermRoute perm="cashseal"><CashSeal /></PermRoute>}</Route>
      <Route path="/inventory/:id/pdf">{() => <PermRoute perm="inventory"><InventoryPDF /></PermRoute>}</Route>
      <Route path="/inventory">{() => <PermRoute perm="inventory"><DailyInventory /></PermRoute>}</Route>
      <Route path="/menu">{() => <PermRoute perm="menu_manager"><MenuManager /></PermRoute>}</Route>
      <Route path="/purchase-request">{() => <PermRoute perm="purchase_request"><PurchaseRequest /></PermRoute>}</Route>
      <Route path="/purchase-request/:id/pdf">{() => <PermRoute perm="purchase_request"><PurchaseRequestPDF /></PermRoute>}</Route>
      <Route path="/purchase-request/:id/review">{() => <AdminOnlyRoute><PurchaseRequestReview /></AdminOnlyRoute>}</Route>
      <Route path="/purchase-invoice">{() => <PermRoute perm="purchase_invoice"><PurchaseInvoice key="new" /></PermRoute>}</Route>
      <Route path="/purchase-invoice/from/:prId">{({ prId }) => <PermRoute perm="purchase_invoice"><PurchaseInvoice key={`from-${prId}`} /></PermRoute>}</Route>
      <Route path="/purchase-invoice/:id/duplicate">{({ id }) => <PermRoute perm="purchase_invoice"><PurchaseInvoice key={`duplicate-${id}`} /></PermRoute>}</Route>
      <Route path="/purchase-invoice/:id/edit">{({ id }) => <PermRoute perm="purchase_invoice"><PurchaseInvoice key={`edit-${id}`} /></PermRoute>}</Route>
      <Route path="/purchase-invoice/:id/pdf">{() => <PermRoute perm="purchase_invoice"><PurchaseInvoicePDF /></PermRoute>}</Route>
      <Route path="/vendor-report">{() => <AdminOnlyRoute><VendorReport /></AdminOnlyRoute>}</Route>
      <Route path="/employee-master">{() => <PermRoute perm="labour_employee_master"><EmployeeMaster /></PermRoute>}</Route>
      <Route path="/licence-agreements">{() => <PermRoute perm="labour_licence_agreement"><LicenceAgreementsPage /></PermRoute>}</Route>
      <Route path="/canteen-coupons">{() => <AdminOnlyRoute><CanteenCouponsPage /></AdminOnlyRoute>}</Route>
      <Route path="/meal-register">{() => <PermRoute perm="canteen_register"><MealRegisterPage /></PermRoute>}</Route>
      <Route path="/meal-diners">{() => <PermRoute perm="canteen_employee_master"><MealDinersPage /></PermRoute>}</Route>
      <Route path="/muster-roll">{() => <PermRoute perm="labour_muster_roll"><MusterRoll /></PermRoute>}</Route>
      <Route path="/salary">{() => <PermRoute perm="labour_salary_register"><Salary /></PermRoute>}</Route>
      <Route path="/salary/:id/slip">{() => <PermRoute perm="labour_salary_register"><WageSlip /></PermRoute>}</Route>
      <Route path="/salary-calculation-state-wise">{() => <PermRoute perm="labour_salary_state_wise"><SalaryCalculationStateWise /></PermRoute>}</Route>
      <Route path="/registers">{() => <PermRoute perm="labour_registers"><Registers /></PermRoute>}</Route>
      <Route path="/form-xiii">{() => <PermRoute perm="labour_form_xiii"><FormXIII /></PermRoute>}</Route>
      <Route path="/form-xiv/:id">{() => <PermRoute perm="labour_registers"><FormXIV /></PermRoute>}</Route>
      <Route path="/form-xv/:id">{() => <PermRoute perm="labour_registers"><FormXV /></PermRoute>}</Route>
      <Route path="/form-vi-a">{() => <PermRoute perm="labour_form_vi_a"><FormVIA /></PermRoute>}</Route>
      <Route path="/nomination-forms">{() => <PermRoute perm="labour_nomination_forms"><NominationFormsPage /></PermRoute>}</Route>
      <Route path="/bonus-return">{() => <PermRoute perm="labour_bonus_return"><BonusReturn /></PermRoute>}</Route>
      <Route path="/half-yearly-return">{() => <PermRoute perm="labour_half_yearly_return"><HalfYearlyReturn /></PermRoute>}</Route>
      <Route path="/leave-with-wages">{() => <PermRoute perm="labour_leave_with_wages"><LeaveWithWages /></PermRoute>}</Route>
      <Route path="/skill-wage-rates">{() => <PermRoute perm="labour_skill_wage_rates"><SkillWageRates /></PermRoute>}</Route>
      <Route path="/shift-duty">{() => <PermRoute perm="labour_shift_duty"><ShiftDuty /></PermRoute>}</Route>
      <Route path="/epfo-esic">{() => <PermRoute perm="labour_epfo_esic"><EpfoEsic /></PermRoute>}</Route>
      <Route path="/letterhead">{() => <PermRoute perm="labour_letterhead"><LetterheadPage /></PermRoute>}</Route>
      <Route path="/ptax-report">{() => <PermRoute perm="labour_ptax_report"><PtaxReport /></PermRoute>}</Route>
      <Route path="/sales-invoice">{() => <PermRoute perm={SALES_PERMISSION_KEYS}><SalesInvoicePage /></PermRoute>}</Route>
      <Route path="/sales-dashboard">{() => <PermRoute perm="sales_invoices"><SalesDashboard /></PermRoute>}</Route>
      <Route path="/daily-pnl">{() => <PermRoute perm="daily_pnl"><DailyPnlPage /></PermRoute>}</Route>
      <Route path="/monthly-pnl">{() => <PermRoute perm="monthly_pnl"><MonthlyPnlPage /></PermRoute>}</Route>
      <Route path="/yearly-client-report">{() => <AdminOnlyRoute><YearlyClientReport /></AdminOnlyRoute>}</Route>
      <Route path="/bom">{() => <PermRoute perm="bom"><BomPage /></PermRoute>}</Route>
      <Route path="/weekly-bom">{() => <PermRoute perm="weekly_bom"><WeeklyBomPage /></PermRoute>}</Route>
      <Route path="/price-history">{() => <PermRoute perm="price_history"><PriceHistoryPage /></PermRoute>}</Route>
      <Route path="/item-stock-report">{() => <PermRoute perm="item_stock_report"><ItemStockReportPage /></PermRoute>}</Route>
      <Route path="/contractor-meals">{() => <PermRoute perm="contractor_meal_entry"><ContractorMealsPage /></PermRoute>}</Route>
      <Route path="/fixed-assets">{() => <PermRoute perm="fixed_assets"><FixedAssetsPage /></PermRoute>}</Route>
      <Route path="/depreciation-report">{() => <PermRoute perm="fixed_assets"><DepreciationReportPage /></PermRoute>}</Route>
      <Route path="/qr-scanner">{() => <PermRoute perm="qr_scanner"><QrScannerPage /></PermRoute>}</Route>
      <Route path="/daily-attendance">{() => <PermRoute perm="fingerprint_entry"><DailyAttendancePage /></PermRoute>}</Route>
      <Route path="/attendance-report">{() => <PermRoute perm="attendance_report"><AttendanceReportPage /></PermRoute>}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function AppContent() {
  const [location] = useLocation();
  const { data: user, isLoading } = useCurrentUser();

  if (location === "/kiosk") {
    return <AttendanceKiosk />;
  }

  if (isLoading) {
    return <SplashScreen />;
  }

  if (!user) {
    return <Login />;
  }

  if (user.role === 'employee') {
    return <EmployeeDashboard />;
  }

  return <AuthenticatedRouter />;
}

function App() {
  return (
    <Router base={import.meta.env.BASE_URL}>
      <QueryClientProvider client={queryClient}>
        <LanguageProvider>
          <TooltipProvider>
            <Toaster />
            <AppContent />
          </TooltipProvider>
        </LanguageProvider>
      </QueryClientProvider>
    </Router>
  );
}

export default App;

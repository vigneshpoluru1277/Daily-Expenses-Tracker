import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CategoryBreakdownItem, CurrencyCode, Expense, MonthlyReport, PublicUser } from '../shared/types.ts';
import { CURRENCIES } from '../shared/types.ts';

function pdfMoney(amount: number, currency: CurrencyCode): string {
  // jsPDF standard Helvetica does not render ₹ reliably; use ISO code prefix cleanly
  const cfg = CURRENCIES[currency] || CURRENCIES.INR;
  const formatted = new Intl.NumberFormat(cfg.locale, {
    minimumFractionDigits: cfg.code === 'JPY' ? 0 : 2,
    maximumFractionDigits: cfg.code === 'JPY' ? 0 : 2,
  }).format(amount);
  return `${cfg.code} ${formatted}`;
}

export interface PdfReportOptions {
  title: string;
  periodLabel: string;
  user: PublicUser | null;
  scopeLabel: string;
  currency: CurrencyCode;
  totalAmount: number;
  budgetAmount?: number;
  remainingBudget?: number;
  categoryBreakdown: CategoryBreakdownItem[];
  expenses: Expense[];
  monthlyReport?: MonthlyReport;
}

export function generateFinancialPdf(opts: PdfReportOptions): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;

  // Header band
  doc.setFillColor(23, 37, 84); // Navy #172554
  doc.rect(0, 0, pageWidth, 86, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('ExpenseFlow', margin, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(opts.title, margin, 56);
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, pageWidth - margin, 36, { align: 'right' });
  doc.text(`Period: ${opts.periodLabel}`, pageWidth - margin, 52, { align: 'right' });
  doc.text(opts.scopeLabel, pageWidth - margin, 68, { align: 'right' });

  let y = 112;

  // User details row
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Account Details', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  y += 15;
  if (opts.user) {
    doc.text(`Name: ${opts.user.fullName}    |    Email: ${opts.user.email}    |    Role: ${opts.user.role}`, margin, y);
  } else {
    doc.text(`Scope: ${opts.scopeLabel}`, margin, y);
  }
  y += 22;

  // Summary metric boxes
  const boxGap = 12;
  const cols = opts.budgetAmount && opts.budgetAmount > 0 ? 4 : 3;
  const boxW = (pageWidth - margin * 2 - boxGap * (cols - 1)) / cols;
  const boxH = 52;

  const cards = [
    { label: 'TOTAL EXPENSES', value: pdfMoney(opts.totalAmount, opts.currency) },
    { label: 'TRANSACTIONS', value: String(opts.expenses.length) },
    {
      label: 'TOP CATEGORY',
      value: opts.categoryBreakdown[0]?.categoryName ?? 'None',
    },
  ];
  if (opts.budgetAmount && opts.budgetAmount > 0) {
    cards.push({
      label: 'REMAINING BUDGET',
      value: pdfMoney(opts.remainingBudget ?? opts.budgetAmount - opts.totalAmount, opts.currency),
    });
  }

  cards.forEach((c, idx) => {
    const x = margin + idx * (boxW + boxGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, boxW, boxH, 5, 5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(c.label, x + 10, y + 18);
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(String(c.value).slice(0, 20), x + 10, y + 38);
  });

  y += boxH + 26;

  // Visual category horizontal bar chart drawn natively in PDF vector graphics
  if (opts.categoryBreakdown.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Category Spending Breakdown', margin, y);
    y += 14;

    const topCats = opts.categoryBreakdown.slice(0, 8);
    const maxTotal = Math.max(1, topCats[0]?.total ?? 1);
    const barMaxW = pageWidth - margin * 2 - 220;

    for (const item of topCats) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(51, 65, 85);
      doc.text(item.categoryName.slice(0, 24), margin, y + 9);

      // Track
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(margin + 125, y, barMaxW, 10, 3, 3, 'F');
      // Fill
      const hex = item.color.replace('#', '');
      const r = Number.parseInt(hex.slice(0, 2), 16) || 79;
      const g = Number.parseInt(hex.slice(2, 4), 16) || 70;
      const b = Number.parseInt(hex.slice(4, 6), 16) || 229;
      doc.setFillColor(r, g, b);
      const fillW = Math.max(4, (item.total / maxTotal) * barMaxW);
      doc.roundedRect(margin + 125, y, fillW, 10, 3, 3, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${pdfMoney(item.total, opts.currency)} (${item.percentage.toFixed(1)}%)`,
        pageWidth - margin,
        y + 9,
        { align: 'right' }
      );
      y += 18;
    }

    y += 14;
  }

  // Budget summary section
  if (opts.budgetAmount && opts.budgetAmount > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Budget Summary', margin, y);
    y += 8;
    const util = ((opts.totalAmount / opts.budgetAmount) * 100).toFixed(1);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Monthly Budget', 'Amount Spent', 'Remaining Balance', 'Utilization']],
      body: [[
        pdfMoney(opts.budgetAmount, opts.currency),
        pdfMoney(opts.totalAmount, opts.currency),
        pdfMoney(opts.remainingBudget ?? opts.budgetAmount - opts.totalAmount, opts.currency),
        `${util}%`,
      ]],
      headStyles: { fillColor: [79, 70, 229], textColor: 255, fontSize: 9 },
      bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
      theme: 'grid',
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 22;
  }

  // Daily bar chart for monthly report if available
  if (opts.monthlyReport && opts.monthlyReport.dailyTrends.length > 0 && y < 600) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Daily Spending Distribution', margin, y);
    y += 12;
    const chartH = 74;
    const chartW = pageWidth - margin * 2;
    const trends = opts.monthlyReport.dailyTrends;
    const maxDay = Math.max(1, ...trends.map((d) => d.total));
    const slotW = chartW / trends.length;

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + chartH, margin + chartW, y + chartH);

    trends.forEach((d, idx) => {
      const h = (d.total / maxDay) * (chartH - 12);
      const x = margin + idx * slotW + 1.5;
      if (d.total > 0) {
        doc.setFillColor(79, 70, 229);
        doc.rect(x, y + chartH - h, Math.max(2, slotW - 3), h, 'F');
      }
      if ((idx + 1) % 5 === 0 || idx === 0) {
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(d.label, x + slotW / 2 - 1, y + chartH + 9, { align: 'center' });
      }
    });
    y += chartH + 28;
  }

  // Transactions table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Transaction Details', margin, y);

  autoTable(doc, {
    startY: y + 8,
    margin: { left: margin, right: margin },
    head: [['Date', 'Title', 'Category', 'Method', 'Amount']],
    body: opts.expenses.slice(0, 250).map((e) => [
      e.expenseDate,
      e.title.slice(0, 32),
      e.categoryName ?? 'Uncategorized',
      e.paymentMethod,
      pdfMoney(e.amount, opts.currency),
    ]),
    headStyles: { fillColor: [23, 37, 84], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      4: { halign: 'right', fontStyle: 'bold' },
    },
    didDrawPage: (data) => {
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(
        `ExpenseFlow Financial Statement · Page ${data.pageNumber}`,
        pageWidth / 2,
        doc.internal.pageSize.getHeight() - 18,
        { align: 'center' }
      );
    },
  });

  const safeSlug = opts.periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`expenseflow-report-${safeSlug}.pdf`);
}

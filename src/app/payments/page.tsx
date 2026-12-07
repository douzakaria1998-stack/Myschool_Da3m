'use client';

import React, { useState, useMemo } from 'react';
import { useApp, calcStudentFinancesPure } from '../../context/AppContext';
import { StudentRecord } from '../../types';
import {
  CreditCard,
  Search,
  Printer,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Wallet,
  Download,
  Receipt,
  User,
  Check,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Layers,
  Filter
} from 'lucide-react';
import StudentPaymentModal from '../../components/StudentPaymentModal';
import StudentProfileModal from '../../components/StudentProfileModal';
import MultiGroupPaymentModal from '../../components/MultiGroupPaymentModal';
import {
  isSummaryRow,
  formatToYYYYMMDD,
  getDefaultSessionIndex,
  isGroupEnded
} from '../../utils/sessionUtils';
import { normalizeArabicName } from '../../utils/barcodeUtils';
import { getPaymentTransactions, PaymentRecordItem } from '../../utils/paymentLogger';
import {
  printSingleThermalReceipt,
  printBatchThermalReceipts,
  ThermalReceiptData
} from '../../utils/printUtils';

type MainTab = 'paid' | 'debts' | 'credits';
type PrintFilter = 'all' | 'printed' | 'not_printed';
type PaidCompletionFilter = 'all' | 'full' | 'partial';
type DebtSubFilter = 'all' | 'unpaid' | 'partial';

interface EnrollmentPaymentRow {
  key: string;
  groupId: string;
  subject: string;
  teacherName: string;
  isVip: boolean;
  groupEnded: boolean;
  sessionCount: number;
  paidSessionNumber: number;
  paidSessionDate: string;
  lastPaidDate: string;
  lastPaidTime: string;
  lastPaidTimestamp: number;
  student: StudentRecord;
  fee: number;
  totalReceived: number;
  debt: number;
  credit: number;
  attendedCount: number;
  isPrinted: boolean;
  inPrintQueue: boolean;
  printedAtStr?: string;
}

export default function PaymentsPage() {
  const { data, printQueue, markReceiptsPrinted } = useApp();

  // Main section tab: Paid History vs Debts vs Students We Owe Money (Surplus Credit)
  const [activeTab, setActiveTab] = useState<MainTab>('paid');

  // Filters
  const [printFilter, setPrintFilter] = useState<PrintFilter>('all');
  const [paidCompletionFilter, setPaidCompletionFilter] = useState<PaidCompletionFilter>('all');
  const [debtSubFilter, setDebtSubFilter] = useState<DebtSubFilter>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [dateFilterMode, setDateFilterMode] = useState<'all' | 'today' | 'custom'>('all');
  const [customDate, setCustomDate] = useState<string>(() => formatToYYYYMMDD(new Date()).replace(/\//g, '-'));
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Pagination
  const [page, setPage] = useState<number>(1);
  const pageSize = 30;

  // Modals
  const [activePaymentModal, setActivePaymentModal] = useState<{ groupId: string; student: StudentRecord } | null>(null);
  const [activeProfileModal, setActiveProfileModal] = useState<{ groupId: string; student: StudentRecord } | null>(null);
  const [activeMultiPayModal, setActiveMultiPayModal] = useState<{
    student: { name: string; barcode?: string; phone?: string };
    subjectFilter?: string;
  } | null>(null);

  // Build lookup map of latest payment transaction per (groupId, rowId / normalizedName)
  const latestTxByEnrollment = useMemo(() => {
    const cloudTxs: PaymentRecordItem[] = Array.isArray(data.paymentTransactions)
      ? (data.paymentTransactions as PaymentRecordItem[])
      : [];
    const localTxs: PaymentRecordItem[] = typeof window !== 'undefined' ? getPaymentTransactions() : [];

    const mapByRow = new Map<string, PaymentRecordItem>();
    const mapByName = new Map<string, PaymentRecordItem>();

    [...cloudTxs, ...localTxs].forEach((tx) => {
      if (!tx || !tx.groupId || !(tx.amount > 0)) return;
      const gid = tx.groupId.trim().toUpperCase();
      if (tx.studentRowId) {
        const rKey = `${gid}_${tx.studentRowId}`;
        const prev = mapByRow.get(rKey);
        if (!prev || (tx.timestamp || 0) > (prev.timestamp || 0)) {
          mapByRow.set(rKey, tx);
        }
      }
      if (tx.studentName) {
        const nKey = `${gid}_${normalizeArabicName(tx.studentName)}`;
        const prev = mapByName.get(nKey);
        if (!prev || (tx.timestamp || 0) > (prev.timestamp || 0)) {
          mapByName.set(nKey, tx);
        }
      }
    });

    return { mapByRow, mapByName };
  }, [data.paymentTransactions]);

  // Queued receipt lookup (anything currently in printQueue is unprinted)
  const queuedKeys = useMemo(() => {
    const set = new Set<string>();
    (printQueue || []).forEach((q) => {
      const gid = (q.groupId || '').trim().toUpperCase();
      if (gid && q.studentRowId) {
        set.add(`${gid}_${q.studentRowId}`);
      }
    });
    return set;
  }, [printQueue]);

  // Compute all student-group financial rows across the center
  const allRows = useMemo<EnrollmentPaymentRow[]>(() => {
    const rows: EnrollmentPaymentRow[] = [];
    const printedMap = data.printedReceipts || {};

    Object.entries(data.groupData || {}).forEach(([gid, gSheet]) => {
      if (!gSheet || !Array.isArray(gSheet.students)) return;
      const cleanGid = gid.trim().toUpperCase();
      if ((data.deletedGroups || []).some((dg) => dg.trim().toUpperCase() === cleanGid)) return;

      const gMeta = data.groups.find((g) => g.id.trim().toUpperCase() === cleanGid);
      const isVip =
        cleanGid.startsWith('BACV') ||
        cleanGid.includes('VIP') ||
        Boolean(gSheet.isVip) ||
        Boolean(gMeta?.isVip) ||
        Boolean(gSheet.type?.includes('10000'));
      const effectiveType = gSheet.type || gMeta?.type || (isVip ? '4-10000' : '4-2500');
      const sessionDates = gSheet.sessionDates || gMeta?.sessionDates || [];
      const sessionCount = sessionDates.length || gSheet.sessionCount || gMeta?.sessionCount || 4;
      const ended = isGroupEnded(gSheet, gMeta, data.pricingTiers);

      gSheet.students.forEach((rawStudent) => {
        if (!rawStudent || !rawStudent.name?.trim() || isSummaryRow(rawStudent, cleanGid)) return;

        const calculated = calcStudentFinancesPure(
          rawStudent,
          effectiveType,
          data.pricingTiers,
          { ...gSheet, groupId: cleanGid, isVip, sessionCount }
        );

        const fee = calculated.fee || 0;
        const totalReceived = calculated.totalReceived || 0;
        const debt = calculated.debt || 0;
        const credit = calculated.credit ?? Math.max(0, totalReceived - fee);
        const attendedCount = (calculated.attendance || [])
          .slice(0, sessionCount)
          .filter((a) => a === 'P' || a === 'ح').length;

        const rowKey = `${cleanGid}_${calculated.rowId}`;
        const nameKey = `${cleanGid}_${normalizeArabicName(calculated.name)}`;
        const tx = latestTxByEnrollment.mapByRow.get(rowKey) || latestTxByEnrollment.mapByName.get(nameKey);

        // Determine paid session index & date
        let paidSessionIdx = -1;
        if (tx && typeof tx.sessionIndex === 'number' && tx.sessionIndex >= 0) {
          paidSessionIdx = tx.sessionIndex;
        } else {
          for (let i = (calculated.payments || []).length - 1; i >= 0; i--) {
            if ((Number(calculated.payments[i]) || 0) > 0) {
              paidSessionIdx = i;
              break;
            }
          }
        }
        if (paidSessionIdx < 0) {
          paidSessionIdx = getDefaultSessionIndex(gSheet, new Date());
        }

        const paidSessionDate = sessionDates[paidSessionIdx]
          ? formatToYYYYMMDD(sessionDates[paidSessionIdx])
          : '';

        const lastPaidDate = tx?.dateStr
          ? formatToYYYYMMDD(tx.dateStr)
          : paidSessionDate || (sessionDates[0] ? formatToYYYYMMDD(sessionDates[0]) : '');
        const lastPaidTime = tx?.timeStr || '';
        const lastPaidTimestamp = tx?.timestamp || (lastPaidDate ? new Date(lastPaidDate.replace(/\//g, '-')).getTime() || 0 : 0);

        // Printed status check
        const inQueue = queuedKeys.has(rowKey);
        const byRow = printedMap[rowKey];
        const byName = printedMap[`${cleanGid}_NAME_${normalizeArabicName(calculated.name)}`];
        const printedEntry =
          byRow && byName
            ? (byRow.updatedAt || 0) >= (byName.updatedAt || 0)
              ? byRow
              : byName
            : byRow || byName;
        const isPrinted = Boolean(
          !inQueue &&
            printedEntry?.printed &&
            (typeof printedEntry.paidAmountAtPrint !== 'number' ||
              totalReceived <= printedEntry.paidAmountAtPrint)
        );

        rows.push({
          key: rowKey,
          groupId: cleanGid,
          subject: gSheet.subject || gMeta?.subject || '',
          teacherName: gSheet.teacherName || gMeta?.teacherName || '',
          isVip,
          groupEnded: ended,
          sessionCount,
          paidSessionNumber: Math.min(paidSessionIdx + 1, sessionCount),
          paidSessionDate,
          lastPaidDate,
          lastPaidTime,
          lastPaidTimestamp,
          student: calculated,
          fee,
          totalReceived,
          debt,
          credit,
          attendedCount,
          isPrinted,
          inPrintQueue: inQueue,
          printedAtStr: printedEntry?.printedAtStr
        });
      });
    });

    return rows;
  }, [data.groupData, data.groups, data.deletedGroups, data.pricingTiers, data.printedReceipts, latestTxByEnrollment, queuedKeys]);

  // Global KPI counts across all rows
  const kpis = useMemo(() => {
    const paidRows = allRows.filter((r) => r.totalReceived > 0);
    const printedCount = paidRows.filter((r) => r.isPrinted).length;
    const notPrintedCount = paidRows.length - printedCount;
    const totalCollected = paidRows.reduce((s, r) => s + r.totalReceived, 0);

    const debtRows = allRows.filter((r) => r.debt > 0);
    const totalDebt = debtRows.reduce((s, r) => s + r.debt, 0);

    const creditRows = allRows.filter((r) => r.credit > 0);
    const totalCreditOwed = creditRows.reduce((s, r) => s + r.credit, 0);

    return {
      paidCount: paidRows.length,
      printedCount,
      notPrintedCount,
      totalCollected,
      debtCount: debtRows.length,
      totalDebt,
      creditCount: creditRows.length,
      totalCreditOwed
    };
  }, [allRows]);

  // Filtered rows for the active tab
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim();
    const qNorm = normalizeArabicName(q);
    const qUpper = q.toUpperCase();
    const qDigits = q.replace(/[^0-9]/g, '');
    const todayStr = formatToYYYYMMDD(new Date());
    const targetCustomDate = customDate ? formatToYYYYMMDD(customDate) : '';

    let list = allRows.filter((row) => {
      if (activeTab === 'paid') {
        if (row.totalReceived <= 0) return false;
        if (printFilter === 'printed' && !row.isPrinted) return false;
        if (printFilter === 'not_printed' && row.isPrinted) return false;
        if (paidCompletionFilter === 'full' && row.debt > 0) return false;
        if (paidCompletionFilter === 'partial' && row.debt <= 0) return false;

        if (dateFilterMode === 'today' && row.lastPaidDate !== todayStr) return false;
        if (dateFilterMode === 'custom' && targetCustomDate && row.lastPaidDate !== targetCustomDate) return false;
      } else if (activeTab === 'debts') {
        if (row.debt <= 0) return false;
        if (debtSubFilter === 'unpaid' && row.totalReceived > 0) return false;
        if (debtSubFilter === 'partial' && row.totalReceived <= 0) return false;
      } else if (activeTab === 'credits') {
        if (row.credit <= 0) return false;
      }

      if (groupFilter !== 'all' && row.groupId !== groupFilter) return false;

      if (q) {
        const sNorm = normalizeArabicName(row.student.name);
        const bc = (row.student.barcode || '').toUpperCase();
        const phoneDigits = (row.student.phone || '').replace(/[^0-9]/g, '');
        const subjNorm = normalizeArabicName(row.subject);
        const teacherNorm = normalizeArabicName(row.teacherName);

        const matchName = sNorm.includes(qNorm);
        const matchBarcode = bc.includes(qUpper);
        const matchGroup = row.groupId.includes(qUpper);
        const matchPhone = qDigits.length >= 3 && phoneDigits.includes(qDigits);
        const matchSubjOrTeacher = subjNorm.includes(qNorm) || teacherNorm.includes(qNorm);

        if (!matchName && !matchBarcode && !matchGroup && !matchPhone && !matchSubjOrTeacher) {
          return false;
        }
      }

      return true;
    });

    if (activeTab === 'paid') {
      list = [...list].sort((a, b) => (b.lastPaidTimestamp || 0) - (a.lastPaidTimestamp || 0));
    } else if (activeTab === 'debts') {
      list = [...list].sort((a, b) => b.debt - a.debt);
    } else {
      list = [...list].sort((a, b) => b.credit - a.credit);
    }

    return list;
  }, [
    allRows,
    activeTab,
    printFilter,
    paidCompletionFilter,
    debtSubFilter,
    groupFilter,
    dateFilterMode,
    customDate,
    searchQuery
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredRows, safePage]
  );

  // Build ThermalReceiptData for a row
  const buildReceiptDataForRow = (row: EnrollmentPaymentRow): ThermalReceiptData => {
    const receiptNo = `${row.groupId}-${(row.student.rowId || 1).toString().padStart(3, '0')}`;
    const now = new Date();
    const dateStr = row.lastPaidDate || now.toLocaleDateString('ar-DZ');
    const timeStr = row.lastPaidTime || now.toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' });
    return {
      receiptNo,
      centerName: data.centerName || 'مؤسسة دعم',
      cycle: data.cycle || '',
      academicYear: data.academicYear || '',
      date: dateStr,
      time: timeStr,
      studentName: row.student.name,
      studentPhone: row.student.phone,
      groupId: row.groupId,
      subject: row.subject,
      teacherName: row.teacherName,
      amount: row.totalReceived,
      totalFee: row.fee,
      totalPaid: row.totalReceived,
      balance: row.totalReceived - row.fee,
      sessionNumber: row.paidSessionNumber,
      totalSessions: row.sessionCount,
      sessionDate: row.paidSessionDate || undefined
    };
  };

  const handlePrintSingleRow = (row: EnrollmentPaymentRow) => {
    printSingleThermalReceipt(buildReceiptDataForRow(row));
    markReceiptsPrinted(
      [{ groupId: row.groupId, rowId: row.student.rowId, studentName: row.student.name, paidAmount: row.totalReceived }],
      true
    );
  };

  const handleBatchPrintUnprintedInView = () => {
    const unprinted = paginatedRows.filter((r) => r.totalReceived > 0 && !r.isPrinted);
    if (unprinted.length === 0) return;
    printBatchThermalReceipts(unprinted.map(buildReceiptDataForRow));
    markReceiptsPrinted(
      unprinted.map((r) => ({
        groupId: r.groupId,
        rowId: r.student.rowId,
        studentName: r.student.name,
        paidAmount: r.totalReceived
      })),
      true
    );
  };

  const handleMarkFilteredAsPrinted = () => {
    const unprinted = filteredRows.filter((r) => r.totalReceived > 0 && !r.isPrinted);
    if (unprinted.length === 0) return;
    if (!confirm(`هل تريد تحديد ${unprinted.length} وصل في القائمة الحالية كـ "مطبوع"؟`)) return;
    markReceiptsPrinted(
      unprinted.map((r) => ({
        groupId: r.groupId,
        rowId: r.student.rowId,
        studentName: r.student.name,
        paidAmount: r.totalReceived
      })),
      true
    );
  };

  const handleExportCsv = () => {
    const headers =
      activeTab === 'paid'
        ? ['#', 'التلميذ', 'الباركود', 'الهاتف', 'الفوج', 'المادة', 'الأستاذ', 'الحصة', 'تاريخ الدفع', 'المطلوب (دج)', 'المسدد (دج)', 'المتبقي (دج)', 'حالة الوصل']
        : activeTab === 'debts'
        ? ['#', 'التلميذ', 'الباركود', 'الهاتف', 'الفوج', 'المادة', 'الأستاذ', 'الحضور (P)', 'المطلوب (دج)', 'المسدد (دج)', 'الدين المتبقي (دج)']
        : ['#', 'التلميذ', 'الباركود', 'الهاتف', 'الفوج', 'المادة', 'الأستاذ', 'حالة الفوج', 'الحضور (P)', 'المستحق الفعلي (دج)', 'المسدد (دج)', 'الفائض للتلميذ (دج)'];

    const csvLines = [headers.join(',')];
    filteredRows.forEach((r, idx) => {
      if (activeTab === 'paid') {
        csvLines.push(
          [
            idx + 1,
            `"${r.student.name}"`,
            `"${r.student.barcode || ''}"`,
            `"${r.student.phone || ''}"`,
            `"${r.groupId}"`,
            `"${r.subject}"`,
            `"${r.teacherName}"`,
            `"الحصة ${r.paidSessionNumber}/${r.sessionCount}"`,
            `"${r.lastPaidDate}${r.lastPaidTime ? ' ' + r.lastPaidTime : ''}"`,
            r.fee,
            r.totalReceived,
            r.debt,
            `"${r.isPrinted ? 'مطبوع' : 'غير مطبوع'}"`
          ].join(',')
        );
      } else if (activeTab === 'debts') {
        csvLines.push(
          [
            idx + 1,
            `"${r.student.name}"`,
            `"${r.student.barcode || ''}"`,
            `"${r.student.phone || ''}"`,
            `"${r.groupId}"`,
            `"${r.subject}"`,
            `"${r.teacherName}"`,
            `"${r.attendedCount}/${r.sessionCount}"`,
            r.fee,
            r.totalReceived,
            r.debt
          ].join(',')
        );
      } else {
        csvLines.push(
          [
            idx + 1,
            `"${r.student.name}"`,
            `"${r.student.barcode || ''}"`,
            `"${r.student.phone || ''}"`,
            `"${r.groupId}"`,
            `"${r.subject}"`,
            `"${r.teacherName}"`,
            `"${r.groupEnded ? 'مكتمل' : 'نشط'}"`,
            `"${r.attendedCount}/${r.sessionCount}"`,
            r.fee,
            r.totalReceived,
            r.credit
          ].join(',')
        );
      }
    });

    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const tabLabel = activeTab === 'paid' ? 'المدفوعات' : activeTab === 'debts' ? 'الديون' : 'فائض_التلاميذ';
    a.href = url;
    a.download = `سجل_${tabLabel}_${formatToYYYYMMDD(new Date()).replace(/\//g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const unprintedOnPageCount = useMemo(
    () => paginatedRows.filter((r) => r.totalReceived > 0 && !r.isPrinted).length,
    [paginatedRows]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '32px' }}>
      {/* Page Header */}
      <div
        className="m3-card"
        style={{
          padding: '18px 22px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              backgroundColor: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <CreditCard size={24} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 900, color: 'var(--md-sys-color-on-surface)' }}>
              قسم المدفوعات والوضعية المالية للتلاميذ
            </h1>
            <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
              سجل التلاميذ المسددين، حالة طباعة الوصولات (مطبوع / غير مطبوع)، الديون المستحقة، والأرصدة الفائضة للتلاميذ
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() =>
              setActiveMultiPayModal({
                student: { name: '' }
              })
            }
            className="m3-btn m3-btn-primary m3-btn-sm"
            style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <CreditCard size={15} />
            <span>+ تسجيل دفعة جديدة</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="m3-btn m3-btn-outlined m3-btn-sm"
            style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Download size={15} />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {/* Interactive KPI Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
          gap: '12px'
        }}
      >
        <div
          onClick={() => {
            setActiveTab('paid');
            setPrintFilter('all');
            setPage(1);
          }}
          className="m3-card"
          style={{
            padding: '14px 16px',
            cursor: 'pointer',
            border: activeTab === 'paid' && printFilter === 'all' ? '2px solid #0284c7' : undefined
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--md-sys-color-on-surface-variant)' }}>
              سجل المسددين (الإجمالي)
            </span>
            <CheckCircle2 size={18} color="#0284c7" />
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#0284c7' }}>
            {kpis.totalCollected.toLocaleString()} <span style={{ fontSize: '0.78rem' }}>دج</span>
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)', marginTop: '2px' }}>
            {kpis.paidCount} عملية تسديد مسجلة
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('paid');
            setPrintFilter('printed');
            setPage(1);
          }}
          className="m3-card"
          style={{
            padding: '14px 16px',
            cursor: 'pointer',
            border: activeTab === 'paid' && printFilter === 'printed' ? '2px solid #16a34a' : undefined
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#15803d' }}>وصولات مطبوعة (Printed)</span>
            <Printer size={18} color="#16a34a" />
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#15803d' }}>{kpis.printedCount}</div>
          <div style={{ fontSize: '0.74rem', color: '#166534', marginTop: '2px' }}>تمت طباعة وصل التسديد ✓</div>
        </div>

        <div
          onClick={() => {
            setActiveTab('paid');
            setPrintFilter('not_printed');
            setPage(1);
          }}
          className="m3-card"
          style={{
            padding: '14px 16px',
            cursor: 'pointer',
            border: activeTab === 'paid' && printFilter === 'not_printed' ? '2px solid #d97706' : undefined
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#b45309' }}>غير مطبوعة (Not Printed)</span>
            <Clock size={18} color="#d97706" />
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#b45309' }}>{kpis.notPrintedCount}</div>
          <div style={{ fontSize: '0.74rem', color: '#92400e', marginTop: '2px' }}>بانتظار طباعة الوصل</div>
        </div>

        <div
          onClick={() => {
            setActiveTab('debts');
            setPage(1);
          }}
          className="m3-card"
          style={{
            padding: '14px 16px',
            cursor: 'pointer',
            border: activeTab === 'debts' ? '2px solid #dc2626' : undefined
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#b91c1c' }}>الديون المستحقة (Debts)</span>
            <AlertTriangle size={18} color="#dc2626" />
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#dc2626' }}>
            {kpis.totalDebt.toLocaleString()} <span style={{ fontSize: '0.78rem' }}>دج</span>
          </div>
          <div style={{ fontSize: '0.74rem', color: '#991b1b', marginTop: '2px' }}>{kpis.debtCount} تلميذ غير مسدد</div>
        </div>

        <div
          onClick={() => {
            setActiveTab('credits');
            setPage(1);
          }}
          className="m3-card"
          style={{
            padding: '14px 16px',
            cursor: 'pointer',
            border: activeTab === 'credits' ? '2px solid #7c3aed' : undefined
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#6d28d9' }}>مستحقات للتلاميذ (فائض لهم)</span>
            <Wallet size={18} color="#7c3aed" />
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#6d28d9' }}>
            {kpis.totalCreditOwed.toLocaleString()} <span style={{ fontSize: '0.78rem' }}>دج</span>
          </div>
          <div style={{ fontSize: '0.74rem', color: '#5b21b6', marginTop: '2px' }}>
            {kpis.creditCount} تلميذ له رصيد فائض عندنا
          </div>
        </div>
      </div>

      {/* Main 3 Section Tabs + Filter Toolbar */}
      <div className="m3-card" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* Primary Tabs */}
        <div
          style={{
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            paddingBottom: '12px'
          }}
        >
          <button
            type="button"
            onClick={() => {
              setActiveTab('paid');
              setPage(1);
            }}
            className="m3-btn"
            style={{
              fontWeight: 800,
              fontSize: '0.86rem',
              padding: '8px 16px',
              borderRadius: '10px',
              backgroundColor: activeTab === 'paid' ? '#0284c7' : 'var(--md-sys-color-surface-container)',
              color: activeTab === 'paid' ? '#fff' : 'var(--md-sys-color-on-surface)',
              border: activeTab === 'paid' ? '1px solid #0284c7' : '1px solid var(--md-sys-color-outline-variant)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Receipt size={16} />
            <span>سجل التلاميذ المسددين ({kpis.paidCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('debts');
              setPage(1);
            }}
            className="m3-btn"
            style={{
              fontWeight: 800,
              fontSize: '0.86rem',
              padding: '8px 16px',
              borderRadius: '10px',
              backgroundColor: activeTab === 'debts' ? '#dc2626' : 'var(--md-sys-color-surface-container)',
              color: activeTab === 'debts' ? '#fff' : '#b91c1c',
              border: activeTab === 'debts' ? '1px solid #dc2626' : '1px solid #fecaca',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <AlertTriangle size={16} />
            <span>الديون المستحقة على التلاميذ ({kpis.debtCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('credits');
              setPage(1);
            }}
            className="m3-btn"
            style={{
              fontWeight: 800,
              fontSize: '0.86rem',
              padding: '8px 16px',
              borderRadius: '10px',
              backgroundColor: activeTab === 'credits' ? '#7c3aed' : 'var(--md-sys-color-surface-container)',
              color: activeTab === 'credits' ? '#fff' : '#6d28d9',
              border: activeTab === 'credits' ? '1px solid #7c3aed' : '1px solid #ddd6fe',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Wallet size={16} />
            <span>تلاميذ لهم رصيد فائض عندنا ({kpis.creditCount})</span>
          </button>
        </div>

        {/* Sub-filters for Active Tab */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          {activeTab === 'paid' && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface-variant)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <Filter size={14} /> حالة الوصل:
              </span>
              {(
                [
                  { id: 'all', label: `الكل (${kpis.paidCount})`, activeBg: '#0284c7' },
                  { id: 'printed', label: `مطبوع ✓ (${kpis.printedCount})`, activeBg: '#16a34a' },
                  { id: 'not_printed', label: `غير مطبوع ⏳ (${kpis.notPrintedCount})`, activeBg: '#d97706' }
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setPrintFilter(pill.id);
                    setPage(1);
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '999px',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: printFilter === pill.id ? `1px solid ${pill.activeBg}` : '1px solid var(--md-sys-color-outline-variant)',
                    backgroundColor: printFilter === pill.id ? pill.activeBg : 'var(--md-sys-color-surface-container-low)',
                    color: printFilter === pill.id ? '#fff' : 'var(--md-sys-color-on-surface)'
                  }}
                >
                  {pill.label}
                </button>
              ))}

              <span style={{ margin: '0 4px', color: 'var(--md-sys-color-outline-variant)' }}>|</span>

              {(
                [
                  { id: 'all', label: 'كل التسديدات' },
                  { id: 'full', label: 'مسدد بالكامل ✓' },
                  { id: 'partial', label: 'دفع جزئي' }
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setPaidCompletionFilter(pill.id);
                    setPage(1);
                  }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '999px',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: paidCompletionFilter === pill.id ? '1px solid #0f172a' : '1px solid var(--md-sys-color-outline-variant)',
                    backgroundColor: paidCompletionFilter === pill.id ? '#0f172a' : 'transparent',
                    color: paidCompletionFilter === pill.id ? '#fff' : 'var(--md-sys-color-on-surface-variant)'
                  }}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'debts' && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface-variant)' }}>
                نوع الدين:
              </span>
              {(
                [
                  { id: 'all', label: 'جميع المدينين' },
                  { id: 'unpaid', label: 'لم يسدد شيئاً (0 دج)' },
                  { id: 'partial', label: 'سدد جزءاً وبقي عليه دين' }
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setDebtSubFilter(pill.id);
                    setPage(1);
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '999px',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    border: debtSubFilter === pill.id ? '1px solid #dc2626' : '1px solid var(--md-sys-color-outline-variant)',
                    backgroundColor: debtSubFilter === pill.id ? '#dc2626' : 'var(--md-sys-color-surface-container-low)',
                    color: debtSubFilter === pill.id ? '#fff' : 'var(--md-sys-color-on-surface)'
                  }}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'credits' && (
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#6d28d9' }}>
              💡 التلاميذ الذين دفعوا مبلغاً أكبر من مستحقات حصصهم الفعلية (مثلاً بعد انتهاء الفوج بغيابات أو تحويل فوج أو تخفيض) ولهم رصيد فائض بذمة المدرسة.
            </div>
          )}

          {/* Batch Print / Mark Printed shortcuts for Paid tab */}
          {activeTab === 'paid' && unprintedOnPageCount > 0 && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleBatchPrintUnprintedInView}
                className="m3-btn m3-btn-sm"
                style={{
                  backgroundColor: '#f59e0b',
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: '0.76rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                <Printer size={14} />
                <span>طباعة غير المطبوعة في الصفحة ({unprintedOnPageCount})</span>
              </button>
              <button
                type="button"
                onClick={handleMarkFilteredAsPrinted}
                className="m3-btn m3-btn-outlined m3-btn-sm"
                style={{ fontSize: '0.75rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <Check size={14} />
                <span>تحديد القائمة كمطبوع ✓</span>
              </button>
            </div>
          )}
        </div>

        {/* Search + Group + Date Filter Row */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 260px' }}>
            <Search
              size={16}
              style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="ابحث باسم التلميذ، الباركود، الهاتف، الفوج، المادة، أو الأستاذ..."
              className="m3-input"
              style={{ paddingRight: '36px', width: '100%', height: '38px', fontSize: '0.85rem' }}
            />
          </div>

          <select
            value={groupFilter}
            onChange={(e) => {
              setGroupFilter(e.target.value);
              setPage(1);
            }}
            className="m3-input"
            style={{ width: '200px', height: '38px', fontSize: '0.82rem', fontWeight: 700 }}
          >
            <option value="all">جميع الأفواج ({data.groups.length})</option>
            {data.groups.map((g) => (
              <option key={g.id} value={g.id.trim().toUpperCase()}>
                {g.id} - {g.subject} ({g.teacherName})
              </option>
            ))}
          </select>

          {activeTab === 'paid' && (
            <>
              <select
                value={dateFilterMode}
                onChange={(e) => {
                  setDateFilterMode(e.target.value as 'all' | 'today' | 'custom');
                  setPage(1);
                }}
                className="m3-input"
                style={{ width: '150px', height: '38px', fontSize: '0.82rem', fontWeight: 700 }}
              >
                <option value="all">كل التواريخ</option>
                <option value="today">تسديدات اليوم</option>
                <option value="custom">تاريخ محدد...</option>
              </select>

              {dateFilterMode === 'custom' && (
                <input
                  type="date"
                  value={customDate}
                  onChange={(e) => {
                    setCustomDate(e.target.value);
                    setPage(1);
                  }}
                  className="m3-input"
                  style={{ width: '155px', height: '38px', fontSize: '0.82rem', direction: 'ltr' }}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Results Table */}
      <div className="m3-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          style={{
            padding: '12px 18px',
            backgroundColor: 'var(--md-sys-color-surface-container-low)',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '0.82rem',
            fontWeight: 700
          }}
        >
          <span>
            عدد النتائج المطابقة: <strong>{filteredRows.length}</strong> سجل
          </span>
          {activeTab === 'paid' && (
            <span style={{ color: '#0284c7' }}>
              مجموع المسدد في النتائج:{' '}
              <strong>
                {filteredRows.reduce((s, r) => s + r.totalReceived, 0).toLocaleString()} دج
              </strong>
            </span>
          )}
          {activeTab === 'debts' && (
            <span style={{ color: '#dc2626' }}>
              إجمالي الديون في النتائج:{' '}
              <strong>
                {filteredRows.reduce((s, r) => s + r.debt, 0).toLocaleString()} دج
              </strong>
            </span>
          )}
          {activeTab === 'credits' && (
            <span style={{ color: '#6d28d9' }}>
              إجمالي الفائض للتلاميذ في النتائج:{' '}
              <strong>
                {filteredRows.reduce((s, r) => s + r.credit, 0).toLocaleString()} دج
              </strong>
            </span>
          )}
        </div>

        {paginatedRows.length === 0 ? (
          <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--md-sys-color-on-surface-variant)' }}>
            <Layers size={36} style={{ margin: '0 auto 10px', opacity: 0.4 }} />
            <div style={{ fontWeight: 800, fontSize: '0.95rem' }}>لا توجد سجلات مطابقة للبحث أو التصفية المحددة</div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
              <thead>
                <tr
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container)',
                    borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                    textAlign: 'right'
                  }}
                >
                  <th style={{ padding: '10px 12px', width: '42px' }}>#</th>
                  <th style={{ padding: '10px 12px' }}>التلميذ</th>
                  <th style={{ padding: '10px 12px' }}>الفوج والمادة</th>
                  {activeTab === 'paid' && <th style={{ padding: '10px 12px' }}>الحصة / تاريخ الدفع</th>}
                  {activeTab !== 'paid' && <th style={{ padding: '10px 12px', textAlign: 'center' }}>الحضور (P)</th>}
                  <th style={{ padding: '10px 12px', textAlign: 'center' }}>المطلوب</th>
                  <th style={{ padding: '10px 12px', textAlign: 'center' }}>المسدد</th>
                  {activeTab === 'paid' && (
                    <>
                      <th style={{ padding: '10px 12px', textAlign: 'center' }}>الوضعية</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center' }}>حالة الطباعة</th>
                    </>
                  )}
                  {activeTab === 'debts' && (
                    <th style={{ padding: '10px 12px', textAlign: 'center' }}>الدين المتبقي</th>
                  )}
                  {activeTab === 'credits' && (
                    <th style={{ padding: '10px 12px', textAlign: 'center' }}>المبلغ الفائض للتلميذ</th>
                  )}
                  <th style={{ padding: '10px 12px', textAlign: 'center' }}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRows.map((row, idx) => {
                  const rowNum = (safePage - 1) * pageSize + idx + 1;
                  return (
                    <tr
                      key={row.key}
                      style={{
                        borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                        backgroundColor:
                          idx % 2 === 1 ? 'var(--md-sys-color-surface-container-lowest)' : 'transparent'
                      }}
                    >
                      <td style={{ padding: '10px 12px', color: 'var(--md-sys-color-outline)', fontWeight: 700 }}>
                        {rowNum}
                      </td>

                      {/* Student */}
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 800, color: 'var(--md-sys-color-on-surface)' }}>
                          {row.student.name}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--md-sys-color-on-surface-variant)', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {row.student.barcode && <span dir="ltr">{row.student.barcode}</span>}
                          {row.student.phone && <span dir="ltr">{row.student.phone}</span>}
                        </div>
                      </td>

                      {/* Group & Subject */}
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span
                            style={{
                              fontWeight: 900,
                              padding: '2px 7px',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                              backgroundColor: row.isVip ? '#fef3c7' : '#e0f2fe',
                              color: row.isVip ? '#92400e' : '#0369a1'
                            }}
                          >
                            {row.groupId}
                          </span>
                          <span style={{ fontWeight: 700 }}>{row.subject}</span>
                          {activeTab === 'credits' && (
                            <span
                              style={{
                                fontSize: '0.68rem',
                                padding: '1px 6px',
                                borderRadius: '4px',
                                backgroundColor: row.groupEnded ? '#f1f5f9' : '#dcfce7',
                                color: row.groupEnded ? '#475569' : '#166534',
                                fontWeight: 700
                              }}
                            >
                              {row.groupEnded ? 'فوج مكتمل' : 'فوج نشط'}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                          الأستاذ: {row.teacherName}
                        </div>
                      </td>

                      {/* Session / Date OR Attendance */}
                      {activeTab === 'paid' ? (
                        <td style={{ padding: '10px 12px' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.78rem', color: 'var(--md-sys-color-primary)' }}>
                            الحصة {row.paidSessionNumber} من {row.sessionCount}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--md-sys-color-on-surface-variant)' }} dir="ltr">
                            {row.lastPaidDate || '—'} {row.lastPaidTime ? `• ${row.lastPaidTime}` : ''}
                          </div>
                        </td>
                      ) : (
                        <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 800 }}>
                          {row.attendedCount} / {row.sessionCount}
                        </td>
                      )}

                      {/* Fee */}
                      <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 700 }}>
                        {row.fee.toLocaleString()} دج
                      </td>

                      {/* Total Paid */}
                      <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 900, color: '#15803d' }}>
                        {row.totalReceived.toLocaleString()} دج
                      </td>

                      {/* Status / Debt / Credit */}
                      {activeTab === 'paid' && (
                        <>
                          <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                            {row.debt > 0 ? (
                              <span
                                style={{
                                  fontSize: '0.73rem',
                                  fontWeight: 800,
                                  padding: '3px 8px',
                                  borderRadius: '999px',
                                  backgroundColor: '#fef2f2',
                                  color: '#b91c1c',
                                  border: '1px solid #fecaca'
                                }}
                              >
                                متبقي: {row.debt.toLocaleString()} دج
                              </span>
                            ) : (
                              <span
                                style={{
                                  fontSize: '0.73rem',
                                  fontWeight: 800,
                                  padding: '3px 8px',
                                  borderRadius: '999px',
                                  backgroundColor: '#dcfce7',
                                  color: '#15803d'
                                }}
                              >
                                مسدد بالكامل ✓
                              </span>
                            )}
                          </td>

                          <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() =>
                                markReceiptsPrinted(
                                  [
                                    {
                                      groupId: row.groupId,
                                      rowId: row.student.rowId,
                                      studentName: row.student.name,
                                      paidAmount: row.totalReceived
                                    }
                                  ],
                                  !row.isPrinted
                                )
                              }
                              title={
                                row.isPrinted
                                  ? `مطبوع ${row.printedAtStr ? `(${row.printedAtStr})` : ''} — اضغط لتحديده كغير مطبوع`
                                  : 'غير مطبوع — اضغط لتحديده كمطبوع يدوياً'
                              }
                              style={{
                                cursor: 'pointer',
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                border: row.isPrinted ? '1px solid #86efac' : '1px solid #fcd34d',
                                backgroundColor: row.isPrinted ? '#dcfce7' : '#fffbeb',
                                color: row.isPrinted ? '#166534' : '#b45309',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                            >
                              {row.isPrinted ? (
                                <>
                                  <Check size={13} />
                                  <span>مطبوع</span>
                                </>
                              ) : (
                                <>
                                  <Clock size={13} />
                                  <span>{row.inPrintQueue ? 'في الطابور (غير مطبوع)' : 'غير مطبوع'}</span>
                                </>
                              )}
                            </button>
                          </td>
                        </>
                      )}

                      {activeTab === 'debts' && (
                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                          <span
                            style={{
                              fontSize: '0.85rem',
                              fontWeight: 900,
                              color: '#dc2626',
                              backgroundColor: '#fef2f2',
                              border: '1px solid #fecaca',
                              padding: '3px 10px',
                              borderRadius: '8px',
                              display: 'inline-block'
                            }}
                          >
                            {row.debt.toLocaleString()} دج
                          </span>
                        </td>
                      )}

                      {activeTab === 'credits' && (
                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                          <span
                            style={{
                              fontSize: '0.85rem',
                              fontWeight: 900,
                              color: '#6d28d9',
                              backgroundColor: '#f5f3ff',
                              border: '1px solid #ddd6fe',
                              padding: '3px 10px',
                              borderRadius: '8px',
                              display: 'inline-block'
                            }}
                          >
                            + {row.credit.toLocaleString()} دج
                          </span>
                        </td>
                      )}

                      {/* Actions */}
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: '6px', flexWrap: 'nowrap' }}>
                          {activeTab === 'paid' && (
                            <button
                              type="button"
                              onClick={() => handlePrintSingleRow(row)}
                              className="m3-btn m3-btn-sm"
                              style={{
                                backgroundColor: row.isPrinted ? 'var(--md-sys-color-surface-container-high)' : '#0284c7',
                                color: row.isPrinted ? 'var(--md-sys-color-on-surface)' : '#fff',
                                padding: '4px 9px',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="طباعة وصل حراري (80mm) وتحديده كمطبوع"
                            >
                              <Printer size={13} />
                              <span>{row.isPrinted ? 'إعادة طباعة' : 'طباعة وصل'}</span>
                            </button>
                          )}

                          {activeTab === 'debts' && (
                            <button
                              type="button"
                              onClick={() =>
                                setActiveMultiPayModal({
                                  student: {
                                    name: row.student.name,
                                    barcode: row.student.barcode,
                                    phone: row.student.phone
                                  },
                                  subjectFilter: row.subject
                                })
                              }
                              className="m3-btn m3-btn-sm"
                              style={{
                                backgroundColor: '#16a34a',
                                color: '#fff',
                                padding: '4px 10px',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="تسديد مستحقات هذا التلميذ وطباعة الوصل"
                            >
                              <CreditCard size={13} />
                              <span>تسديد الآن</span>
                            </button>
                          )}

                          {activeTab === 'credits' && (
                            <button
                              type="button"
                              onClick={() => setActivePaymentModal({ groupId: row.groupId, student: row.student })}
                              className="m3-btn m3-btn-sm"
                              style={{
                                backgroundColor: '#7c3aed',
                                color: '#fff',
                                padding: '4px 10px',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="تسوية أو تعديل المبلغ المدفوع للتلميذ"
                            >
                              <RotateCcw size={13} />
                              <span>تسوية الرصيد</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setActivePaymentModal({ groupId: row.groupId, student: row.student })}
                            className="m3-btn m3-btn-outlined m3-btn-sm"
                            style={{ padding: '4px 8px', fontSize: '0.73rem' }}
                            title="تعديل المدفوعات / التخفيض لهذا الفوج"
                          >
                            <Receipt size={13} />
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveProfileModal({ groupId: row.groupId, student: row.student })}
                            className="m3-btn m3-btn-outlined m3-btn-sm"
                            style={{ padding: '4px 8px', fontSize: '0.73rem' }}
                            title="فتح ملف التلميذ"
                          >
                            <User size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div
            style={{
              padding: '12px 18px',
              borderTop: '1px solid var(--md-sys-color-outline-variant)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.8rem'
            }}
          >
            <span>
              صفحة <strong>{safePage}</strong> من <strong>{totalPages}</strong>
            </span>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="m3-btn m3-btn-outlined m3-btn-sm"
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="m3-btn m3-btn-outlined m3-btn-sm"
              >
                <ChevronLeft size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {activePaymentModal && (
        <StudentPaymentModal
          groupId={activePaymentModal.groupId}
          student={activePaymentModal.student}
          onClose={() => setActivePaymentModal(null)}
        />
      )}

      {activeProfileModal && (
        <StudentProfileModal
          groupId={activeProfileModal.groupId}
          student={activeProfileModal.student}
          onClose={() => setActiveProfileModal(null)}
        />
      )}

      {activeMultiPayModal && (
        <MultiGroupPaymentModal
          isOpen={true}
          onClose={() => setActiveMultiPayModal(null)}
          initialStudent={activeMultiPayModal.student.name ? activeMultiPayModal.student : undefined}
          initialSubjectFilter={activeMultiPayModal.subjectFilter}
        />
      )}
    </div>
  );
}

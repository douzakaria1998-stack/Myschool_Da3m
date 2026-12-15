'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useApp, calcStudentFinancesPure } from '../context/AppContext';
import { StudentRecord, GroupMeta } from '../types';
import {
  X,
  CreditCard,
  Printer,
  Check,
  Search,
  Plus,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Scan,
  Layers,
  Sparkles,
  ArrowRight,
  UserCheck
} from 'lucide-react';
import { normalizeArabicName, getBarcodeCandidates } from '../utils/barcodeUtils';
import { isSummaryRow, isVipGroupId, normalizeSubjectName, getDefaultSessionIndex, resolvePaymentSessionIndex, formatToYYYYMMDD } from '../utils/sessionUtils';
import { playSuccessChime } from '../utils/soundUtils';
import { sanitizePrintTitle } from '../utils/printTitleUtils';
import { normalizeScannedBarcode } from '../utils/barcodeUtils';
import { saveReceiptPdfToServer, saveBatchReceiptsPdfToServer } from '../utils/receiptSaveUtils';
import { printHtmlSafely, ThermalReceiptData, buildThermalReceiptDocumentHtml, buildCombinedThermalDocumentHtml } from '../utils/printUtils';
import { DiscountType, DiscountDuration } from '../types';
import DiscountEditorControl, { formatDiscountLabel } from './DiscountEditorControl';
import { RECEIPT_LOGO_SRC } from '../utils/receiptLogo';
import { getReceiptAbsenceInfo } from '../utils/absenceReceiptUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  initialStudent?: { name: string; barcode?: string; phone?: string };
  initialSubjectFilter?: string;
  onPaymentSuccess?: (studentName: string, settledGroupIds: string[]) => void;
}

interface EnrolledGroupItem {
  groupId: string;
  subject: string;
  teacherName: string;
  isVip: boolean;
  day1?: string;
  time1?: string;
  totalFee: number;
  totalReceived: number;
  currentDebt: number;
  payingNow: number | string;
  isSelected: boolean;
  isNewEnrollment?: boolean;
  discount?: DiscountType;
  customDiscountFee?: number;
  discountDuration?: DiscountDuration;
  absenceNote?: string;
}

function formatTiming(t?: string | number): string {
  if (!t) return '';
  const str = String(t).trim();
  const num = parseFloat(str);
  if (!isNaN(num) && num > 0 && num < 1) {
    const totalMinutes = Math.round(num * 24 * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  return str;
}

export default function MultiGroupPaymentModal({
  isOpen,
  onClose,
  initialStudent,
  initialSubjectFilter,
  onPaymentSuccess
}: Props) {
  const { data, recordMultiGroupPayment, applyStudentDiscount, markReceiptsPrinted } = useApp();

  // Inline discount editing state
  const [editingDiscountGroupId, setEditingDiscountGroupId] = useState<string | null>(null);
  const [draftDiscount, setDraftDiscount] = useState<{
    discount: DiscountType;
    customDiscountFee?: number;
    discountDuration?: DiscountDuration;
  }>({ discount: '1' });

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<{
    name: string;
    barcode: string;
    phone: string;
  } | null>(null);

  // Filter & Mode states
  const [activeSubjectFilter, setActiveSubjectFilter] = useState<string>(initialSubjectFilter || '');
  const [paymentMode, setPaymentMode] = useState<'full' | 'manual'>('full');

  // Group payments list
  const [groupItems, setGroupItems] = useState<EnrolledGroupItem[]>([]);
  const [additionalGroupId, setAdditionalGroupId] = useState('');
  const [showPaidGroups, setShowPaidGroups] = useState(false);

  // Print settings
  const [receiptFormat, setReceiptFormat] = useState<'thermal' | 'a4'>('thermal');
  const [receiptScope, setReceiptScope] = useState<'paid_only' | 'all'>('paid_only');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Collect unique students across the center
  const allUniqueStudents = useMemo(() => {
    const studentMap = new Map<string, { name: string; barcode: string; phone: string; groupCount: number; totalDebt: number }>();

    Object.entries(data.groupData).forEach(([gid, group]) => {
      (group.students || []).forEach((s) => {
        if (isSummaryRow(s, gid) || !s.name?.trim()) return;
        const norm = normalizeArabicName(s.name);
        const existing = studentMap.get(norm);
        const debt = s.debt > 0 ? s.debt : 0;
        if (existing) {
          existing.groupCount += 1;
          existing.totalDebt += debt;
          if (!existing.barcode && s.barcode) existing.barcode = s.barcode;
          if (!existing.phone && s.phone) existing.phone = s.phone;
        } else {
          studentMap.set(norm, {
            name: s.name.trim(),
            barcode: s.barcode || '',
            phone: s.phone || '',
            groupCount: 1,
            totalDebt: debt
          });
        }
      });
    });

    return Array.from(studentMap.values());
  }, [data.groupData]);

  // Matching search results
  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [];

    const candidates = getBarcodeCandidates(q);
    const qNorm = normalizeArabicName(q);
    const qDigits = q.replace(/[^0-9]/g, '');

    return allUniqueStudents.filter((stu) => {
      const sNorm = normalizeArabicName(stu.name);
      const sBarcodeUpper = (stu.barcode || '').toUpperCase();
      const sPhoneClean = (stu.phone || '').replace(/[^0-9]/g, '');

      // Name match
      if (sNorm.includes(qNorm) || qNorm.includes(sNorm)) return true;

      // Barcode match with candidate permutations
      for (const cand of candidates) {
        const candUpper = cand.toUpperCase();
        if (sBarcodeUpper && candUpper === sBarcodeUpper) return true;
      }

      // Phone match
      if (qDigits.length >= 4 && sPhoneClean.includes(qDigits)) return true;

      return false;
    }).slice(0, 10);
  }, [searchQuery, allUniqueStudents]);

  // Select student and build their enrolled groups
  const handleSelectStudent = (stu: { name: string; barcode: string; phone: string }, subjFilterOverride?: string) => {
    setSelectedStudent(stu);
    setSearchQuery('');

    const normName = normalizeArabicName(stu.name);
    const barcodeUpper = (stu.barcode || '').toUpperCase();
    const effectiveFilter = subjFilterOverride !== undefined ? subjFilterOverride : (activeSubjectFilter || initialSubjectFilter || '');
    const normFilter = normalizeSubjectName(effectiveFilter);

    const items: EnrolledGroupItem[] = [];

    Object.entries(data.groupData).forEach(([gid, group]) => {
      const found = (group.students || []).find(
        (s) =>
          !isSummaryRow(s, gid) &&
          ((barcodeUpper && s.barcode && s.barcode.toUpperCase() === barcodeUpper) ||
            normalizeArabicName(s.name) === normName)
      );

      if (found) {
        const groupMeta = data.groups.find((g) => g.id === gid);
        const isVipGroup =
          isVipGroupId(gid) ||
          gid.toUpperCase().includes('VIP') ||
          Boolean(group.isVip) ||
          Boolean(groupMeta?.isVip) ||
          Boolean(group.type?.includes('10000')) ||
          Boolean(groupMeta?.type?.includes('10000'));

        const targetType = group.type || groupMeta?.type || (isVipGroup ? '4-10000' : '4-2500');
        const finances = calcStudentFinancesPure(
          found,
          targetType,
          data.pricingTiers,
          { ...group, groupId: gid, isVip: isVipGroup }
        );

        const expectedFee = finances.fee;
        const totalPaid = finances.totalReceived;
        const effectiveDebt = finances.debt;
        const itemSubject = group.subject || groupMeta?.subject || '';

        const matchesSubject = !effectiveFilter || normalizeSubjectName(itemSubject) === normFilter;
        const shouldSelect = matchesSubject && effectiveDebt > 0;

        items.push({
          groupId: gid,
          subject: itemSubject,
          teacherName: group.teacherName || groupMeta?.teacherName || '',
          isVip: isVipGroup,
          day1: group.day1 || groupMeta?.day1,
          time1: group.time1 || groupMeta?.time1,
          totalFee: expectedFee,
          totalReceived: totalPaid,
          currentDebt: effectiveDebt,
          payingNow: shouldSelect ? effectiveDebt : '',
          isSelected: shouldSelect,
          discount: found.discount,
          customDiscountFee: found.customDiscountFee,
          discountDuration: found.discountDuration,
          absenceNote: getReceiptAbsenceInfo(
            found,
            gid,
            { ...group, type: targetType, isVip: isVipGroup },
            data.pricingTiers,
            calcStudentFinancesPure
          )?.note
        });
      }
    });

    setGroupItems(items);
  };

  // Switch active subject filter (or clear to show all subjects)
  const handleSwitchSubject = (newSubject: string) => {
    setActiveSubjectFilter(newSubject);
    const normTarget = normalizeSubjectName(newSubject);
    setGroupItems((prev) =>
      prev.map((item) => {
        const matches = !newSubject || normalizeSubjectName(item.subject) === normTarget;
        const shouldSelect = Boolean(matches && (item.currentDebt > 0 || item.isNewEnrollment));
        return {
          ...item,
          isSelected: shouldSelect,
          payingNow: shouldSelect ? (item.currentDebt > 0 ? item.currentDebt : '') : ''
        };
      })
    );
  };

  // Choose payment mode: Option 1 (Full accumulated debt) vs Option 2 (Manual selection)
  const handleChooseMode = (mode: 'full' | 'manual') => {
    setPaymentMode(mode);
    const normTarget = normalizeSubjectName(activeSubjectFilter);
    if (mode === 'full') {
      setGroupItems((prev) =>
        prev.map((item) => {
          const matches = !activeSubjectFilter || normalizeSubjectName(item.subject) === normTarget;
          const shouldSelect = Boolean(matches && (item.currentDebt > 0 || item.isNewEnrollment));
          return {
            ...item,
            isSelected: shouldSelect,
            payingNow: shouldSelect ? (item.currentDebt > 0 ? item.currentDebt : '') : ''
          };
        })
      );
    }
  };

  // Hardware scanner auto-select
  useEffect(() => {
    if (!isOpen || selectedStudent) return;
    const cleanQ = normalizeScannedBarcode(searchQuery).trim();
    if (cleanQ.length >= 8) {
      const exactBarcodeMatch = allUniqueStudents.find(
        (s) => s.barcode && s.barcode.toUpperCase() === cleanQ.toUpperCase()
      );
      if (exactBarcodeMatch) {
        handleSelectStudent(exactBarcodeMatch);
      }
    }
  }, [searchQuery, isOpen, selectedStudent, allUniqueStudents]);

  // Focus search input on open
  useEffect(() => {
    if (isOpen) {
      const filterToSet = initialSubjectFilter || '';
      setActiveSubjectFilter(filterToSet);
      setPaymentMode('full');

      if (initialStudent) {
        handleSelectStudent(
          {
            name: initialStudent.name,
            barcode: initialStudent.barcode || '',
            phone: initialStudent.phone || ''
          },
          filterToSet
        );
      } else {
        setTimeout(() => searchInputRef.current?.focus(), 100);
      }
    } else {
      setSelectedStudent(null);
      setGroupItems([]);
      setShowPaidGroups(false);
      setSearchQuery('');
      setSuccessMsg('');
      setActiveSubjectFilter('');
      setPaymentMode('full');
    }
  }, [isOpen, initialStudent, initialSubjectFilter]);

  // Toggle group selection
  const handleToggleGroup = (groupId: string) => {
    setGroupItems((prev) =>
      prev.map((item) => {
        if (item.groupId !== groupId) return item;
        const nextSelected = !item.isSelected;
        return {
          ...item,
          isSelected: nextSelected,
          payingNow: nextSelected ? (item.currentDebt > 0 ? item.currentDebt : '') : ''
        };
      })
    );
  };

  // Update payment amount for a group
  const handlePaymentChange = (groupId: string, val: string) => {
    setGroupItems((prev) =>
      prev.map((item) => {
        if (item.groupId !== groupId) return item;
        const num = Number(val) || 0;
        return {
          ...item,
          payingNow: val,
          isSelected: num > 0 || item.isSelected
        };
      })
    );
  };

  // Quick fill buttons
  const handleQuickFill = (groupId: string, amount: number) => {
    setGroupItems((prev) =>
      prev.map((item) => {
        if (item.groupId !== groupId) return item;
        return {
          ...item,
          payingNow: amount,
          isSelected: amount > 0
        };
      })
    );
  };

  // Add additional group not yet enrolled
  const handleAddAdditionalGroup = () => {
    if (!additionalGroupId) return;
    const groupMeta = data.groups.find((g) => g.id === additionalGroupId);
    const groupSheet = data.groupData[additionalGroupId];
    if (!groupMeta && !groupSheet) return;

    if (groupItems.some((i) => i.groupId === additionalGroupId)) {
      alert('هذا الفوج مضاف بالفعل في القائمة أدناه');
      setAdditionalGroupId('');
      return;
    }

    const isVip =
      isVipGroupId(additionalGroupId) ||
      additionalGroupId.toUpperCase().includes('VIP') ||
      Boolean(groupSheet?.isVip) ||
      Boolean(groupMeta?.isVip) ||
      Boolean(groupSheet?.type?.includes('10000')) ||
      Boolean(groupMeta?.type?.includes('10000'));

    const targetType = groupSheet?.type || groupMeta?.type || (isVip ? '4-10000' : '4-2500');
    const tier = data.pricingTiers?.find((t) => t.id === targetType);

    let fee = 2500;
    if (typeof groupSheet?.studentFee === 'number' && groupSheet.studentFee > 0) {
      fee = groupSheet.studentFee;
    } else if (typeof groupMeta?.studentFee === 'number' && groupMeta.studentFee > 0) {
      fee = groupMeta.studentFee;
    } else if (tier && typeof tier.price === 'number' && tier.price > 0) {
      fee = tier.price;
    } else if (isVip) {
      fee = 10000;
    } else {
      fee = 2500;
    }

    const newItem: EnrolledGroupItem = {
      groupId: additionalGroupId,
      subject: groupSheet?.subject || groupMeta?.subject || '',
      teacherName: groupSheet?.teacherName || groupMeta?.teacherName || '',
      isVip,
      day1: groupSheet?.day1 || groupMeta?.day1,
      time1: groupSheet?.time1 || groupMeta?.time1,
      totalFee: fee,
      totalReceived: 0,
      currentDebt: fee,
      payingNow: fee,
      isSelected: true,
      isNewEnrollment: true
    };

    setGroupItems((prev) => [...prev, newItem]);
    setAdditionalGroupId('');
  };

  // Available groups for addition
  const availableGroupsToAdd = data.groups.filter(
    (g) => !groupItems.some((item) => item.groupId === g.id)
  );

  // Summary calculations
  const isFilteringSubject = Boolean(activeSubjectFilter && activeSubjectFilter.trim());
  const activeNormSubj = normalizeSubjectName(activeSubjectFilter);

  // Scoped group items based on subject filter
  const scopedGroupItems = useMemo(() => {
    if (!isFilteringSubject) return groupItems;
    return groupItems.filter((item) => normalizeSubjectName(item.subject) === activeNormSubj);
  }, [groupItems, isFilteringSubject, activeNormSubj]);

  // Unique subjects enrolled with group count and debt
  const enrolledSubjects = useMemo(() => {
    const map = new Map<string, { subject: string; count: number; debt: number }>();
    groupItems.forEach((item) => {
      const s = item.subject || 'بدون مادة';
      const norm = normalizeSubjectName(s);
      const existing = map.get(norm);
      const debt = item.currentDebt > 0 ? item.currentDebt : 0;
      if (existing) {
        existing.count += 1;
        existing.debt += debt;
      } else {
        map.set(norm, { subject: s, count: 1, debt });
      }
    });
    return Array.from(map.values());
  }, [groupItems]);

  const allSubjectsTotalDebt = useMemo(() => {
    return groupItems.reduce((sum, item) => sum + (item.currentDebt > 0 ? item.currentDebt : 0), 0);
  }, [groupItems]);

  const accumulatedDebtForScope = useMemo(() => {
    return scopedGroupItems.reduce((sum, item) => sum + (item.currentDebt > 0 ? item.currentDebt : 0), 0);
  }, [scopedGroupItems]);

  // IMPORTANT: keep this early return AFTER every hook call (Rules of Hooks).
  if (!isOpen) return null;

  const unpaidCount = scopedGroupItems.filter((i) => i.currentDebt > 0 || i.isNewEnrollment).length;
  const paidCount = scopedGroupItems.filter((i) => i.currentDebt <= 0 && !i.isNewEnrollment).length;
  const displayedGroups = scopedGroupItems.filter((i) => {
    if (showPaidGroups) return true;
    return i.currentDebt > 0 || i.isNewEnrollment;
  });

  const selectedItems = groupItems.filter((i) => i.isSelected);
  const payingItems = groupItems.filter((i) => i.isSelected && Number(i.payingNow) > 0);
  const totalPaidNow = payingItems.reduce((sum, i) => sum + (Number(i.payingNow) || 0), 0);
  const totalPreviouslyPaid = selectedItems.reduce((sum, i) => sum + (i.totalReceived || 0), 0);
  const totalFees = selectedItems.reduce((sum, i) => sum + i.totalFee, 0);
  const totalRemainingDebt = selectedItems.reduce((sum, i) => {
    const pay = Number(i.payingNow) || 0;
    return sum + Math.max(0, i.currentDebt - pay);
  }, 0);

  // Save payments & print combined receipt
  const handleSaveAndPrint = (shouldPrint: boolean) => {
    if (!selectedStudent) {
      alert('يرجى اختيار تلميذ أولاً');
      return;
    }

    if (payingItems.length === 0) {
      alert('يرجى تحديد فوج واحد على الأقل وإدخال مبلغ التسديد');
      return;
    }

    setIsSaving(true);

    try {
      const paymentsToApply = payingItems.map((item) => ({
        groupId: item.groupId,
        paymentAmount: Number(item.payingNow) || 0
      }));

      const results = recordMultiGroupPayment(
        {
          name: selectedStudent.name,
          barcode: selectedStudent.barcode,
          phone: selectedStudent.phone
        },
        paymentsToApply
      );

      playSuccessChime();

      if (onPaymentSuccess && selectedStudent) {
        onPaymentSuccess(
          selectedStudent.name,
          payingItems.map((item) => item.groupId)
        );
      }

      if (shouldPrint) {
        // Also include any selected items that had 0 payingNow (already paid) in the receipt
        const nonPayingSelected = selectedItems
          .filter((i) => !(Number(i.payingNow) > 0))
          .map((item) => ({
            groupId: item.groupId,
            rowId: 0,
            fee: item.totalFee,
            paidNow: 0,
            totalReceived: item.totalReceived,
            debt: item.currentDebt
          }));

        // Build receipt HTML before closing so React unmounts the modal cleanly BEFORE print dialog opens
        const combinedResults = [...results, ...nonPayingSelected];
        const receiptPayload = buildCombinedReceiptDocument(combinedResults);
        markReceiptsPrinted(
          combinedResults
            .filter((r) => r.paidNow > 0 || r.totalReceived > 0)
            .map((r) => ({
              groupId: r.groupId,
              rowId: r.rowId > 0 ? r.rowId : undefined,
              studentName: selectedStudent.name,
              barcode: selectedStudent.barcode,
              paidAmount: r.totalReceived
            })),
          true
        );
        setIsSaving(false);
        onClose();
        if (receiptPayload) {
          requestAnimationFrame(() => {
            setTimeout(() => {
              printHtmlSafely(receiptPayload.html, receiptPayload.title);
            }, 40);
          });
        }
      } else {
        // Saved without printing -> mark paid enrollments as Not Printed so they appear under Not Printed
        markReceiptsPrinted(
          results
            .filter((r) => r.paidNow > 0)
            .map((r) => ({
              groupId: r.groupId,
              rowId: r.rowId > 0 ? r.rowId : undefined,
              studentName: selectedStudent.name,
              barcode: selectedStudent.barcode
            })),
          false
        );
        setIsSaving(false);
        onClose();
      }
    } catch (err) {
      console.error('Error recording multi-group payment:', err);
      setIsSaving(false);
    }
  };

  // Print Combined Unified Receipt Only (Without recording any payment)
  const handlePrintOnly = () => {
    if (!selectedStudent) {
      alert('يرجى اختيار تلميذ أولاً');
      return;
    }

    if (selectedItems.length === 0) {
      alert('يرجى تحديد فوج واحد على الأقل لطباعة الوصل');
      return;
    }

    const receiptRecords = selectedItems.map((item) => ({
      groupId: item.groupId,
      rowId: 0,
      fee: item.totalFee,
      paidNow: Number(item.payingNow) || 0,
      totalReceived: item.totalReceived,
      debt: Math.max(0, item.currentDebt - (Number(item.payingNow) || 0))
    }));

    const receiptPayload = buildCombinedReceiptDocument(receiptRecords);
    if (receiptPayload) {
      printHtmlSafely(receiptPayload.html, receiptPayload.title);
      markReceiptsPrinted(
        receiptRecords
          .filter((r) => r.paidNow > 0 || r.totalReceived > 0)
          .map((r) => ({
            groupId: r.groupId,
            studentName: selectedStudent.name,
            barcode: selectedStudent.barcode,
            paidAmount: r.totalReceived
          })),
        true
      );
    }
  };

  // Build Combined Unified Receipt HTML & trigger local auto-save
  const buildCombinedReceiptDocument = (
    results: { groupId: string; rowId: number; fee: number; paidNow: number; totalReceived: number; debt: number; sessionIndex?: number }[]
  ): { html: string; title: string } | null => {
    if (!selectedStudent) return null;

    const studentId = selectedStudent.barcode;
    const printDocTitle =
      sanitizePrintTitle(`${selectedStudent.name} - ${studentId || 'وصل تسديد'}`) ||
      `وصل تسديد متعدد - ${selectedStudent.name}`;

    const printDate = new Date().toLocaleDateString('ar-DZ');
    const printTime = new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' });
    const receiptNo = `PAY-${Date.now().toString().slice(-6)}`;

    const recordsToPrint = (receiptScope === 'paid_only'
      ? results.filter((r) => r.paidNow > 0 || r.totalReceived > 0)
      : [...results]);

    // Absence notes: sessions the student did not attend are not charged -> say so on the receipt.
    const findStudentInGroup = (gid: string, rowId?: number) => {
      const gSheet = data.groupData[gid];
      return gSheet?.students?.find(
        (s) =>
          !isSummaryRow(s, gid) &&
          ((rowId && rowId > 0 && s.rowId === rowId) ||
            (selectedStudent.barcode && s.barcode && s.barcode.toUpperCase() === selectedStudent.barcode.toUpperCase()) ||
            normalizeArabicName(s.name) === normalizeArabicName(selectedStudent.name))
      );
    };
    const absenceNoteFor = (gid: string, rowId?: number): string | undefined => {
      const gSheet = data.groupData[gid];
      if (!gSheet) return undefined;
      const meta = data.groups.find((g) => g.id === gid);
      const isVipGroup =
        isVipGroupId(gid) || Boolean(gSheet.isVip) || Boolean(meta?.isVip) || Boolean((gSheet.type || meta?.type || '').includes('10000'));
      const groupType = gSheet.type || meta?.type || (isVipGroup ? '4-10000' : '4-2500');
      const info = getReceiptAbsenceInfo(
        findStudentInGroup(gid, rowId),
        gid,
        { ...gSheet, type: groupType, isVip: isVipGroup },
        data.pricingTiers,
        calcStudentFinancesPure
      );
      return info?.note;
    };

    // Also list enrolled groups that were NOT charged because of absence (nothing to pay there),
    // so the receipt explicitly explains why their amount is missing from the total.
    const normActiveFilter = normalizeSubjectName(activeSubjectFilter);
    groupItems.forEach((item) => {
      if (recordsToPrint.some((r) => r.groupId === item.groupId)) return;
      if (activeSubjectFilter && normalizeSubjectName(item.subject) !== normActiveFilter) return;
      if (!item.isSelected && item.currentDebt > 0) return; // deliberately left out by the operator
      if (!absenceNoteFor(item.groupId)) return;
      recordsToPrint.push({
        groupId: item.groupId,
        rowId: 0,
        fee: item.totalFee,
        paidNow: 0,
        totalReceived: item.totalReceived,
        debt: item.currentDebt
      });
    });

    const absenceNotes = recordsToPrint
      .map((r) => absenceNoteFor(r.groupId, r.rowId))
      .filter((n): n is string => Boolean(n));

    const grandTotalPaidNow = recordsToPrint.reduce((s, r) => s + r.paidNow, 0);
    const grandTotalReceived = recordsToPrint.reduce((s, r) => s + (r.paidNow > 0 ? r.paidNow : r.totalReceived), 0);
    const grandTotalDebt = recordsToPrint.reduce((s, r) => s + r.debt, 0);

    if (receiptFormat === 'thermal') {
      // Standard Reference 80mm Thermal Receipt (one crisp, bold reference receipt per group)
      const folderDate = new Date().toISOString().slice(0, 10);
      const thermalReceipts: ThermalReceiptData[] = recordsToPrint.map((rec) => {
        const g = data.groups.find((grp) => grp.id === rec.groupId);
        const gSheet = data.groupData[rec.groupId];
        const matchedStu = gSheet?.students?.find(
          (s) =>
            (rec.rowId > 0 && s.rowId === rec.rowId) ||
            (selectedStudent.barcode && s.barcode && s.barcode.toUpperCase() === selectedStudent.barcode.toUpperCase()) ||
            normalizeArabicName(s.name) === normalizeArabicName(selectedStudent.name)
        );
        const resolvedRowId = rec.rowId > 0 ? rec.rowId : matchedStu?.rowId || 1;
        const groupReceiptNo = `${rec.groupId}-${resolvedRowId.toString().padStart(3, '0')}`;
        const sIdx =
          typeof rec.sessionIndex === 'number'
            ? rec.sessionIndex
            : resolvePaymentSessionIndex(gSheet, matchedStu, new Date());
        const sTotal = gSheet?.sessionDates?.length || gSheet?.sessionCount || 4;
        const sDate = gSheet?.sessionDates?.[sIdx] ? formatToYYYYMMDD(gSheet.sessionDates[sIdx]) : '';
        const effectiveTotalPaid = rec.rowId > 0 ? rec.totalReceived : rec.totalReceived + rec.paidNow;

        return {
          receiptNo: groupReceiptNo,
          centerName: data.centerName || 'مؤسسة دعم',
          cycle: data.cycle || '',
          academicYear: data.academicYear || '',
          date: printDate,
          time: printTime,
          studentName: selectedStudent.name,
          studentPhone: selectedStudent.phone || matchedStu?.phone,
          groupId: rec.groupId,
          subject: g?.subject || gSheet?.subject || '',
          teacherName: g?.teacherName || gSheet?.teacherName || '',
          amount: rec.paidNow > 0 ? rec.paidNow : effectiveTotalPaid,
          totalFee: rec.fee,
          totalPaid: effectiveTotalPaid,
          balance: -Math.max(0, rec.debt),
          sessionNumber: sIdx + 1,
          totalSessions: sTotal,
          sessionDate: sDate || undefined,
          absenceNote: absenceNoteFor(rec.groupId, rec.rowId)
        };
      });

      if (thermalReceipts.length === 0) return null;

      // Auto-save individual reference receipt PDFs (on local desktop host only)
      if (thermalReceipts.length === 1) {
        const single = thermalReceipts[0];
        const singleHtml = buildThermalReceiptDocumentHtml(single, printDocTitle);
        saveReceiptPdfToServer({
          html: singleHtml,
          filename: `وصل_${selectedStudent.name}_${single.groupId}_${single.receiptNo}`,
          folderDate
        });
        return { html: singleHtml, title: printDocTitle };
      }

      saveReceiptPdfToServer({
        html: buildCombinedThermalDocumentHtml(thermalReceipts, printDocTitle),
        filename: `وصل_موحد_${selectedStudent.name}_${receiptNo}`,
        folderDate
      });

      // ONE combined receipt listing all selected groups together (single print job)
      const thermalDocHtml = buildCombinedThermalDocumentHtml(thermalReceipts, printDocTitle);
      return { html: thermalDocHtml, title: printDocTitle };
    } else {
      // Standard A4 Combined Receipt
      const a4DocHtml = `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
          <head>
            <meta charset="utf-8" />
            <title>${printDocTitle}</title>
            <style>
              /* Bold fonts for clear printing */ body, body * { font-weight: 700 !important; }
              body { font-family: 'Cairo', sans-serif; padding: 30px; text-align: right; color: #111; }
              .header { text-align: center; border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 20px; }
              table { width: 100%; border-collapse: collapse; margin: 20px 0; }
              th, td { border: 1px solid #ddd; padding: 10px; text-align: right; }
              th { background: #f0f9ff; font-weight: bold; }
              .totals-box { border: 2px solid #0284c7; padding: 14px; border-radius: 8px; margin-top: 20px; background: #f0f9ff; }
              .flex-row { display: flex; justify-content: space-between; align-items: center; margin: 6px 0; font-size: 15px; }
              .total-paid { font-size: 20px; font-weight: 900; color: #0284c7; }
              .footer { margin-top: 30px; text-align: center; font-size: 12px; color: #666; border-top: 1px dashed #ccc; padding-top: 10px; }
            </style>
          </head>
          <body>
            <div class="header">
              <img src="${RECEIPT_LOGO_SRC}" alt="شعار المؤسسة" style="height: 50px; max-width: 220px; object-fit: contain; margin: 0 auto 8px; display: block;" />
              <h2 style="margin: 0; color: #0284c7;">${data.centerName}</h2>
              <p style="margin: 4px 0 0; color: #555;">${data.cycle} | ${data.academicYear}</p>
            </div>

            <div style="display: flex; justify-content: space-between; margin-bottom: 14px;">
              <div>
                <p><strong>التلميذ:</strong> ${selectedStudent.name}</p>
                <p><strong>الهاتف:</strong> ${selectedStudent.phone || 'غير مسجل'}</p>
                <p><strong>رقم الباركود:</strong> ${selectedStudent.barcode || 'غير مسجل'}</p>
              </div>
              <div style="text-align: left;">
                <p><strong>رقم الوصل:</strong> #${receiptNo}</p>
                <p><strong>التاريخ:</strong> ${printDate}</p>
                <p><strong>الوقت:</strong> ${printTime}</p>
              </div>
            </div>

            <table>
              <thead>
                <tr>
                  <th>الفوج</th>
                  <th>المادة</th>
                  <th>الأستاذ</th>
                  <th>الحصة</th>
                  <th>المبلغ المستحق</th>
                  <th>${grandTotalPaidNow > 0 ? 'المسدد الآن' : 'المبلغ المسدد'}</th>
                  <th>الوضعية</th>
                </tr>
              </thead>
              <tbody>
                ${recordsToPrint
          .map((rec) => {
            const g = data.groups.find((grp) => grp.id === rec.groupId);
            const gSheet = data.groupData[rec.groupId];
            const matchedStu = gSheet?.students?.find(
              (s) =>
                (rec.rowId > 0 && s.rowId === rec.rowId) ||
                (selectedStudent.barcode && s.barcode && s.barcode.toUpperCase() === selectedStudent.barcode.toUpperCase()) ||
                normalizeArabicName(s.name) === normalizeArabicName(selectedStudent.name)
            );
            const sIdx =
              typeof rec.sessionIndex === 'number'
                ? rec.sessionIndex
                : resolvePaymentSessionIndex(gSheet, matchedStu, new Date());
            const sTotal = gSheet?.sessionDates?.length || gSheet?.sessionCount || 4;
            const sDate = gSheet?.sessionDates?.[sIdx] ? formatToYYYYMMDD(gSheet.sessionDates[sIdx]) : '';
            const amountDisplay = rec.paidNow > 0 ? rec.paidNow : rec.totalReceived;
            const rowAbsenceNote = absenceNoteFor(rec.groupId, rec.rowId);
            return `
                    <tr>
                      <td style="font-weight: 800; text-align: center;">${rec.groupId}</td>
                      <td style="font-weight: 800;">${g?.subject || ''}</td>
                      <td style="font-weight: 800;">${g?.teacherName || ''}</td>
                      <td style="text-align: center; font-weight: 800; color: #000;">الحصة ${sIdx + 1} من ${sTotal}${sDate ? `<br/><small style="color:#111; font-weight:700;">(${sDate})</small>` : ''}</td>
                      <td style="text-align: center;">${rec.fee.toLocaleString()} دج</td>
                      <td style="text-align: center; font-weight: 800; color: #0284c7;">${amountDisplay.toLocaleString()} دج</td>
                      <td style="text-align: center; font-weight: 900; color: ${rec.debt > 0 ? '#b91c1c' : rowAbsenceNote && rec.fee <= 0 ? '#92400e' : '#15803d'};">
                        ${rec.debt > 0 ? `متبقي دين: ${rec.debt.toLocaleString()} دج` : rowAbsenceNote && rec.fee <= 0 ? 'غير محتسب (غياب)' : 'مسدد بالكامل ✓'}
                      </td>
                    </tr>
                    ${rowAbsenceNote ? `<tr><td colspan="7" style="background: #fffbeb; color: #92400e; font-size: 13px;">⚠ ${rowAbsenceNote}</td></tr>` : ''}
                  `;
          })
          .join('')}
              </tbody>
            </table>

            <div class="totals-box">
              <div class="flex-row">
                <span>${grandTotalPaidNow > 0 ? 'المبلغ الإجمالي المسدد الآن:' : 'إجمالي المبالغ المسددة:'}</span>
                <span class="total-paid">${(grandTotalPaidNow > 0 ? grandTotalPaidNow : grandTotalReceived).toLocaleString()} دج</span>
              </div>
              <div class="flex-row" style="color: ${grandTotalDebt > 0 ? '#b91c1c' : '#15803d'}; font-weight: bold;">
                <span>إجمالي الديون المتبقية:</span>
                <span>${grandTotalDebt > 0 ? `${grandTotalDebt.toLocaleString()} دج` : 'مسدد بالكامل ✓'}</span>
              </div>
            </div>
            ${absenceNotes.length > 0 ? `
            <div style="margin-top: 14px; border: 1px dashed #b45309; background: #fffbeb; border-radius: 8px; padding: 10px 14px; color: #78350f;">
              <div style="font-weight: 900; margin-bottom: 4px;">ملاحظات الغياب (مبالغ غير محتسبة):</div>
              ${absenceNotes.map((n) => `<div>• ${n}</div>`).join('')}
            </div>` : ''}

            <div class="footer">
              <p>شكراً لثقتكم بمؤسستنا - نتمنى لتلميذنا دوام التفوق والنجاح</p>
            </div>
          </body>
        </html>
      `;

      // Auto-save A4 Combined Receipt PDF (on local desktop host only)
      saveReceiptPdfToServer({
        html: a4DocHtml,
        filename: `وصل_A4_موحد_${selectedStudent.name}_${receiptNo}`,
        folderDate: new Date().toISOString().slice(0, 10),
      });

      return { html: a4DocHtml, title: printDocTitle };
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 140,
        padding: '16px 12px',
        overflowY: 'auto'
      }}
      onClick={onClose}
    >
      <div
        className="m3-card"
        style={{
          width: '100%',
          maxWidth: '740px',
          maxHeight: 'min(92vh, 860px)',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'var(--md-sys-color-surface)',
          borderRadius: 'var(--md-shape-lg)',
          overflow: 'hidden',
          boxShadow: 'var(--md-elevation-5)',
          animation: 'fadeIn 0.2s ease-out',
          margin: 'auto',
          minHeight: 0
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header (Compact) */}
        <div
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: '#f0f9ff',
            flexShrink: 0
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '8px',
                backgroundColor: '#0284c7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
                flexShrink: 0
              }}
            >
              <CreditCard size={16} />
            </div>
            <div>
              <h2 style={{ fontSize: '0.98rem', fontWeight: 900, color: '#0369a1', margin: 0 }}>
                {isFilteringSubject
                  ? `تسديد مستحقات مادة (${activeSubjectFilter})`
                  : 'تسديد شامل لجميع المواد (All Subjects)'}
              </h2>
              <p style={{ fontSize: '0.72rem', color: '#0284c7', margin: '1px 0 0' }}>
                {isFilteringSubject
                  ? `سداد الديون المتراكمة لمادة ${activeSubjectFilter} أو التبديل للسداد الشامل لجميع المواد`
                  : 'تسديد مالي لتلميذ عبر جميع المواد والأفواج معاً واستخراج وصل موحد شامل'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="m3-btn-icon"
            style={{ color: 'var(--md-sys-color-on-surface-variant)', width: '28px', height: '28px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            title="إغلاق"
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '8px 14px', overflowY: 'auto', flex: '1 1 auto', minHeight: 0, overscrollBehavior: 'contain' }}>
          {successMsg && (
            <div
              style={{
                padding: '6px 12px',
                backgroundColor: '#dcfce7',
                border: '1px solid #86efac',
                borderRadius: 'var(--md-shape-md)',
                color: '#15803d',
                fontWeight: 700,
                fontSize: '0.8rem',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                marginBottom: '8px'
              }}
            >
              <CheckCircle2 size={16} />
              <span>{successMsg}</span>
            </div>
          )}

          {/* STEP 1: Search & Select Student */}
          {!selectedStudent ? (
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--md-sys-color-on-surface)', marginBottom: '6px' }}>
                الخطوة 1: ابحث عن التلميذ بالاسم أو امسح الباركود
              </div>

              <div style={{ position: 'relative', marginBottom: '10px' }}>
                <Search
                  size={16}
                  style={{
                    position: 'absolute',
                    right: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--md-sys-color-primary)',
                    pointerEvents: 'none'
                  }}
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onFocus={(e) => e.target.select()}
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                  onChange={(e) => {
                    const cleanVal = normalizeScannedBarcode(e.target.value);
                    setSearchQuery(cleanVal);
                    if (/^(?:STU[-_]?\d+|(?:BAC|BACV|SEC|SECV|BEM|BEMV)[-_]?\d+[-_]?\d*)$/i.test(cleanVal)) {
                      setTimeout(() => {
                        searchInputRef.current?.select();
                      }, 50);
                    }
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text');
                    const cleanVal = normalizeScannedBarcode(pasted);
                    if (cleanVal !== pasted) {
                      e.preventDefault();
                      setSearchQuery(cleanVal);
                      setTimeout(() => {
                        searchInputRef.current?.select();
                      }, 50);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      (e.target as HTMLInputElement).select();
                    }
                  }}
                  placeholder="اكتب اسم التلميذ، أو مرر بطاقة الباركود بالقارئ، أو اكتب الهاتف..."
                  className="m3-input"
                  style={{
                    width: '100%',
                    paddingRight: '36px',
                    paddingLeft: searchQuery ? '32px' : '12px',
                    fontSize: '0.86rem',
                    fontWeight: 700,
                    height: '32px',
                    borderColor: 'var(--md-sys-color-primary)',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
                    direction: /^[a-zA-Z0-9\-_]/.test(searchQuery) ? 'ltr' : 'rtl',
                    textAlign: /^[a-zA-Z0-9\-_]/.test(searchQuery) ? 'left' : 'right'
                  }}
                  autoFocus
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    style={{
                      position: 'absolute',
                      left: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--md-sys-color-on-surface-variant)',
                      borderRadius: '50%'
                    }}
                    title="مسح البحث"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Search Results Dropdown / List */}
              {searchResults.length > 0 ? (
                <div
                  style={{
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    borderRadius: 'var(--md-shape-md)',
                    overflow: 'hidden',
                    backgroundColor: '#fff',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.06)'
                  }}
                >
                  <div style={{ padding: '6px 12px', backgroundColor: '#f8fafc', fontSize: '0.74rem', fontWeight: 700, color: '#64748b' }}>
                    نتائج البحث ({searchResults.length}): اضغط على التلميذ لاختياره
                  </div>
                  {searchResults.map((stu) => (
                    <div
                      key={stu.name}
                      onClick={() => handleSelectStudent(stu)}
                      style={{
                        padding: '8px 12px',
                        borderBottom: '1px solid #f1f5f9',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        cursor: 'pointer',
                        transition: 'background-color 0.15s'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f0f9ff')}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                    >
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.88rem', color: '#0f172a' }}>
                          {stu.name}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '1px' }}>
                          {stu.phone ? `الهاتف: ${stu.phone} • ` : ''}
                          الأفواج: {stu.groupCount} فوج
                        </div>
                      </div>

                      <div style={{ textAlign: 'left' }}>
                        {stu.totalDebt > 0 ? (
                          <span style={{ color: '#b91c1c', fontWeight: 800, fontSize: '0.8rem' }}>
                            الدين: {stu.totalDebt.toLocaleString()} دج
                          </span>
                        ) : (
                          <span style={{ color: '#15803d', fontWeight: 700, fontSize: '0.74rem' }}>
                            مسدد بالكامل ✓
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ padding: '20px', textAlign: 'center', color: '#94a3b8', border: '1.5px dashed #cbd5e1', borderRadius: '10px' }}>
                  <Scan size={28} color="#94a3b8" style={{ margin: '0 auto 6px' }} />
                  <p style={{ fontWeight: 700, fontSize: '0.85rem' }}>
                    وجّه قارئ الباركود نحو بطاقة التلميذ، أو ابحث بالاسم لاختيار التلميذ
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div>
              {/* Selected Student Card (Compact) */}
              <div
                style={{
                  backgroundColor: '#f0f9ff',
                  border: '1.5px solid #bae6fd',
                  borderRadius: 'var(--md-shape-md)',
                  padding: '6px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <UserCheck size={16} color="#0284c7" />
                    <span style={{ fontSize: '0.98rem', fontWeight: 900, color: '#0369a1' }}>
                      {selectedStudent.name}
                    </span>
                    {selectedStudent.barcode && (
                      <span
                        style={{
                          backgroundColor: '#0284c7',
                          color: '#fff',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          fontSize: '0.72rem',
                          fontFamily: 'monospace',
                          fontWeight: 700
                        }}
                      >
                        {selectedStudent.barcode}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#0284c7', marginTop: '1px' }}>
                    {selectedStudent.phone ? `الهاتف: ${selectedStudent.phone} • ` : ''}
                    الأفواج المسجل بها: {groupItems.filter((i) => !i.isNewEnrollment).length} فوج
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedStudent(null);
                    setGroupItems([]);
                    setTimeout(() => searchInputRef.current?.focus(), 100);
                  }}
                  className="m3-btn m3-btn-outlined"
                  style={{ fontSize: '0.74rem', padding: '2px 8px', height: '24px', borderColor: '#0284c7', color: '#0369a1', fontWeight: 700 }}
                >
                  تغيير التلميذ
                </button>
              </div>

              {/* TWO DISTINCT OPTIONS PROMPT */}
              <div style={{ marginBottom: '10px' }}>
                <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                  طريقة التسديد المطلوبة:
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  {/* Option 1: Pay entire accumulated balance in full */}
                  <button
                    type="button"
                    onClick={() => handleChooseMode('full')}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: `2px solid ${paymentMode === 'full' ? '#15803d' : '#e2e8f0'}`,
                      backgroundColor: paymentMode === 'full' ? '#f0fdf4' : '#ffffff',
                      cursor: 'pointer',
                      textAlign: 'right',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                      boxShadow: paymentMode === 'full' ? '0 2px 6px rgba(21, 128, 61, 0.15)' : 'none',
                      transition: 'all 0.15s'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.84rem', color: paymentMode === 'full' ? '#15803d' : '#1e293b' }}>
                        ✓ الخيار 1: سداد كامل المبلغ المتراكم
                      </span>
                      {paymentMode === 'full' && <CheckCircle2 size={16} color="#15803d" />}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                      سداد كامل الرصيد المتراكم ({accumulatedDebtForScope.toLocaleString()} دج) دفعة واحدة
                    </div>
                  </button>

                  {/* Option 2: Manually select specific groups */}
                  <button
                    type="button"
                    onClick={() => handleChooseMode('manual')}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: `2px solid ${paymentMode === 'manual' ? '#0284c7' : '#e2e8f0'}`,
                      backgroundColor: paymentMode === 'manual' ? '#f0f9ff' : '#ffffff',
                      cursor: 'pointer',
                      textAlign: 'right',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                      boxShadow: paymentMode === 'manual' ? '0 2px 6px rgba(2, 132, 199, 0.15)' : 'none',
                      transition: 'all 0.15s'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.84rem', color: paymentMode === 'manual' ? '#0284c7' : '#1e293b' }}>
                        ✎ الخيار 2: تحديد أفواج معينة للدفع يدوياً
                      </span>
                      {paymentMode === 'manual' && <CheckCircle2 size={16} color="#0284c7" />}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                      تحديد أفواج معينة للدفع وتعديل المبالغ يدوياً لكل فوج
                    </div>
                  </button>
                </div>
              </div>

              {/* Subject Scope Pills (Only this subject vs All subjects) */}
              {(enrolledSubjects.length > 1 || isFilteringSubject) && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569' }}>عرض المواد:</span>
                  <button
                    type="button"
                    onClick={() => handleSwitchSubject('')}
                    style={{
                      padding: '3px 10px',
                      borderRadius: '20px',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      border: !isFilteringSubject ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                      backgroundColor: !isFilteringSubject ? '#e0f2fe' : '#ffffff',
                      color: !isFilteringSubject ? '#0369a1' : '#64748b'
                    }}
                  >
                    🌐 جميع المواد (All Subjects) • {allSubjectsTotalDebt.toLocaleString()} دج
                  </button>
                  {enrolledSubjects.map((s) => {
                    const isCurrent = isFilteringSubject && normalizeSubjectName(s.subject) === activeNormSubj;
                    return (
                      <button
                        key={s.subject}
                        type="button"
                        onClick={() => handleSwitchSubject(s.subject)}
                        style={{
                          padding: '3px 10px',
                          borderRadius: '20px',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                          border: isCurrent ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                          backgroundColor: isCurrent ? '#e0f2fe' : '#ffffff',
                          color: isCurrent ? '#0369a1' : '#64748b'
                        }}
                      >
                        {s.subject} • {s.debt.toLocaleString()} دج ({s.count} أفواج)
                      </button>
                    );
                  })}
                </div>
              )}

              {/* STEP 2: Enrolled Groups & Payment Selection */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <div style={{ fontWeight: 800, fontSize: '0.8rem', color: 'var(--md-sys-color-on-surface)' }}>
                  الأفواج غير المسددة ({unpaidCount}):
                </div>
                {paidCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowPaidGroups(!showPaidGroups)}
                    className="m3-btn-text"
                    style={{ fontSize: '0.72rem', color: '#0284c7', padding: '1px 6px', fontWeight: 700 }}
                  >
                    {showPaidGroups ? 'إخفاء الأفواج المسددة' : `عرض الأفواج المسددة (${paidCount})`}
                  </button>
                )}
              </div>

              {displayedGroups.length === 0 ? (
                <div style={{ padding: '14px', textAlign: 'center', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', color: '#166534', marginBottom: '8px' }}>
                  <CheckCircle2 size={22} color="#166534" style={{ margin: '0 auto 4px' }} />
                  <div style={{ fontWeight: 800, fontSize: '0.84rem' }}>
                    جميع أفواج التلميذ الحالية مسددة بالكامل ✓
                  </div>
                  <div style={{ fontSize: '0.72rem', marginTop: '2px', color: '#15803d' }}>
                    لا توجد أي ديون مستحقة على التلميذ. يمكنك إضافة فوج جديد للتسديد أدناه إذا لزم الأمر.
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '8px' }}>
                  {displayedGroups.map((item) => {
                    const payNum = Number(item.payingNow) || 0;

                    return (
                      <div
                        key={item.groupId}
                        style={{
                          border: `1.5px solid ${item.isSelected ? '#0284c7' : '#e2e8f0'}`,
                          backgroundColor: item.isSelected ? '#f8fafc' : '#ffffff',
                          borderRadius: 'var(--md-shape-md)',
                          padding: '6px 10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          flexWrap: 'wrap',
                          transition: 'border-color 0.15s, background-color 0.15s'
                        }}
                      >
                        {/* Checkbox & Group details */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '220px' }}>
                          <input
                            type="checkbox"
                            checked={item.isSelected}
                            onChange={() => handleToggleGroup(item.groupId)}
                            style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#0284c7' }}
                          />
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                              <span
                                style={{
                                  backgroundColor: item.isVip ? '#7e22ce' : '#00639b',
                                  color: '#fff',
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  fontWeight: 800,
                                  fontSize: '0.72rem'
                                }}
                              >
                                {item.groupId} {item.isVip ? '★' : ''}
                              </span>
                              <span style={{ fontWeight: 800, fontSize: '0.84rem', color: '#1e293b' }}>
                                {item.subject}
                              </span>
                              {item.isNewEnrollment && (
                                <span style={{ backgroundColor: '#dbeafe', color: '#1d4ed8', fontSize: '0.66rem', padding: '1px 5px', borderRadius: '4px', fontWeight: 700 }}>
                                  فوج جديد
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '1px' }}>
                              الأستاذ: {item.teacherName}
                              {item.day1 ? ` • ${item.day1} ${formatTiming(item.time1)}` : ''}
                            </div>
                          </div>
                        </div>

                        {/* Current Status info */}
                        <div style={{ fontSize: '0.74rem', color: '#475569', minWidth: '130px' }}>
                          <div>الرسوم: <strong>{item.totalFee.toLocaleString()} دج</strong></div>
                          <div>
                            الدين الحالي:{' '}
                            <strong style={{ color: item.currentDebt > 0 ? '#b91c1c' : '#15803d' }}>
                              {item.currentDebt > 0 ? `${item.currentDebt.toLocaleString()} دج` : 'مسدد بالكامل ✓'}
                            </strong>
                          </div>
                          {item.absenceNote && (
                            <div
                              title={item.absenceNote}
                              style={{
                                marginTop: '3px',
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                color: '#92400e',
                                backgroundColor: '#fffbeb',
                                border: '1px solid #fde68a',
                                borderRadius: '4px',
                                padding: '1px 5px'
                              }}
                            >
                              ⚠ {item.absenceNote.replace(`${item.groupId} — `, '')}
                            </div>
                          )}
                        </div>

                        {/* Payment Input & Quick buttons */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <div style={{ position: 'relative' }}>
                            <input
                              type="number"
                              value={item.payingNow}
                              onChange={(e) => handlePaymentChange(item.groupId, e.target.value)}
                              disabled={!item.isSelected}
                              placeholder="0"
                              className="m3-input"
                              style={{
                                width: '95px',
                                height: '28px',
                                fontWeight: 900,
                                fontSize: '0.88rem',
                                padding: '2px 6px',
                                textAlign: 'center',
                                color: item.isSelected && payNum > 0 ? '#15803d' : '#64748b',
                                borderColor: item.isSelected && payNum > 0 ? '#15803d' : undefined,
                                opacity: item.isSelected ? 1 : 0.5
                              }}
                            />
                            <span style={{ position: 'absolute', left: '6px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.7rem', color: '#64748b', pointerEvents: 'none' }}>
                              دج
                            </span>
                          </div>

                          {/* Quick fill buttons */}
                          {item.isSelected && (
                            <div style={{ display: 'flex', gap: '3px' }}>
                              {item.currentDebt > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickFill(item.groupId, item.currentDebt)}
                                  className="m3-btn m3-btn-outlined"
                                  style={{ fontSize: '0.68rem', padding: '2px 5px', height: '24px', fontWeight: 700 }}
                                  title="تسديد كامل الدين المتبقي"
                                >
                                  كامل الدين
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const sCount = data.groupData[item.groupId]?.sessionDates?.length || data.groupData[item.groupId]?.sessionCount || 4;
                                  handleQuickFill(item.groupId, Math.round(item.totalFee / sCount));
                                }}
                                className="m3-btn m3-btn-outlined"
                                style={{ fontSize: '0.68rem', padding: '2px 5px', height: '24px', fontWeight: 700 }}
                                title="تسديد حصة واحدة"
                              >
                                حصة
                              </button>
                              <button
                                type="button"
                                onClick={() => handleQuickFill(item.groupId, 0)}
                                className="m3-btn m3-btn-text"
                                style={{ fontSize: '0.68rem', padding: '2px 5px', height: '24px', color: '#64748b' }}
                                title="تفريغ المبلغ"
                              >
                                تفريغ
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (editingDiscountGroupId === item.groupId) {
                                setEditingDiscountGroupId(null);
                              } else {
                                setEditingDiscountGroupId(item.groupId);
                                setDraftDiscount({
                                  discount: item.discount || '1',
                                  customDiscountFee: item.customDiscountFee,
                                  discountDuration: item.discountDuration || 'only_this_id'
                                });
                              }
                            }}
                            className="m3-btn m3-btn-outlined"
                            style={{
                              fontSize: '0.68rem',
                              padding: '2px 6px',
                              height: '24px',
                              fontWeight: 800,
                              borderColor: item.discount && item.discount !== '1' ? '#7c3aed' : '#cbd5e1',
                              color: item.discount && item.discount !== '1' ? '#7c3aed' : '#475569',
                              backgroundColor: item.discount && item.discount !== '1' ? '#f5f3ff' : 'transparent'
                            }}
                            title={
                              item.discount && item.discount !== '1'
                                ? formatDiscountLabel(item.discount, item.customDiscountFee, item.discountDuration)
                                : 'إضافة أو تعديل تخفيض التلميذ'
                            }
                          >
                            {item.discount && item.discount !== '1' ? 'تعديل التخفيض ★' : 'تخفيض'}
                          </button>
                        </div>

                        {editingDiscountGroupId === item.groupId && selectedStudent && (
                          <div
                            style={{
                              width: '100%',
                              marginTop: '6px',
                              padding: '8px 10px',
                              backgroundColor: '#f5f3ff',
                              border: '1px solid #ddd6fe',
                              borderRadius: '8px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '8px'
                            }}
                          >
                            <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#5b21b6' }}>
                              تحديد التخفيض ومدة الصلاحية ({item.groupId} - {item.subject}):
                            </div>
                            <DiscountEditorControl
                              compact
                              discount={draftDiscount.discount}
                              customDiscountFee={draftDiscount.customDiscountFee}
                              discountDuration={draftDiscount.discountDuration}
                              baseGroupPrice={
                                data.groupData[item.groupId]?.studentFee || (item.isVip ? 10000 : 2500)
                              }
                              onChange={setDraftDiscount}
                            />
                            <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                onClick={() => setEditingDiscountGroupId(null)}
                                className="m3-btn m3-btn-text"
                                style={{ fontSize: '0.72rem', padding: '3px 8px', height: '26px' }}
                              >
                                إلغاء
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const targetIds = displayedGroups.filter((g) => g.isSelected).map((g) => g.groupId);
                                  const ids = targetIds.length > 0 ? targetIds : [item.groupId];
                                  applyStudentDiscount(
                                    { name: selectedStudent.name, barcode: selectedStudent.barcode },
                                    ids,
                                    draftDiscount.discount,
                                    draftDiscount.customDiscountFee,
                                    draftDiscount.discountDuration
                                  );
                                  setEditingDiscountGroupId(null);
                                  setTimeout(() => handleSelectStudent(selectedStudent), 30);
                                }}
                                className="m3-btn m3-btn-tonal"
                                style={{ fontSize: '0.72rem', padding: '3px 10px', height: '26px', fontWeight: 800 }}
                              >
                                تطبيق على كل الأفواج المحددة
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  applyStudentDiscount(
                                    { name: selectedStudent.name, barcode: selectedStudent.barcode },
                                    [item.groupId],
                                    draftDiscount.discount,
                                    draftDiscount.customDiscountFee,
                                    draftDiscount.discountDuration
                                  );
                                  setEditingDiscountGroupId(null);
                                  setTimeout(() => handleSelectStudent(selectedStudent), 30);
                                }}
                                className="m3-btn m3-btn-primary"
                                style={{ fontSize: '0.72rem', padding: '3px 10px', height: '26px', fontWeight: 800 }}
                              >
                                حفظ لهذا الفوج
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Add Additional Group Section */}
              {availableGroupsToAdd.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '5px 10px',
                    backgroundColor: '#f8fafc',
                    borderRadius: 'var(--md-shape-md)',
                    border: '1px dashed #cbd5e1',
                    marginBottom: '8px'
                  }}
                >
                  <Plus size={15} color="#0284c7" />
                  <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569' }}>
                    تسديد فوج إضافي:
                  </span>
                  <select
                    value={additionalGroupId}
                    onChange={(e) => setAdditionalGroupId(e.target.value)}
                    className="m3-input"
                    style={{ maxWidth: '240px', fontSize: '0.74rem', fontWeight: 700, height: '26px', padding: '1px 6px' }}
                  >
                    <option value="">اختر فوجاً إضافياً للتسديد...</option>
                    {availableGroupsToAdd.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.id} - {g.subject} ({g.teacherName})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddAdditionalGroup}
                    disabled={!additionalGroupId}
                    className="m3-btn m3-btn-tonal"
                    style={{ fontSize: '0.72rem', padding: '2px 8px', height: '26px', fontWeight: 700 }}
                  >
                    إضافة للقائمة
                  </button>
                </div>
              )}

              {/* Totals Summary Banner */}
              <div
                style={{
                  backgroundColor: totalPaidNow > 0 ? '#f0fdf4' : '#f0f9ff',
                  border: `1.5px solid ${totalPaidNow > 0 ? '#86efac' : '#bae6fd'}`,
                  borderRadius: 'var(--md-shape-md)',
                  padding: '6px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                  marginBottom: '8px'
                }}
              >
                <div>
                  <span style={{ fontSize: '0.76rem', color: totalPaidNow > 0 ? '#166534' : '#0369a1', fontWeight: 700 }}>
                    {totalPaidNow > 0 ? (
                      <>الأفواج المحددة للدفع: <strong>{payingItems.length} فوج</strong></>
                    ) : (
                      <>الأفواج المحددة للوصل: <strong>{selectedItems.length} فوج</strong> <span style={{ fontSize: '0.7rem', fontWeight: 500 }}>(طباعة وصل فقط)</span></>
                    )}
                  </span>
                  <div style={{ fontSize: '0.72rem', color: totalPaidNow > 0 ? '#15803d' : '#0284c7', marginTop: '1px' }}>
                    المتبقي كدين بعد هذا التسديد: <strong>{totalRemainingDebt.toLocaleString()} دج</strong>
                  </div>
                </div>

                <div style={{ textAlign: 'left' }}>
                  <span style={{ fontSize: '0.74rem', color: totalPaidNow > 0 ? '#166534' : '#0369a1', fontWeight: 700, display: 'block' }}>
                    {totalPaidNow > 0 ? 'المبلغ الإجمالي المستلم الآن:' : 'المستحقات المسددة مسبقاً:'}
                  </span>
                  <span style={{ fontSize: '1.25rem', fontWeight: 900, color: totalPaidNow > 0 ? '#15803d' : '#0284c7' }}>
                    {(totalPaidNow > 0 ? totalPaidNow : totalPreviouslyPaid).toLocaleString()}{' '}
                    <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>دج</span>
                  </span>
                </div>
              </div>

              {/* Receipt Options */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '5px 10px',
                  backgroundColor: '#f8fafc',
                  borderRadius: 'var(--md-shape-md)',
                  marginBottom: '8px',
                  flexWrap: 'wrap',
                  gap: '8px',
                  fontSize: '0.72rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontWeight: 700, color: '#475569' }}>نوع الوصل:</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '3px', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="format"
                      checked={receiptFormat === 'thermal'}
                      onChange={() => setReceiptFormat('thermal')}
                      style={{ accentColor: '#0284c7' }}
                    />
                    <span>🖨️ حراري 80mm</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '3px', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="format"
                      checked={receiptFormat === 'a4'}
                      onChange={() => setReceiptFormat('a4')}
                      style={{ accentColor: '#0284c7' }}
                    />
                    <span>📄 ورقي A4</span>
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontWeight: 700, color: '#475569' }}>نطاق الوصل:</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '3px', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="scope"
                      checked={receiptScope === 'paid_only'}
                      onChange={() => setReceiptScope('paid_only')}
                      style={{ accentColor: '#0284c7' }}
                    />
                    <span>الأفواج المسددة الآن فقط</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '3px', cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name="scope"
                      checked={receiptScope === 'all'}
                      onChange={() => setReceiptScope('all')}
                      style={{ accentColor: '#0284c7' }}
                    />
                    <span>جميع أفواج التلميذ</span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '8px 14px',
            borderTop: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: '#fafafa',
            flexShrink: 0,
            gap: '8px',
            flexWrap: 'wrap'
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="m3-btn m3-btn-outlined"
            style={{ fontWeight: 700, height: '32px', fontSize: '0.78rem', padding: '3px 14px', flexShrink: 0 }}
          >
            إلغاء
          </button>

          {selectedStudent && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', flex: '1 1 auto' }}>
              <button
                type="button"
                onClick={handlePrintOnly}
                disabled={selectedItems.length === 0}
                className="m3-btn m3-btn-outlined"
                style={{
                  borderColor: '#0284c7',
                  color: '#0284c7',
                  fontWeight: 800,
                  height: '32px',
                  fontSize: '0.78rem',
                  padding: '3px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  whiteSpace: 'nowrap'
                }}
                title="طباعة أو إعادة استخراج الوصل الموحد للأفواج المحددة دون تسجيل أي دفع جديد"
              >
                <Printer size={15} />
                <span>طباعة الوصل فقط 🖨️</span>
              </button>

              <button
                type="button"
                onClick={() => handleSaveAndPrint(false)}
                disabled={isSaving || payingItems.length === 0}
                className="m3-btn m3-btn-tonal"
                style={{ fontWeight: 800, height: '32px', fontSize: '0.78rem', padding: '3px 12px', whiteSpace: 'nowrap' }}
                title="حفظ المبالغ المدخلة كدفعات جديدة دون طباعة"
              >
                <Check size={15} />
                <span>حفظ دفع بدون طباعة</span>
              </button>

              <button
                type="button"
                onClick={() => handleSaveAndPrint(true)}
                disabled={isSaving || payingItems.length === 0}
                className="m3-btn m3-btn-primary"
                style={{
                  backgroundColor: paymentMode === 'full' ? '#15803d' : '#0284c7',
                  borderColor: paymentMode === 'full' ? '#15803d' : '#0284c7',
                  fontWeight: 900,
                  fontSize: '0.78rem',
                  height: '32px',
                  padding: '3px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: paymentMode === 'full' ? '0 2px 6px rgba(21, 128, 61, 0.25)' : '0 2px 6px rgba(2, 132, 199, 0.25)',
                  whiteSpace: 'nowrap'
                }}
                title={
                  paymentMode === 'full'
                    ? `سداد كامل المبلغ المتراكم (${totalPaidNow.toLocaleString()} دج) وطباعة الوصل`
                    : `تسديد الأفواج المحددة (${totalPaidNow.toLocaleString()} دج) وطباعة الوصل`
                }
              >
                <Printer size={15} />
                <span>
                  {paymentMode === 'full'
                    ? `سداد كامل المبلغ المتراكم (${totalPaidNow.toLocaleString()} دج) وطباعة الوصل 🖨️`
                    : `تسديد الأفواج المحددة (${totalPaidNow.toLocaleString()} دج) وطباعة الوصل 🖨️`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

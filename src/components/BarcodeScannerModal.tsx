'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, calcStudentFinancesPure } from '../context/AppContext';
import { StudentRecord, GroupSheet, QueuedReceipt, DiscountType, AttendanceStatus, CoveringMatchResult } from '../types';
import {
  Scan,
  X,
  CheckCircle2,
  AlertTriangle,
  Volume2,
  Printer,
  Clock,
  ArrowRight,
  UserCheck,
  UserX,
  CreditCard,
  FileText,
  ListOrdered,
  HelpCircle,
  Sparkles,
  Layers,
  ChevronDown,
  FolderPlus,
  FolderOpen,
  Plus,
  Trash2,
  UserPlus,
  Search,
  ArrowLeftRight,
  CalendarCheck,
  CalendarPlus,
  RefreshCw,
  Phone,
  Tag,
  DollarSign,
  Check,
  RotateCcw,
  CheckCircle,
  Bell,
  CheckCheck
} from 'lucide-react';
import { playSuccessChime, playWarningAlert } from '../utils/soundUtils';
import { printSingleThermalReceipt, printBatchThermalReceipts, ThermalReceiptData } from '../utils/printUtils';
import { openReceiptsFolder } from '../utils/receiptSaveUtils';
import {
  isSummaryRow,
  formatToYYYYMMDD,
  isSessionDateToday,
  isGroupToday,
  detectCurrentActiveGroupAndSession,
  ActiveGroupDetectionResult,
  formatGroupTime,
  getTodayArabicDayName,
  getDefaultSessionIndex,
  resolvePaymentSessionIndex,
  getLastSessionWithAttendance,
  findCoveringMatch,
  normalizeSubjectName,
  isVipGroupId
} from '../utils/sessionUtils';
import Link from 'next/link';
import { getBarcodeCandidates, normalizeArabicName, normalizeScannedBarcode } from '../utils/barcodeUtils';
import { recordScanToLog, getScanLog } from '../utils/scanLogger';
import AddGroupModal from './AddGroupModal';
import AddStudentModal from './AddStudentModal';
import CompactGroupSearchSelect from './CompactGroupSearchSelect';
import MultiGroupPaymentModal from './MultiGroupPaymentModal';

export interface PendingCoverRequest {
  id: string;
  student: StudentRecord;
  homeGroupId: string;
  studentEnrolledGroups: string[];
  targetActiveGroupId: string;
  sessionIdx: number;
  time: string;
  coveringMatch?: CoveringMatchResult;
  addedAt?: number;
}

interface Props {
  initialGroupId?: string;
  onClose?: () => void;
  isScreen?: boolean;
}

const getDismissedStorageKey = () => {
  return `da3m_scanner_dismissed_${formatToYYYYMMDD(new Date())}`;
};

const loadDismissedGroupIds = (): string[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getDismissedStorageKey());
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const saveDismissedGroupIds = (ids: string[]) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getDismissedStorageKey(), JSON.stringify(ids));
  } catch (err) {
    console.error('Failed to save dismissed group ids', err);
  }
};

// =========================================================================
// COVERING (SUBSTITUTE) GROUPS STORAGE — persists for the current day so a group added via
// "إضافة فوج تعويض لهذا اليوم" survives navigating to other pages and coming back.
// Keyed by date, so yesterday's coverings never leak into today.
// =========================================================================
type StoredCoveringGroup = { groupId: string; sessionIndex: number };

const getCoveringStorageKey = () => `da3m_scanner_covering_${formatToYYYYMMDD(new Date())}`;

const loadCoveringGroups = (): StoredCoveringGroup[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getCoveringStorageKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((g: any) => g && typeof g.groupId === 'string' && typeof g.sessionIndex === 'number')
      : [];
  } catch {
    return [];
  }
};

const saveCoveringGroups = (groups: StoredCoveringGroup[]) => {
  if (typeof window === 'undefined') return;
  try {
    if (groups.length === 0) localStorage.removeItem(getCoveringStorageKey());
    else localStorage.setItem(getCoveringStorageKey(), JSON.stringify(groups));
  } catch (err) {
    console.error('Failed to save covering groups', err);
  }
};

// =========================================================================
// WAITING QUEUE STORAGE ENGINE (PERSISTS ACROSS REFRESH, EXPIRES AFTER 120 MIN)
// =========================================================================
const WAITING_QUEUE_STORAGE_KEY = 'da3m_scanner_waiting_queue_v2';
const WAITING_LIST_TTL_MS = 120 * 60 * 1000; // 120 minutes (2 hours)

const loadWaitingQueueFromStorage = () => {
  if (typeof window === 'undefined') {
    return { debtors: [], coverRequests: [], customAmounts: {}, recentScans: [] };
  }
  try {
    const raw = localStorage.getItem(WAITING_QUEUE_STORAGE_KEY);
    if (!raw) return { debtors: [], coverRequests: [], customAmounts: {}, recentScans: [] };
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const fallbackTime = parsed.savedAt || now;

    // Filter out items older than 120 minutes (7200 seconds)
    const debtors = (parsed.pendingDebtors || []).filter((d: any) => {
      const itemTime = d.addedAt || fallbackTime;
      return now - itemTime < WAITING_LIST_TTL_MS;
    });

    const coverRequests = (parsed.pendingCoverRequests || []).filter((c: any) => {
      const itemTime = c.addedAt || fallbackTime;
      return now - itemTime < WAITING_LIST_TTL_MS;
    });

    const recentScans = (parsed.recentScans || []).filter((s: any) => {
      const itemTime = s.addedAt || fallbackTime;
      return now - itemTime < WAITING_LIST_TTL_MS;
    });

    const validDebtorIds = new Set(debtors.map((d: any) => d.id));
    const customAmounts: Record<string, string> = {};
    if (parsed.debtorCustomAmounts) {
      Object.entries(parsed.debtorCustomAmounts).forEach(([k, v]) => {
        if (validDebtorIds.has(k) && typeof v === 'string') {
          customAmounts[k] = v;
        }
      });
    }

    return { debtors, coverRequests, customAmounts, recentScans };
  } catch (err) {
    console.error('Failed to load waiting queue from storage', err);
    return { debtors: [], coverRequests: [], customAmounts: {}, recentScans: [] };
  }
};

const saveWaitingQueueToStorage = (
  debtors: any[],
  coverRequests: any[],
  customAmounts: Record<string, string>,
  scans: any[]
) => {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const validDebtors = debtors.filter((d) => !d.addedAt || now - d.addedAt < WAITING_LIST_TTL_MS);
    const validCoverReqs = coverRequests.filter((c) => !c.addedAt || now - c.addedAt < WAITING_LIST_TTL_MS);
    const validScans = scans.filter((s) => !s.addedAt || now - s.addedAt < WAITING_LIST_TTL_MS);

    localStorage.setItem(
      WAITING_QUEUE_STORAGE_KEY,
      JSON.stringify({
        savedAt: now,
        pendingDebtors: validDebtors,
        pendingCoverRequests: validCoverReqs,
        debtorCustomAmounts: customAmounts,
        recentScans: validScans
      })
    );
  } catch (err) {
    console.error('Failed to save waiting queue to storage', err);
  }
};

export default function BarcodeScannerModal({ initialGroupId, onClose, isScreen = false }: Props) {
  const {
    data,
    updateAttendance,
    updatePayment,
    recordAttendanceAndPayment,
    recordCoverAttendance,
    endSessionAndMarkAbsent,
    printQueue,
    addToPrintQueue,
    removeFromPrintQueue,
    clearPrintQueue,
    markReceiptsPrinted,
    addStudent,
    transferStudent,
    updateStudentFullFinances,
    updateSessionDates,
    cloudSyncStatus,
    lastSyncedAt,
    syncNow,
    setSelectedGroup
  } = useApp();
  const router = useRouter();

  // Open the attendance sheet of a station group
  const openGroupAttendance = (gid: string) => {
    if (!gid) return;
    setSelectedGroup(gid);
    router.push(`/attendance?group=${encodeURIComponent(gid)}`);
  };

  // Smart Session Auto-Detection Engine (Active by default)
  const [autoDetectSchedule, setAutoDetectSchedule] = useState<boolean>(true);
  const [currentDetection, setCurrentDetection] = useState<ActiveGroupDetectionResult>(() =>
    detectCurrentActiveGroupAndSession(data.groupData, data.groups, new Date())
  );

  // Groups dismissed for today to avoid re-appearing on schedule auto-detect
  const [dismissedGroupIds, setDismissedGroupIds] = useState<string[]>([]);
  const [isMounted, setIsMounted] = useState<boolean>(false);

  useEffect(() => {
    setIsMounted(true);
    const initialDismissed = loadDismissedGroupIds();
    if (initialDismissed.length > 0) {
      setDismissedGroupIds(initialDismissed);
      setActiveGroups((prev) => prev.filter((g) => !initialDismissed.includes(g.groupId)));
    }
  }, []);

  // Group pending removal confirmation
  const [groupToRemove, setGroupToRemove] = useState<{
    index: number;
    groupId: string;
    subject?: string;
    teacherName?: string;
    sessionIndex: number;
  } | null>(null);

  // Fast continuous scan mode
  const [fastScanMode, setFastScanMode] = useState<boolean>(false);

  // Active Groups configuration
  const [activeGroups, setActiveGroups] = useState<{ groupId: string; sessionIndex: number }[]>(() => {
    if (initialGroupId && data.groupData[initialGroupId]) {
      const gSheet = data.groupData[initialGroupId];
      return [{ groupId: initialGroupId, sessionIndex: getDefaultSessionIndex(gSheet, new Date()) }];
    }
    const initialDetect = detectCurrentActiveGroupAndSession(data.groupData, data.groups, new Date());
    if (initialDetect.matchingGroups.length > 0) {
      return initialDetect.matchingGroups.map((m) => ({
        groupId: m.group.groupId,
        sessionIndex: m.sessionIndex
      }));
    }
    if (initialDetect.activeGroup) {
      return [{ groupId: initialDetect.activeGroup.groupId, sessionIndex: initialDetect.activeSessionIndex }];
    }
    if (initialDetect.allTodayGroups && initialDetect.allTodayGroups.length > 0) {
      return initialDetect.allTodayGroups.slice(0, 2).map((m) => ({
        groupId: m.group.groupId,
        sessionIndex: m.sessionIndex
      }));
    }
    return [];
  });

  // Covering groups added specifically for today
  const getTodayInputDate = () => formatToYYYYMMDD(new Date()).replace(/\//g, '-');
  const [coveringGroupIds, setCoveringGroupIds] = useState<string[]>([]);
  const [coveringHydrated, setCoveringHydrated] = useState(false);

  // Stored covering groups whose group data is not loaded yet (e.g. right after a hard refresh,
  // before the cloud data arrives). They are restored as soon as the group shows up.
  const pendingCoveringRef = useRef<StoredCoveringGroup[]>([]);

  const restoreCoveringGroups = (entries: StoredCoveringGroup[]) => {
    if (entries.length === 0) return;
    setCoveringGroupIds((prev) => Array.from(new Set([...prev, ...entries.map((g) => g.groupId)])));
    setActiveGroups((prev) => {
      const next = [...prev];
      entries.forEach((cg) => {
        const idx = next.findIndex((g) => g.groupId === cg.groupId);
        if (idx === -1) next.push({ groupId: cg.groupId, sessionIndex: cg.sessionIndex });
        else next[idx] = { ...next[idx], sessionIndex: cg.sessionIndex };
      });
      return next;
    });
  };

  // Restore today's covering groups (and their session) when the scanner page mounts again
  useEffect(() => {
    const dismissed = loadDismissedGroupIds();
    const stored = loadCoveringGroups().filter((g) => !dismissed.includes(g.groupId));
    const ready = stored.filter((g) => Boolean(data.groupData[g.groupId]));
    pendingCoveringRef.current = stored.filter((g) => !data.groupData[g.groupId]);
    restoreCoveringGroups(ready);
    setCoveringHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Late restore: once pending covering groups appear in the loaded data, show them
  useEffect(() => {
    if (pendingCoveringRef.current.length === 0) return;
    const ready = pendingCoveringRef.current.filter((g) => Boolean(data.groupData[g.groupId]));
    if (ready.length === 0) return;
    pendingCoveringRef.current = pendingCoveringRef.current.filter((g) => !data.groupData[g.groupId]);
    restoreCoveringGroups(ready);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.groupData]);

  // Persist covering groups (with their selected session) whenever they change
  useEffect(() => {
    if (!coveringHydrated) return;
    const previous = loadCoveringGroups();
    const toSave: StoredCoveringGroup[] = coveringGroupIds.map((gid) => {
      const live = activeGroups.find((g) => g.groupId === gid);
      const prevStored = previous.find((g) => g.groupId === gid);
      return { groupId: gid, sessionIndex: live?.sessionIndex ?? prevStored?.sessionIndex ?? 0 };
    });
    // Keep not-yet-restored entries so they are not lost
    pendingCoveringRef.current.forEach((p) => {
      if (!toSave.some((g) => g.groupId === p.groupId)) toSave.push(p);
    });
    saveCoveringGroups(toSave);
  }, [coveringGroupIds, activeGroups, coveringHydrated]);
  const [showAddCoverGroupModal, setShowAddCoverGroupModal] = useState(false);
  const [newCoverGroupId, setNewCoverGroupId] = useState<string>('');
  const [newCoverGroupSessionIdx, setNewCoverGroupSessionIdx] = useState<number>(0);
  const [newCoverDate, setNewCoverDate] = useState<string>(() => formatToYYYYMMDD(new Date()).replace(/\//g, '-'));

  // Station Group Add Modal & Create New Group Modal
  const [showAddStationGroupModal, setShowAddStationGroupModal] = useState(false);
  const [stationSelectedGid, setStationSelectedGid] = useState<string>('');
  const [stationSelectedSessionIdx, setStationSelectedSessionIdx] = useState<number>(0);
  const [stationIsCovering, setStationIsCovering] = useState<boolean>(false);
  const [stationCoverDate, setStationCoverDate] = useState<string>(() => formatToYYYYMMDD(new Date()).replace(/\//g, '-'));
  const [isAddGroupModalOpen, setIsAddGroupModalOpen] = useState<boolean>(false);

  // Recent scans live history list (on the Right side)
  const [recentScans, setRecentScans] = useState<
    Array<{
      id: string;
      studentName: string;
      groupId: string;
      sessionIndex: number;
      status: 'P' | 'M' | 'C' | 'DEBT' | 'COVER_REQ';
      debt?: number;
      time: string;
      addedAt?: number;
    }>
  >([]);

  // =========================================================================
  // LIVE ACTION / NOTIFICATION QUEUE (ON THE LEFT SIDE)
  // All scanner notifications (covering requests, unpaid students) appear here!
  // PERSISTS ACROSS REFRESH, EXPIRES AUTOMATICALLY AFTER 120 MINUTES
  // =========================================================================
  const [pendingCoverRequests, setPendingCoverRequests] = useState<PendingCoverRequest[]>([]);
  const [confirmActionModal, setConfirmActionModal] = useState<{
    type: 'cover' | 'transfer';
    req: PendingCoverRequest;
    selectedTargetGroupId?: string;
    selectedSourceGroupId?: string;
  } | null>(null);

  const [pendingDebtors, setPendingDebtors] = useState<
    Array<{
      id: string;
      student: StudentRecord;
      groupId: string;
      sessionIdx: number;
      debt: number;
      time: string;
      addedAt?: number;
    }>
  >([]);
  const [debtorCustomAmounts, setDebtorCustomAmounts] = useState<Record<string, string>>({});
  const [multiPaymentModalConfig, setMultiPaymentModalConfig] = useState<{
    isOpen: boolean;
    student?: { name: string; barcode?: string; phone?: string };
    subjectFilter?: string;
  } | null>(null);

  const hasHydratedQueueRef = useRef(false);

  // Restore waiting queue from localStorage on mount (preserves data across page refresh for 120 min)
  useEffect(() => {
    const queue = loadWaitingQueueFromStorage();
    if (queue.debtors.length > 0) setPendingDebtors(queue.debtors);
    if (queue.coverRequests.length > 0) setPendingCoverRequests(queue.coverRequests);
    if (Object.keys(queue.customAmounts).length > 0) setDebtorCustomAmounts(queue.customAmounts);
    if (queue.recentScans.length > 0) setRecentScans(queue.recentScans);
    hasHydratedQueueRef.current = true;
  }, []);

  // Save waiting queue to localStorage on any state change
  useEffect(() => {
    if (!hasHydratedQueueRef.current) return;
    saveWaitingQueueToStorage(pendingDebtors, pendingCoverRequests, debtorCustomAmounts, recentScans);
  }, [pendingDebtors, pendingCoverRequests, debtorCustomAmounts, recentScans]);

  // Periodic expiration cleaner: automatically purges entries older than 120 minutes (2 hours)
  useEffect(() => {
    const cleanupInterval = setInterval(() => {
      const now = Date.now();
      setPendingDebtors((prev) => {
        const filtered = prev.filter((d) => !d.addedAt || now - d.addedAt < WAITING_LIST_TTL_MS);
        return filtered.length === prev.length ? prev : filtered;
      });
      setPendingCoverRequests((prev) => {
        const filtered = prev.filter((c) => !c.addedAt || now - c.addedAt < WAITING_LIST_TTL_MS);
        return filtered.length === prev.length ? prev : filtered;
      });
      setRecentScans((prev) => {
        const filtered = prev.filter((s) => !s.addedAt || now - s.addedAt < WAITING_LIST_TTL_MS);
        return filtered.length === prev.length ? prev : filtered;
      });
    }, 60000); // Check every minute
    return () => clearInterval(cleanupInterval);
  }, []);

  // Pre-indexed map of student debts across all groups: O(1) instant lookup!
  // Prevents UI freezes and keystroke drops when waiting list has 25+ students
  const studentDebtsIndex = useMemo(() => {
    const map = new Map<
      string,
      {
        subjects: Map<string, { subject: string; debt: number; groupIds: string[] }>;
        totalDebt: number;
      }
    >();

    const getOrCreate = (key: string) => {
      let entry = map.get(key);
      if (!entry) {
        entry = { subjects: new Map(), totalDebt: 0 };
        map.set(key, entry);
      }
      return entry;
    };

    Object.entries(data.groupData).forEach(([gid, group]) => {
      const groupMeta = data.groups.find((g) => g.id === gid);
      const isVipGroup =
        isVipGroupId(gid) ||
        gid.toUpperCase().includes('VIP') ||
        Boolean(group.isVip) ||
        Boolean(groupMeta?.isVip) ||
        Boolean(group.type?.includes('10000')) ||
        Boolean(groupMeta?.type?.includes('10000'));
      const targetType = group.type || groupMeta?.type || (isVipGroup ? '4-10000' : '4-2500');
      const grpSubj = (group.subject || groupMeta?.subject || '').trim();
      const grpNormSubj = normalizeSubjectName(grpSubj);

      (group.students || []).forEach((s) => {
        if (isSummaryRow(s, gid) || !s.name?.trim()) return;

        const normName = normalizeArabicName(s.name);
        const barcodeUpper = (s.barcode || '').trim().toUpperCase();

        const finances = calcStudentFinancesPure(
          s,
          targetType,
          data.pricingTiers,
          { ...group, groupId: gid, isVip: isVipGroup }
        );

        const debt = finances.debt > 0 ? finances.debt : 0;

        const keys: string[] = [];
        if (normName) keys.push(normName);
        if (barcodeUpper) keys.push(barcodeUpper);
        const serial = barcodeUpper.match(/(2[67]\d{6})/)?.[1];
        if (serial) keys.push(serial);

        keys.forEach((key) => {
          const entry = getOrCreate(key);
          let subjEntry = entry.subjects.get(grpNormSubj);
          if (!subjEntry) {
            subjEntry = { subject: grpSubj, debt: 0, groupIds: [] };
            entry.subjects.set(grpNormSubj, subjEntry);
          }
          if (!subjEntry.groupIds.includes(gid)) {
            subjEntry.groupIds.push(gid);
            subjEntry.debt += debt;
            entry.totalDebt += debt;
          }
        });
      });
    });

    return map;
  }, [data.groupData, data.groups, data.pricingTiers]);

  // Accurately tracks accumulated debts for a student using O(1) pre-computed index
  const getStudentAccumulatedDebtInfo = useCallback(
    (student: StudentRecord, currentGroupId: string) => {
      const studentNorm = normalizeArabicName(student.name);
      const studentBarcodeUpper = (student.barcode || '').trim().toUpperCase();
      const currentGroup = data.groupData[currentGroupId];
      const currentGroupMeta = data.groups.find((g) => g.id === currentGroupId);
      const currentSubj = (currentGroup?.subject || currentGroupMeta?.subject || '').trim();
      const currentNormSubj = normalizeSubjectName(currentSubj);

      const serial = studentBarcodeUpper.match(/(2[67]\d{6})/)?.[1];

      const entry =
        (studentBarcodeUpper ? studentDebtsIndex.get(studentBarcodeUpper) : null) ||
        (serial ? studentDebtsIndex.get(serial) : null) ||
        (studentNorm ? studentDebtsIndex.get(studentNorm) : null);

      if (!entry) {
        return {
          currentSubject: currentSubj,
          sameSubjectDebt: student.debt > 0 ? student.debt : 0,
          sameSubjectGroupsCount: 1,
          sameSubjectGroupIds: [currentGroupId],
          otherSubjectsDebt: 0,
          otherSubjectsCount: 0,
          otherSubjectsList: [],
          totalAllSubjectsDebt: student.debt > 0 ? student.debt : 0
        };
      }

      const sameSubjEntry = entry.subjects.get(currentNormSubj);
      const sameSubjectDebt = sameSubjEntry ? sameSubjEntry.debt : (student.debt > 0 ? student.debt : 0);
      const sameSubjectGroupsCount = sameSubjEntry ? sameSubjEntry.groupIds.length : 1;
      const sameSubjectGroupIds = sameSubjEntry ? sameSubjEntry.groupIds : [currentGroupId];

      let otherSubjectsDebt = 0;
      let otherSubjectsCount = 0;
      const otherSubjectsList: { subject: string; debt: number; groupId: string }[] = [];

      entry.subjects.forEach((subjData, normSubj) => {
        if (normSubj !== currentNormSubj && subjData.debt > 0) {
          otherSubjectsDebt += subjData.debt;
          otherSubjectsCount += 1;
          otherSubjectsList.push({
            subject: subjData.subject,
            debt: subjData.debt,
            groupId: subjData.groupIds[0] || ''
          });
        }
      });

      return {
        currentSubject: currentSubj,
        sameSubjectDebt,
        sameSubjectGroupsCount,
        sameSubjectGroupIds,
        otherSubjectsDebt,
        otherSubjectsCount,
        otherSubjectsList,
        totalAllSubjectsDebt: sameSubjectDebt + otherSubjectsDebt
      };
    },
    [data.groupData, data.groups, studentDebtsIndex]
  );

  const handleMultiPaymentSuccess = useCallback((studentName: string, settledGroupIds: string[]) => {
    const studentNorm = normalizeArabicName(studentName);

    // Remove settled debtor items from queue
    setPendingDebtors((prev) =>
      prev.filter((d) => {
        const dNorm = normalizeArabicName(d.student.name);
        if (dNorm === studentNorm && settledGroupIds.includes(d.groupId)) {
          return false;
        }
        return true;
      })
    );

    // Update recent scans
    setRecentScans((prev) =>
      prev.map((s) => {
        if (normalizeArabicName(s.studentName) === studentNorm && settledGroupIds.includes(s.groupId)) {
          return { ...s, status: 'P', debt: 0 };
        }
        return s;
      })
    );

    setFlashSuccess({
      name: studentName,
      statusText: 'تم تسجيل السداد المالي بنجاح ✓',
      details: `تمت تسوية ${settledGroupIds.length} فوج واستخراج الوصل الموحد`
    });
    setTimeout(() => setFlashSuccess(null), 2500);
  }, []);

  // Quick Action Modals from Active Group Cards (+ تلميذ, تحضير يدوي, تعويض)
  const [quickAddStudentGroupId, setQuickAddStudentGroupId] = useState<string | null>(null);
  const [quickManualAttendanceTarget, setQuickManualAttendanceTarget] = useState<{
    groupId: string;
    sessionIndex: number;
  } | null>(null);
  const [quickCoveringTarget, setQuickCoveringTarget] = useState<{
    groupId: string;
    sessionIndex: number;
  } | null>(null);

  // States for Quick Manual Attendance Modal
  const [manualAttendanceSearch, setManualAttendanceSearch] = useState('');
  const [manualAttendanceFilter, setManualAttendanceFilter] = useState<'all' | 'unmarked' | 'present' | 'debt'>('all');
  const [manualSearchCenterWide, setManualSearchCenterWide] = useState(false);
  const [manualAttendanceToast, setManualAttendanceToast] = useState<{ name: string; isDebt: boolean } | null>(null);

  // States for Quick Covering Modal
  const [quickCoveringSearchQuery, setQuickCoveringSearchQuery] = useState('');
  const [quickCoveringPayAmount, setQuickCoveringPayAmount] = useState('');
  const [quickCoveringToast, setQuickCoveringToast] = useState<string | null>(null);

  // Primary active group helper
  const primaryActive = activeGroups[0] || null;
  const activeGroupId = primaryActive?.groupId || '';
  const activeSessionIdx = primaryActive?.sessionIndex ?? 0;
  const activeGroup = activeGroupId ? (data.groupData[activeGroupId] as GroupSheet | undefined) : undefined;

  // Handlers to manage active groups
  const handleAddActiveGroup = (defaultGid?: string) => {
    const existingIds = new Set(activeGroups.map((g) => g.groupId));
    const candidateToday = data.groups.find(
      (g) => !existingIds.has(g.id) && !dismissedGroupIds.includes(g.id) && isGroupToday(g, data.groupData[g.id])
    );
    const candidate =
      candidateToday ||
      data.groups.find((g) => !existingIds.has(g.id) && !dismissedGroupIds.includes(g.id)) ||
      data.groups.find((g) => !existingIds.has(g.id)) ||
      data.groups[0];
    if (!candidate) return;

    const gid = defaultGid || candidate.id;
    if (dismissedGroupIds.includes(gid)) {
      const nextDismissed = dismissedGroupIds.filter((id) => id !== gid);
      setDismissedGroupIds(nextDismissed);
      saveDismissedGroupIds(nextDismissed);
    }

    const groupSheet = data.groupData[gid];
    const sIdx = groupSheet ? getDefaultSessionIndex(groupSheet, new Date()) : 0;
    setActiveGroups((prev) => [...prev, { groupId: gid, sessionIndex: sIdx }]);
  };

  const handleRequestRemoveActiveGroup = (index: number) => {
    const target = activeGroups[index];
    if (!target) return;
    const gSheet = data.groupData[target.groupId];
    setGroupToRemove({
      index,
      groupId: target.groupId,
      subject: gSheet?.subject || '',
      teacherName: gSheet?.teacherName || '',
      sessionIndex: target.sessionIndex
    });
  };

  const handleConfirmRemoveActiveGroup = () => {
    if (!groupToRemove) return;
    const { index, groupId } = groupToRemove;

    // 1. Add to dismissedGroupIds so it will NOT auto-appear again today
    const nextDismissed = Array.from(new Set([...dismissedGroupIds, groupId]));
    setDismissedGroupIds(nextDismissed);
    saveDismissedGroupIds(nextDismissed);

    // 2. Remove from covering groups if present
    if (coveringGroupIds.includes(groupId)) {
      setCoveringGroupIds((prev) => prev.filter((id) => id !== groupId));
    }

    // 3. Remove from active groups list
    setActiveGroups((prev) => prev.filter((_, i) => i !== index));

    // 4. Close confirmation popup
    setGroupToRemove(null);
  };

  const handleRestoreDismissedGroups = () => {
    setDismissedGroupIds([]);
    saveDismissedGroupIds([]);
    const res = detectCurrentActiveGroupAndSession(data.groupData, data.groups, new Date());
    if (res.matchingGroups.length > 0) {
      const detected = res.matchingGroups.map((m) => ({
        groupId: m.group.groupId,
        sessionIndex: m.sessionIndex
      }));
      setActiveGroups((prev) => {
        const coverings = prev.filter((g) => coveringGroupIds.includes(g.groupId));
        const combined = [...detected];
        coverings.forEach((cg) => {
          if (!combined.some((g) => g.groupId === cg.groupId)) {
            combined.push(cg);
          }
        });
        return combined;
      });
    }
  };

  const handleUpdateActiveGroup = (index: number, newGroupId: string) => {
    if (dismissedGroupIds.includes(newGroupId)) {
      const nextDismissed = dismissedGroupIds.filter((id) => id !== newGroupId);
      setDismissedGroupIds(nextDismissed);
      saveDismissedGroupIds(nextDismissed);
    }
    const groupSheet = data.groupData[newGroupId];
    const sIdx = groupSheet ? getDefaultSessionIndex(groupSheet, new Date()) : 0;
    setActiveGroups((prev) =>
      prev.map((item, i) => (i === index ? { groupId: newGroupId, sessionIndex: sIdx } : item))
    );
  };

  const handleUpdateActiveSession = (index: number, newSessionIdx: number) => {
    setActiveGroups((prev) =>
      prev.map((item, i) => (i === index ? { ...item, sessionIndex: newSessionIdx } : item))
    );
  };

  // Pick the default session index to cover: today's session if it matches, otherwise the next unstudied session
  const getCoveringDefaultSessionIndex = (gSheet?: GroupSheet): number => {
    if (!gSheet) return 0;
    const totalSessions = gSheet.sessionDates?.length || gSheet.sessionCount || 4;
    const todayIdx = (gSheet.sessionDates || []).findIndex((d) => isSessionDateToday(d));
    if (todayIdx !== -1) return todayIdx;
    const lastAtt = getLastSessionWithAttendance(gSheet.students || [], totalSessions);
    if (lastAtt === -1) return 0;
    if (lastAtt + 1 < totalSessions) return lastAtt + 1;
    return Math.max(0, Math.min(lastAtt, totalSessions - 1));
  };

  // Update the covered session's date to the covering date (keeping all other sessions' dates untouched)
  const applyCoveringSessionDate = (gid: string, sessionIdx: number, coverDateStr?: string) => {
    const gSheet = data.groupData[gid];
    if (!gSheet) return;
    const totalSessions = Math.max(gSheet.sessionDates?.length || gSheet.sessionCount || 4, sessionIdx + 1);
    const nextDates = Array.from({ length: totalSessions }).map(
      (_, i) => gSheet.sessionDates?.[i] || `حصة ${i + 1}`
    );
    const formattedCoverDate = formatToYYYYMMDD(coverDateStr || new Date());
    if (formattedCoverDate && nextDates[sessionIdx] !== formattedCoverDate) {
      nextDates[sessionIdx] = formattedCoverDate;
      updateSessionDates(gid, nextDates);
    }
  };

  // Add covering group for today handler
  const handleConfirmAddCoverGroup = () => {
    const gid = newCoverGroupId || data.groups[0]?.id;
    if (!gid) return;
    if (dismissedGroupIds.includes(gid)) {
      const nextDismissed = dismissedGroupIds.filter((id) => id !== gid);
      setDismissedGroupIds(nextDismissed);
      saveDismissedGroupIds(nextDismissed);
    }
    // Update the covered session's date to the covering date
    applyCoveringSessionDate(gid, newCoverGroupSessionIdx, newCoverDate);
    setCoveringGroupIds((prev) => Array.from(new Set([...prev, gid])));
    setActiveGroups((prev) => {
      if (prev.some((g) => g.groupId === gid)) {
        return prev.map((g) => (g.groupId === gid ? { ...g, sessionIndex: newCoverGroupSessionIdx } : g));
      }
      return [...prev, { groupId: gid, sessionIndex: newCoverGroupSessionIdx }];
    });
    setShowAddCoverGroupModal(false);
  };

  // Add or activate group in the scanner station handler
  const handleConfirmAddStationGroup = () => {
    const gid = stationSelectedGid || data.groups[0]?.id;
    if (!gid) return;
    if (dismissedGroupIds.includes(gid)) {
      const nextDismissed = dismissedGroupIds.filter((id) => id !== gid);
      setDismissedGroupIds(nextDismissed);
      saveDismissedGroupIds(nextDismissed);
    }
    if (stationIsCovering) {
      // Update the covered session's date to the covering date
      applyCoveringSessionDate(gid, stationSelectedSessionIdx, stationCoverDate);
      setCoveringGroupIds((prev) => Array.from(new Set([...prev, gid])));
    }
    setActiveGroups((prev) => {
      if (prev.some((g) => g.groupId === gid)) {
        return prev.map((g) => (g.groupId === gid ? { ...g, sessionIndex: stationSelectedSessionIdx } : g));
      }
      return [...prev, { groupId: gid, sessionIndex: stationSelectedSessionIdx }];
    });
    setShowAddStationGroupModal(false);
  };

  // Periodic re-check of active schedule every 20 seconds
  useEffect(() => {
    // Wait until today's covering groups are restored, otherwise the first auto-detect pass
    // would drop them from the screen before they are known as covering groups.
    if (!coveringHydrated) return;
    const checkSchedule = () => {
      const res = detectCurrentActiveGroupAndSession(data.groupData, data.groups, new Date());
      setCurrentDetection(res);
      if (autoDetectSchedule) {
        if (res.matchingGroups.length > 0) {
          const detected = res.matchingGroups
            .filter((m) => !dismissedGroupIds.includes(m.group.groupId))
            .map((m) => ({
              groupId: m.group.groupId,
              sessionIndex: m.sessionIndex
            }));
          setActiveGroups((prev) => {
            const currentCoverings = prev.filter(
              (g) => coveringGroupIds.includes(g.groupId) && !dismissedGroupIds.includes(g.groupId)
            );
            const combined = [...detected];
            currentCoverings.forEach((cg) => {
              if (!currentActiveGroupsHas(combined, cg.groupId)) {
                combined.push(cg);
              }
            });
            const prevKeys = prev.map((g) => `${g.groupId}-${g.sessionIndex}`).sort().join(',');
            const newKeys = combined.map((g) => `${g.groupId}-${g.sessionIndex}`).sort().join(',');
            return prevKeys !== newKeys ? combined : prev;
          });
        } else {
          setActiveGroups((prev) => {
            const currentCoverings = prev.filter(
              (g) => coveringGroupIds.includes(g.groupId) && !dismissedGroupIds.includes(g.groupId)
            );
            return currentCoverings.length > 0 ? currentCoverings : [];
          });
        }
      }
    };

    const currentActiveGroupsHas = (arr: { groupId: string }[], gid: string) => arr.some((g) => g.groupId === gid);

    checkSchedule();
    const timer = setInterval(checkSchedule, 20000);
    return () => clearInterval(timer);
  }, [data.groupData, data.groups, autoDetectSchedule, coveringGroupIds, dismissedGroupIds, coveringHydrated]);

  // Scanner Barcode Input State
  const [barcodeInput, setBarcodeInput] = useState('');
  const scannerInputRef = useRef<HTMLInputElement>(null);
  const scanTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Multi-Match Candidate state (when student enrolled in 2 concurrent active groups)
  const [multiActiveCandidate, setMultiActiveCandidate] = useState<{
    student: StudentRecord;
    matchingActiveGroups: { groupId: string; sessionIndex: number }[];
    result: {
      student: StudentRecord;
      homeGroupId: string;
      isInActiveGroup: boolean;
      studentEnrolledGroups: string[];
    };
  } | null>(null);

  // Flash Success / Warning Notification Banner (top of right scanner box)
  const [flashSuccess, setFlashSuccess] = useState<{
    name: string;
    statusText: string;
    details: string;
    isWarning?: boolean;
  } | null>(null);

  // End Session Confirmation Modal
  const [showEndSessionConfirm, setShowEndSessionConfirm] = useState(false);
  const [endSessionTarget, setEndSessionTarget] = useState<{ groupId: string; sessionIndex: number } | 'ALL' | null>(null);
  const [endSessionStats, setEndSessionStats] = useState<{
    presentCount: number;
    makeupCount: number;
    absentCount: number;
    groupLabel?: string;
  } | null>(null);

  // Print Queue Modal view
  const [showQueueModal, setShowQueueModal] = useState(false);

  // ==========================================
  // LEFT OPERATIONS PANEL STATE
  // Tabs: 'queue' (Live Queue) | 'add' (Add student) | 'pay' (Paid student) | 'change' (Change student) | 'cover' (Covering)
  // ==========================================
  const [leftTab, setLeftTab] = useState<'queue' | 'add' | 'pay' | 'change' | 'cover'>('queue');

  // Tab: Add Student State
  const [addGid, setAddGid] = useState<string>(() => activeGroupId || data.groups[0]?.id || '');
  const [addName, setAddName] = useState<string>('');
  const [addPhone, setAddPhone] = useState<string>('');
  const [addDiscount, setAddDiscount] = useState<DiscountType>('1');
  const [addInitialPay, setAddInitialPay] = useState<string>('');
  const [addSuccess, setAddSuccess] = useState<{ name: string; barcode: string; group: string; rowId: number } | null>(null);

  // Tab: Pay Student State
  const [paySearchQuery, setPaySearchQuery] = useState<string>('');
  const [paySelectedStudent, setPaySelectedStudent] = useState<{ student: StudentRecord; groupId: string } | null>(null);
  const [payCustomAmount, setPayCustomAmount] = useState<string>('');
  const [paySuccessMsg, setPaySuccessMsg] = useState<string | null>(null);

  // Tab: Change Student Group State
  const [changeSearchQuery, setChangeSearchQuery] = useState<string>('');
  const [changeSelectedStudent, setChangeSelectedStudent] = useState<{ student: StudentRecord; fromGroupId: string } | null>(null);
  const [changeTargetGroupId, setChangeTargetGroupId] = useState<string>('');
  const [changeTargetSessionIdx, setChangeTargetSessionIdx] = useState<number>(0);
  const [changeSuccessMsg, setChangeSuccessMsg] = useState<string | null>(null);

  // Tab: Covering Student Attendance State
  const [coverSearchQuery, setCoverSearchQuery] = useState<string>('');
  const [coverSelectedStudent, setCoverSelectedStudent] = useState<{ student: StudentRecord; originalGroupId: string } | null>(null);
  const [coverTargetGid, setCoverTargetGid] = useState<string>(() => activeGroupId || data.groups[0]?.id || '');
  const [coverSessionIdx, setCoverSessionIdx] = useState<number>(() => activeSessionIdx || 0);
  const [coverAmountInput, setCoverAmountInput] = useState<string>('');
  const [coverSuccessMsg, setCoverSuccessMsg] = useState<string | null>(null);

  // Sync addGid and coverTargetGid when activeGroupId changes
  useEffect(() => {
    if (activeGroupId) {
      if (!addGid) setAddGid(activeGroupId);
      if (!coverTargetGid) setCoverTargetGid(activeGroupId);
    }
  }, [activeGroupId]);

  // Keep scanner input focused ONLY when user is NOT typing in an operations form input!
  useEffect(() => {
    const timer = setInterval(() => {
      const activeEl = document.activeElement;
      const isUserTypingElsewhere =
        activeEl &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT') &&
        activeEl !== scannerInputRef.current;

      if (
        !isUserTypingElsewhere &&
        !showEndSessionConfirm &&
        !showQueueModal &&
        !showAddCoverGroupModal &&
        !groupToRemove &&
        !multiActiveCandidate &&
        document.activeElement !== scannerInputRef.current
      ) {
        scannerInputRef.current?.focus();
      }
    }, 500);
    return () => clearInterval(timer);
  }, [showEndSessionConfirm, showQueueModal, showAddCoverGroupModal, groupToRemove, multiActiveCandidate]);

  // Clean up scan timer on unmount
  useEffect(() => {
    return () => {
      if (scanTimeoutRef.current) {
        clearTimeout(scanTimeoutRef.current);
      }
    };
  }, []);

  // Find student across all groups by barcode, phone, ID or name
  const findStudentByCode = (code: string, targetGroupId: string = activeGroupId) => {
    if (!code) return null;
    const cleanRaw = code.trim();
    const candidates = getBarcodeCandidates(cleanRaw);
    if (candidates.length === 0) return null;

    const isBarcodeQuery =
      /^(?:STU|BAC|SEC|BEM|لاشؤ|لاضؤ|ستو|سفع)/i.test(cleanRaw) ||
      /(?:2[67]\d{6})/i.test(cleanRaw) ||
      /^(?:STU[-_]?)?\d{6,10}$/i.test(cleanRaw);

    const doesStudentMatch = (s: StudentRecord, gid: string): boolean => {
      if (isSummaryRow(s, gid)) return false;

      const sBarcodeUpper = (s.barcode || '').trim().toUpperCase();
      const sBarcodeAlpha = sBarcodeUpper.replace(/[^A-Z0-9]/g, '');
      const sSerial = sBarcodeUpper.match(/(2[67]\d{6})/)?.[1];
      const sIdUpper = `${gid}-${s.rowId}`.toUpperCase();
      const sId2 = `${gid}-${String(s.rowId).padStart(2, '0')}`.toUpperCase();
      const sId3 = `${gid}-${String(s.rowId).padStart(3, '0')}`.toUpperCase();
      const sIdAlpha = `${gid}${s.rowId}`.toUpperCase();
      const sRowStr = String(s.rowId);
      const sPhoneClean = (s.phone || '').replace(/[^0-9]/g, '');
      const sNameNorm = normalizeArabicName(s.name);

      for (const cand of candidates) {
        const candUpper = cand.trim().toUpperCase();
        const candAlpha = candUpper.replace(/[^A-Z0-9]/g, '');
        const candDigits = cand.replace(/[^0-9]/g, '');
        const candSerial = candUpper.match(/(2[67]\d{6})/)?.[1];
        const candNorm = normalizeArabicName(cand);

        // 1. Direct barcode match
        if (sBarcodeUpper && (candUpper === sBarcodeUpper || (sBarcodeAlpha && candAlpha === sBarcodeAlpha))) {
          return true;
        }

        // 1b. 8-digit student serial match (e.g. 27000101 vs STU-27000101 across layouts)
        if (sSerial && candSerial && sSerial === candSerial) {
          return true;
        }

        // 2. Group ID barcode match (e.g. BAC01-1)
        if (
          candUpper === sIdUpper ||
          candUpper === sId2 ||
          candUpper === sId3 ||
          (candAlpha && candAlpha === sIdAlpha)
        ) {
          return true;
        }

        // If this is a barcode/card scan, NEVER match by name or phone!
        if (isBarcodeQuery) {
          continue;
        }

        // 3. Phone match (only when query has >= 8 digits)
        if (sPhoneClean && candDigits.length >= 8 && (candDigits === sPhoneClean || sPhoneClean.endsWith(candDigits))) {
          return true;
        }

        // 4. Name match (only for manual search and when typed query is >= 3 characters)
        if (sNameNorm && candNorm.length >= 3) {
          if (sNameNorm === candNorm || sNameNorm.startsWith(candNorm) || sNameNorm.includes(candNorm)) {
            return true;
          }
        }
      }

      // 5. Short manual row number entry (1-3 digits only) in the active group (when NOT a barcode)
      if (!isBarcodeQuery && /^\d{1,3}$/.test(cleanRaw) && gid === targetGroupId && sRowStr === cleanRaw) {
        return true;
      }

      return false;
    };

    let foundStudent: StudentRecord | null = null;
    let homeGid = '';

    const targetGroup = data.groupData[targetGroupId] || activeGroup;
    if (targetGroup?.students) {
      const matchInActive = targetGroup.students.find((s) => doesStudentMatch(s, targetGroupId));
      if (matchInActive) {
        foundStudent = matchInActive;
        homeGid = targetGroupId;
      }
    }

    if (!foundStudent) {
      for (const [gid, sheet] of Object.entries(data.groupData)) {
        if (gid === targetGroupId) continue;
        for (const s of sheet.students || []) {
          if (doesStudentMatch(s, gid)) {
            foundStudent = s;
            homeGid = gid;
            break;
          }
        }
        if (foundStudent) break;
      }
    }

    if (!foundStudent) return null;

    const studentCleanName = normalizeArabicName(foundStudent.name);
    const enrolledGroups: string[] = [];
    for (const [gid, sheet] of Object.entries(data.groupData)) {
      if (
        sheet.students.some(
          (s) =>
            !isSummaryRow(s, gid) &&
            ((foundStudent?.barcode && s.barcode && s.barcode === foundStudent.barcode) ||
              normalizeArabicName(s.name) === studentCleanName)
        )
      ) {
        enrolledGroups.push(gid);
      }
    }

    return {
      student: foundStudent,
      homeGroupId: homeGid,
      isInActiveGroup: enrolledGroups.includes(targetGroupId),
      studentEnrolledGroups: enrolledGroups
    };
  };

  // =========================================================================
  // HARDWARE BARCODE SCANNER BACKGROUND INTERCEPTOR
  // =========================================================================
  // HARDWARE BARCODE SCANNER INTERCEPTION (GLOBAL CAPTURE PHASE)
  // Ensures hardware barcode scanner keystrokes are diverted to attendance engine
  // without leaking or polluting ANY search input in the operations panel!
  // =========================================================================
  const scannerBurstRef = useRef<{ char: string; time: number }[]>([]);
  const isScannerActiveRef = useRef<boolean>(false);
  const preBurstValueRef = useRef<string>('');
  const burstTargetElRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const scannerResetTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Helper to safely restore a React-controlled input DOM element and its internal React state
  const restoreReactInputElement = (el: HTMLInputElement | HTMLTextAreaElement, originalValue: string) => {
    try {
      const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor?.set) {
        descriptor.set.call(el, originalValue);
      } else {
        el.value = originalValue;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (err) {
      console.error('Failed to restore input value', err);
    }
  };

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (
        showEndSessionConfirm ||
        showQueueModal ||
        showAddCoverGroupModal ||
        groupToRemove ||
        multiPaymentModalConfig?.isOpen
      ) {
        if (e.key === 'Escape') {
          if (multiPaymentModalConfig?.isOpen) {
            setMultiPaymentModalConfig(null);
          } else if (groupToRemove) {
            setGroupToRemove(null);
          }
        }
        return;
      }

      const now = Date.now();
      const burst = scannerBurstRef.current;
      const lastKeyTime = burst.length > 0 ? burst[burst.length - 1].time : 0;
      const interval = now - lastKeyTime;

      const activeEl = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
      const isFocusedElsewhere =
        activeEl &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
        activeEl !== scannerInputRef.current;

      // Handle Enter (completion of hardware scanner stream or manual submit)
      if (e.key === 'Enter') {
        const isFocusedOnScanner = document.activeElement === scannerInputRef.current;
        const burstChars = burst.map((b) => b.char).join('').trim();
        const normalizedBurst = normalizeScannedBarcode(burstChars);
        const avgInterval = burst.length > 1 ? (now - burst[0].time) / (burst.length - 1) : 999;
        const isHardwareBurst =
          isScannerActiveRef.current ||
          burstChars.toUpperCase().startsWith('STU') ||
          normalizedBurst.toUpperCase().startsWith('STU') ||
          (burstChars.length >= 4 && avgInterval < 85);

        if (isFocusedOnScanner) {
          e.preventDefault();
          scannerBurstRef.current = [];
          isScannerActiveRef.current = false;
          const inputVal = (scannerInputRef.current?.value || '').trim();
          const cleanInputVal = normalizeScannedBarcode(inputVal) || inputVal;
          const codeToSubmit = cleanInputVal || normalizedBurst || burstChars;
          handleBarcodeSubmit(undefined, codeToSubmit);
          return;
        }

        // Hardware scanner typed while admin was focused elsewhere in the operations panel!
        if (isHardwareBurst && (normalizedBurst.length >= 2 || burstChars.length >= 2)) {
          e.preventDefault();
          e.stopPropagation();

          // Restore the focused input back to its clean pre-burst state and keep user typing cursor!
          if (burstTargetElRef.current && burstTargetElRef.current !== scannerInputRef.current) {
            restoreReactInputElement(burstTargetElRef.current, preBurstValueRef.current);
            try {
              burstTargetElRef.current.focus();
              const vLen = burstTargetElRef.current.value.length;
              burstTargetElRef.current.setSelectionRange(vLen, vLen);
            } catch (err) {}
          }

          scannerBurstRef.current = [];
          isScannerActiveRef.current = false;
          handleBarcodeSubmit(undefined, normalizedBurst || burstChars);
          return;
        }

        // Normal Enter press
        scannerBurstRef.current = [];
        isScannerActiveRef.current = false;
        return;
      }

      // Ignore navigation / special keys
      if (e.key === 'Tab' || e.key === 'Escape' || (e.key.length > 1 && e.key !== 'Backspace')) {
        return;
      }

      // Reset auto-clear / auto-submit timer (fires in 110ms if no Enter received)
      if (scannerResetTimerRef.current) {
        clearTimeout(scannerResetTimerRef.current);
      }
      scannerResetTimerRef.current = setTimeout(() => {
        const currentBurst = scannerBurstRef.current;
        if (currentBurst.length >= 4 && isScannerActiveRef.current) {
          const currentChars = currentBurst.map((b) => b.char).join('').trim();
          const norm = normalizeScannedBarcode(currentChars);
          if (
            norm.toUpperCase().startsWith('STU') ||
            norm.toUpperCase().startsWith('BAC') ||
            norm.toUpperCase().startsWith('SEC') ||
            norm.toUpperCase().startsWith('BEM') ||
            Boolean(findStudentByCode(norm))
          ) {
            if (burstTargetElRef.current && burstTargetElRef.current !== scannerInputRef.current) {
              restoreReactInputElement(burstTargetElRef.current, preBurstValueRef.current);
              try {
                burstTargetElRef.current.focus();
                const vLen = burstTargetElRef.current.value.length;
                burstTargetElRef.current.setSelectionRange(vLen, vLen);
              } catch (err) {}
            }
            scannerBurstRef.current = [];
            isScannerActiveRef.current = false;
            handleBarcodeSubmit(undefined, norm);
            return;
          }
        }
        scannerBurstRef.current = [];
        isScannerActiveRef.current = false;
      }, 110);

      if (e.key === 'Backspace') {
        if (scannerBurstRef.current.length > 0) {
          scannerBurstRef.current.pop();
        }
        return;
      }

      // Single printable character
      if (e.key.length === 1) {
        // If burst is empty or there was a long pause, initialize new burst buffer
        const maxInterval = isScannerActiveRef.current ? 400 : 120;
        if (burst.length === 0 || interval > maxInterval) {
          burstTargetElRef.current = activeEl;
          preBurstValueRef.current = activeEl?.value || '';
          scannerBurstRef.current = [{ char: e.key, time: now }];
          isScannerActiveRef.current = false;
          return; // Let first key through tentatively
        }

        // Second or subsequent character in rapid succession
        scannerBurstRef.current.push({ char: e.key, time: now });

        // Hardware scanner speed check: superhuman interval (< 65ms)
        if (interval < 65) {
          isScannerActiveRef.current = true;
        }

        // If hardware scanner is active while focused in another input:
        if (isScannerActiveRef.current && isFocusedElsewhere) {
          // 1. Block character from EVER entering the input element!
          e.preventDefault();
          e.stopPropagation();

          // 2. Roll back the first character that slipped through before burst detection!
          if (burstTargetElRef.current && burstTargetElRef.current !== scannerInputRef.current) {
            restoreReactInputElement(burstTargetElRef.current, preBurstValueRef.current);
            try {
              burstTargetElRef.current.focus();
              const vLen = burstTargetElRef.current.value.length;
              burstTargetElRef.current.setSelectionRange(vLen, vLen);
            } catch (err) {}
          }
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
  }, [
    showEndSessionConfirm,
    showQueueModal,
    showAddCoverGroupModal,
    groupToRemove,
    multiPaymentModalConfig?.isOpen,
    activeGroups,
    data.groupData,
    data.groups,
    autoDetectSchedule
  ]);

  // Process a scanned card / barcode
  const handleBarcodeSubmit = (e?: React.FormEvent, directCode?: string) => {
    if (e) e.preventDefault();
    if (scanTimeoutRef.current) {
      clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }

    const rawInput = (
      directCode !== undefined && directCode !== ''
        ? directCode
        : scannerInputRef.current?.value || barcodeInput
    ).trim();
    if (!rawInput) return;

    // Clean and normalize the barcode immediately (handles SYTU, interleaved typing, AZERTY layouts, etc.)
    const rawCode = normalizeScannedBarcode(rawInput) || rawInput;

    // Display cleaned code in right-hand barcode input box
    setBarcodeInput(rawCode);
    if (scannerInputRef.current) {
      scannerInputRef.current.value = '';
    }
    setTimeout(() => {
      setBarcodeInput('');
    }, 1800);

    let currentActiveGroups = activeGroups;

    if (autoDetectSchedule) {
      const liveDetect = detectCurrentActiveGroupAndSession(data.groupData, data.groups, new Date());
      if (liveDetect.matchingGroups.length > 0) {
        const detected = liveDetect.matchingGroups
          .filter((m) => !dismissedGroupIds.includes(m.group.groupId))
          .map((m) => ({
            groupId: m.group.groupId,
            sessionIndex: m.sessionIndex
          }));
        const coverings = currentActiveGroups.filter(
          (g) => coveringGroupIds.includes(g.groupId) && !dismissedGroupIds.includes(g.groupId)
        );
        currentActiveGroups = [...detected];
        coverings.forEach((cg) => {
          if (!currentActiveGroups.some((g) => g.groupId === cg.groupId)) {
            currentActiveGroups.push(cg);
          }
        });
        setActiveGroups(currentActiveGroups);
      }
    }

    if (currentActiveGroups.length === 0) {
      playWarningAlert();
      setFlashSuccess({
        name: 'لا يوجد أي فوج نشط الآن',
        statusText: 'يرجى تفعيل فوج دراسي أو إضافة فوج تعويض',
        details: 'يمكنك الضغط على زر "+ إضافة فوج نشط" أو "+ إضافة فوج تعويض لهذا اليوم 🔄"',
        isWarning: true
      });
      setBarcodeInput('');
      return;
    }

    const primaryGid = currentActiveGroups[0]?.groupId || activeGroupId;
    const result = findStudentByCode(rawCode, primaryGid);

    if (!result) {
      playWarningAlert();
      setFlashSuccess({
        name: `رمز غير مسجل: "${rawCode}"`,
        statusText: 'لم يتم العثور على التلميذ في أي فوج',
        details: 'يمكنك إضافة تلميذ جديد مباشرة من تبويب "➕ إضافة تلميذ" على اليسار 👈',
        isWarning: true
      });
      setBarcodeInput('');
      return;
    }

    // 1. Check which of the currently active groups this student belongs to
    const matchingActive = currentActiveGroups.filter((ag) =>
      result.studentEnrolledGroups.includes(ag.groupId)
    );

    // =========================================================================
    // CASE A: Student NOT in any active group (COVERING / TRANSFER REQUEST)
    // As requested: The notification goes to the LEFT SIDE, NOT the bottom of the right side!
    // =========================================================================
    if (matchingActive.length === 0) {
      const nowStr = new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' });

      // Intelligent default selection among current active groups:
      // If student is enrolled in a group matching the subject of one of the active groups, prioritize that active group!
      let bestActiveGroup = currentActiveGroups[0];
      const subjectMatchAg = currentActiveGroups.find((ag) => {
        const agSheet = data.groupData[ag.groupId];
        if (!agSheet) return false;
        const agSubjNorm = normalizeSubjectName(agSheet.subject);
        return result.studentEnrolledGroups.some((enrolledGid) => {
          const enrolledSheet = data.groupData[enrolledGid];
          return enrolledSheet && normalizeSubjectName(enrolledSheet.subject) === agSubjNorm;
        });
      });
      if (subjectMatchAg) {
        bestActiveGroup = subjectMatchAg;
      }

      const targetGid = bestActiveGroup?.groupId || primaryGid;
      const targetSession = bestActiveGroup?.sessionIndex ?? activeSessionIdx;

      // Execute Covering & Group Selection Priority:
      // Priority 1: Subject -> Active Group -> Session Number
      // Priority 2: Subject -> Last Group -> Missed Session -> Session Number
      // Priority 3: New Student (N)
      const coveringMatch = findCoveringMatch(
        result.student,
        targetGid,
        targetSession,
        data.groups,
        data.groupData
      );

      const targetGroupObj = data.groupData[targetGid];
      const targetSubject = targetGroupObj?.subject || '';
      const matchedSourceGid = coveringMatch.matchedGroup?.groupId || result.studentEnrolledGroups[0] || result.homeGroupId;

      // Ensure student record is the one from the source group (matchedSourceGid), NOT an arbitrary group!
      const sourceGroupSheet = data.groupData[matchedSourceGid];
      const sourceStudentRec =
        coveringMatch.matchedStudent ||
        sourceGroupSheet?.students.find(
          (s) =>
            !isSummaryRow(s, matchedSourceGid) &&
            ((result.student.barcode && s.barcode && s.barcode.trim().toUpperCase() === result.student.barcode.trim().toUpperCase()) ||
              normalizeArabicName(s.name) === normalizeArabicName(result.student.name))
        ) ||
        result.student;

      const nowTs = Date.now();
      const newCoverReq: PendingCoverRequest = {
        id: `${nowTs}-${Math.random()}`,
        student: sourceStudentRec,
        homeGroupId: matchedSourceGid,
        studentEnrolledGroups: result.studentEnrolledGroups,
        targetActiveGroupId: targetGid,
        sessionIdx: targetSession,
        time: nowStr,
        coveringMatch,
        addedAt: nowTs
      };

      setPendingCoverRequests((prev) => {
        const filtered = prev.filter(
          (r) => r.student.name.trim() !== result.student.name.trim() || r.targetActiveGroupId !== targetGid
        );
        return [...filtered, newCoverReq];
      });

      // Switch left tab to live queue so admin sees it instantly!
      setLeftTab('queue');
      playWarningAlert();

      // Short flash notice on right
      const statusNotice = coveringMatch.isNewStudent
        ? `تلميذ مسجل بالمركز (مادة جديدة: ${targetSubject})`
        : coveringMatch.canCover
        ? `طلب تعويض (${targetSubject}) من فوج ${matchedSourceGid}`
        : `تنبيه تعويض: ${coveringMatch.message}`;

      setFlashSuccess({
        name: result.student.name,
        statusText: statusNotice,
        details: `التفاصيل والإجراءات معروضة في اللوحة اليسرى 👈`,
        isWarning: !coveringMatch.canCover
      });

      // Add to recent scans log on right
      setRecentScans((prev) => [
        {
          id: `${nowTs}-${Math.random().toString(36).substr(2, 4)}`,
          studentName: result.student.name,
          groupId: targetGid,
          sessionIndex: targetSession,
          status: 'COVER_REQ',
          time: nowStr,
          addedAt: nowTs
        },
        ...prev.slice(0, 19)
      ]);

      setBarcodeInput('');
      return;
    }

    // =========================================================================
    // CASE B: Exactly 1 match among active groups -> INSTANT AUTOMATIC ROUTE!
    // =========================================================================
    if (matchingActive.length === 1) {
      const targetAg = matchingActive[0];
      const targetGroup = data.groupData[targetAg.groupId];
      const targetStudent =
        targetGroup?.students?.find(
          (s) =>
            !isSummaryRow(s, targetAg.groupId) &&
            ((result.student.barcode && s.barcode && s.barcode.toUpperCase() === result.student.barcode.toUpperCase()) ||
              normalizeArabicName(s.name) === normalizeArabicName(result.student.name))
        ) || result.student;

      proceedToPaymentCheck(targetStudent, targetAg.groupId, targetAg.sessionIndex, false);
      setBarcodeInput('');
      return;
    }

    // =========================================================================
    // CASE C: Student enrolled in 2+ concurrent active groups
    // =========================================================================
    const unattendedMatches = matchingActive.filter((ag) => {
      const g = data.groupData[ag.groupId];
      const s = g?.students?.find(
        (st) =>
          !isSummaryRow(st, ag.groupId) &&
          ((result.student.barcode && st.barcode && st.barcode.toUpperCase() === result.student.barcode.toUpperCase()) ||
            normalizeArabicName(st.name) === normalizeArabicName(result.student.name))
      );
      return s?.attendance?.[ag.sessionIndex] !== 'P';
    });

    if (unattendedMatches.length === 1) {
      const targetAg = unattendedMatches[0];
      const targetGroup = data.groupData[targetAg.groupId];
      const targetStudent =
        targetGroup?.students?.find(
          (s) =>
            !isSummaryRow(s, targetAg.groupId) &&
            ((result.student.barcode && s.barcode && s.barcode.toUpperCase() === result.student.barcode.toUpperCase()) ||
              normalizeArabicName(s.name) === normalizeArabicName(result.student.name))
        ) || result.student;

      proceedToPaymentCheck(targetStudent, targetAg.groupId, targetAg.sessionIndex, false);
      setBarcodeInput('');
    } else {
      setMultiActiveCandidate({
        student: result.student,
        matchingActiveGroups: matchingActive,
        result
      });
      setBarcodeInput('');
    }
  };

  // Payment Verification & Attendance Recording
  const proceedToPaymentCheck = (
    student: StudentRecord,
    groupId: string,
    sessionIdx: number = activeSessionIdx,
    isCover: boolean = false,
    originalGid?: string
  ) => {
    const isAlreadyPresent = student.attendance?.[sessionIdx] === 'P';

    const targetGroup = data.groupData[groupId] || activeGroup;
    const targetMeta = data.groups.find((g) => g.id === groupId);
    const isVipGroup =
      isVipGroupId(groupId) ||
      groupId.toUpperCase().includes('VIP') ||
      Boolean(targetGroup?.isVip) ||
      Boolean(targetMeta?.isVip) ||
      Boolean(targetGroup?.type?.includes('10000')) ||
      Boolean(targetMeta?.type?.includes('10000'));

    const targetType = targetGroup?.type || targetMeta?.type || (isVipGroup ? '4-10000' : '4-2500');
    const tier = data.pricingTiers?.find((t) => t.id === targetType);

    let basePrice = 2500;
    if (typeof targetGroup?.studentFee === 'number' && targetGroup.studentFee > 0) {
      basePrice = targetGroup.studentFee;
    } else if (typeof targetMeta?.studentFee === 'number' && targetMeta.studentFee > 0) {
      basePrice = targetMeta.studentFee;
    } else if (tier && typeof tier.price === 'number' && tier.price > 0) {
      basePrice = tier.price;
    } else if (isVipGroup) {
      basePrice = 10000;
    } else {
      basePrice = 2500;
    }

    const cycleSessions = targetGroup?.sessionDates?.length || targetGroup?.sessionCount || tier?.sessions || 4;

    const expectedCycleFee =
      student.discount === '0'
        ? 0
        : student.discount === '0.8'
        ? Math.round(basePrice * 0.8)
        : student.discount === 'custom' && typeof student.customDiscountFee === 'number' && !isNaN(student.customDiscountFee)
        ? Math.max(0, student.customDiscountFee)
        : basePrice;
    const perSessionPrice = Math.round(expectedCycleFee / cycleSessions);

    const totalPaid =
      (student.payments || []).reduce<number>((sum, p) => {
        const val = typeof p === 'number' ? p : parseFloat(String(p));
        return sum + (isNaN(val) ? 0 : val);
      }, 0) || student.totalReceived || 0;

    // Simulate post-scan attendance so we evaluate the student's actual debt AFTER this scan
    // (avoids trusting a stale pre-scan student.debt === 0 when this scan adds a billable session).
    const simulatedAttendance = [...(student.attendance || [])];
    while (simulatedAttendance.length < cycleSessions) simulatedAttendance.push('');
    simulatedAttendance[sessionIdx] = 'P';

    const postScanFinances = calcStudentFinancesPure(
      { ...student, attendance: simulatedAttendance },
      targetType,
      data.pricingTiers,
      targetGroup ? { ...targetGroup, groupId } : targetMeta ? { ...targetMeta, groupId } : { groupId }
    );

    const effectiveDebt = postScanFinances.debt > 0 ? postScanFinances.debt : 0;

    let isPaid = false;
    if (student.discount === '0') {
      isPaid = true;
    } else if (effectiveDebt > 0) {
      isPaid = false;
    } else if (totalPaid <= 0 && expectedCycleFee > 0) {
      isPaid = false;
    } else if (totalPaid >= expectedCycleFee && expectedCycleFee > 0) {
      isPaid = true;
    } else if (postScanFinances.fee > 0 && effectiveDebt <= 0 && totalPaid > 0) {
      isPaid = true;
    } else if (Number(student.payments?.[sessionIdx]) > 0) {
      isPaid = true;
    } else if (totalPaid >= (sessionIdx + 1) * perSessionPrice && perSessionPrice > 0) {
      isPaid = true;
    } else {
      isPaid = false;
    }

    // CRITICAL: Always record attendance immediately upon scan so student walks into class!
    if (isCover && originalGid) {
      recordCoverAttendance(groupId, originalGid, student.rowId, sessionIdx, undefined, undefined, {
        name: student.name,
        barcode: student.barcode
      });
    } else {
      updateAttendance(groupId, student.rowId, sessionIdx, 'P');
    }

    const nowTimeStr = new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // CRITICAL OFFLINE RESILIENCE: Log scan into persistent local audit log
    recordScanToLog({
      groupId,
      sessionIndex: sessionIdx,
      studentRowId: student.rowId,
      studentName: student.name,
      barcode: student.barcode || '',
      dateStr: new Date().toISOString().split('T')[0],
      timeStr: nowTimeStr,
      status: isPaid ? (isCover ? 'M' : 'P') : 'DEBT',
      isCover: !!isCover
    });

    const nowTs = Date.now();

    // Add to Live Recent Scans History on the Right
    setRecentScans((prev) => [
      {
        id: `${nowTs}-${Math.random().toString(36).substr(2, 4)}`,
        studentName: student.name,
        groupId,
        sessionIndex: sessionIdx,
        status: isPaid ? (isCover ? 'M' : 'P') : 'DEBT',
        debt: effectiveDebt,
        time: nowTimeStr,
        addedAt: nowTs
      },
      ...prev.slice(0, 19)
    ]);

    if (isPaid) {
      // Paid student: Instant chime & quick confirmation
      playSuccessChime();
      setFlashSuccess({
        name: student.name,
        statusText: isAlreadyPresent
          ? 'مسجل حاضر بالفعل ✓'
          : isCover
          ? 'حاضر (حصة تعويض) ✓'
          : 'حاضر (مسدد بالكامل) ✓',
        details: `فوج ${groupId} • الحصة ${sessionIdx + 1}`
      });

      setTimeout(() => setFlashSuccess(null), 1600);
    } else {
      // Unpaid student:
      // 1. Marked present immediately!
      // 2. Warning chime plays.
      // 3. PUSHED TO THE UNPAID WAITING QUEUE ON THE LEFT SIDE!
      // 4. Scanner on the right NEVER BLOCKS other students!
      playWarningAlert();

      setPendingDebtors((prev) => {
        // Add to queue (from oldest to newest) without duplicates
        const filtered = prev.filter((d) => d.student.name.trim() !== student.name.trim() || d.groupId !== groupId);
        return [
          ...filtered,
          {
            id: `${nowTs}-${Math.random()}`,
            student,
            groupId,
            sessionIdx,
            debt: effectiveDebt,
            time: nowTimeStr,
            addedAt: nowTs
          }
        ];
      });

      setLeftTab('queue');

      setFlashSuccess({
        name: student.name,
        statusText: `حاضر ⚠️ (مدين: ${effectiveDebt.toLocaleString()} دج)`,
        details: `أُضيف لقائمة انتظار غير المسددين على اليسار 👈`,
        isWarning: true
      });

      setTimeout(() => setFlashSuccess(null), 1800);
    }
  };

  // Automated Absence Tracking: End Session
  const handleConfirmEndSession = () => {
    if (endSessionTarget === 'ALL') {
      let totalPresent = 0;
      let totalMakeup = 0;
      let totalAbsent = 0;
      activeGroups.forEach((ag) => {
        const stats = endSessionAndMarkAbsent(ag.groupId, ag.sessionIndex);
        totalPresent += stats.presentCount;
        totalMakeup += stats.makeupCount;
        totalAbsent += stats.absentCount;
      });
      setEndSessionStats({
        presentCount: totalPresent,
        makeupCount: totalMakeup,
        absentCount: totalAbsent,
        groupLabel: `جميع الأفواج النشطة (${activeGroups.map((g) => g.groupId).join(' ، ')})`
      });
    } else if (endSessionTarget) {
      const stats = endSessionAndMarkAbsent(endSessionTarget.groupId, endSessionTarget.sessionIndex);
      setEndSessionStats({
        ...stats,
        groupLabel: `فوج ${endSessionTarget.groupId} (الحصة ${endSessionTarget.sessionIndex + 1})`
      });
    }
    setShowEndSessionConfirm(false);
  };

  const getGroupStats = (gid: string, sIdx: number) => {
    const groupSheet = data.groupData[gid];
    if (!groupSheet?.students) return { present: 0, makeup: 0, absent: 0, unmarked: 0, total: 0 };
    let present = 0;
    let makeup = 0;
    let absent = 0;
    let unmarked = 0;
    const real = groupSheet.students.filter((s) => !isSummaryRow(s, gid));
    real.forEach((s) => {
      const val = s.attendance?.[sIdx];
      const st = typeof val === 'string' ? val.trim().toUpperCase() : '';
      if (st === 'P' || st === 'ح' || st === 'C') present++;
      else if (st === 'M' || st === 'م') makeup++;
      else if (st === 'A' || st === 'غ') absent++;
      else unmarked++;
    });
    return { present, makeup, absent, unmarked, total: real.length };
  };

  const sessionStats = useMemo(() => {
    let present = 0;
    let makeup = 0;
    let absent = 0;
    let unmarked = 0;
    let total = 0;

    activeGroups.forEach((ag) => {
      const st = getGroupStats(ag.groupId, ag.sessionIndex);
      present += st.present;
      makeup += st.makeup;
      absent += st.absent;
      unmarked += st.unmarked;
      total += st.total;
    });

    return { present, makeup, absent, unmarked, total };
  }, [activeGroups, data.groupData]);

  // Search helper for operations panel
  const searchStudentsAcrossCenter = useCallback(
    (query: string) => {
      if (!query || query.trim().length < 2) return [];
      const qClean = query.trim().toLowerCase();
      const qDigits = query.replace(/[^0-9]/g, '');
      const qNorm = normalizeArabicName(query);

      const results: { student: StudentRecord; groupId: string }[] = [];
      for (const [gid, sheet] of Object.entries(data.groupData)) {
        for (const s of sheet.students || []) {
          if (isSummaryRow(s, gid)) continue;
          const sNameNorm = normalizeArabicName(s.name);
          const sBarcode = (s.barcode || '').toLowerCase();
          const sPhone = (s.phone || '').replace(/[^0-9]/g, '');

          if (
            sNameNorm.includes(qNorm) ||
            (sBarcode && sBarcode.includes(qClean)) ||
            (qDigits.length >= 3 && sPhone.includes(qDigits))
          ) {
            results.push({ student: s, groupId: gid });
            if (results.length >= 8) return results;
          }
        }
      }
      return results;
    },
    [data.groupData]
  );

  // ==========================================
  // HANDLERS FOR LIVE ACTION QUEUE (LEFT PANEL)
  // ==========================================

  // Switch target active group directly on a pending request
  const handleChangeRequestTargetGroup = (reqId: string, newTargetGid: string) => {
    setPendingCoverRequests((prev) =>
      prev.map((req) => {
        if (req.id !== reqId) return req;
        const targetAg = activeGroups.find((ag) => ag.groupId === newTargetGid);
        const newSessionIdx = targetAg ? targetAg.sessionIndex : (activeGroups[0]?.sessionIndex ?? 0);
        const newMatch = findCoveringMatch(
          req.student,
          newTargetGid,
          newSessionIdx,
          data.groups,
          data.groupData
        );
        const newSourceGid = newMatch?.matchedGroup?.groupId || req.studentEnrolledGroups[0] || req.homeGroupId;
        return {
          ...req,
          targetActiveGroupId: newTargetGid,
          sessionIdx: newSessionIdx,
          homeGroupId: newSourceGid,
          coveringMatch: newMatch
        };
      })
    );
  };

  // Choice 1: Temporary Covering (stays in original group, credited with 'C')
  const handleAcceptTemporaryCover = (
    req: PendingCoverRequest,
    targetGid?: string,
    targetSession?: number,
    sourceGid?: string,
    sourceSession?: number
  ) => {
    const finalTargetGid = targetGid || req.targetActiveGroupId;
    const targetAg = activeGroups.find((ag) => ag.groupId === finalTargetGid);
    const sessionIdx = targetSession ?? targetAg?.sessionIndex ?? req.sessionIdx;

    const finalSourceGid = sourceGid || req.coveringMatch?.matchedGroup?.groupId || req.homeGroupId;
    const sourceSessionIdx =
      typeof sourceSession === 'number'
        ? sourceSession
        : req.coveringMatch?.matchedGroup?.groupId === finalSourceGid && typeof req.coveringMatch?.matchedSessionIdx === 'number'
        ? req.coveringMatch.matchedSessionIdx
        : sessionIdx;

    // Resolve student record directly in sourceGid to be 100% certain of the correct rowId and identity
    const sourceGroup = data.groupData[finalSourceGid];
    const targetStudentInSourceGroup =
      (req.coveringMatch?.matchedGroup?.groupId === finalSourceGid ? req.coveringMatch?.matchedStudent : undefined) ||
      sourceGroup?.students.find(
        (s) =>
          !isSummaryRow(s, finalSourceGid) &&
          ((req.student.barcode && s.barcode && s.barcode.trim().toUpperCase() === req.student.barcode.trim().toUpperCase()) ||
            normalizeArabicName(s.name) === normalizeArabicName(req.student.name))
      ) ||
      req.student;

    recordCoverAttendance(
      finalTargetGid,
      finalSourceGid,
      targetStudentInSourceGroup.rowId,
      sessionIdx,
      undefined,
      sourceSessionIdx,
      { name: req.student.name, barcode: req.student.barcode }
    );
    playSuccessChime();

    // Update status in recent scans
    setRecentScans((prev) =>
      prev.map((s) =>
        s.studentName === req.student.name && (s.groupId === req.targetActiveGroupId || s.groupId === finalTargetGid)
          ? { ...s, groupId: finalTargetGid, sessionIndex: sessionIdx, status: 'P' }
          : s
      )
    );

    setFlashSuccess({
      name: req.student.name,
      statusText: `تم تسجيل حضور التلميذ كـ (حاضر P) في فوجه الأصلي (${finalSourceGid} - الحصة ${sourceSessionIdx + 1}) ✓`,
      details: `حضر اليوم مع فوج ${finalTargetGid} (دون كتابة اسمه في الفوج)`
    });

    setPendingCoverRequests((prev) => prev.filter((r) => r.id !== req.id));
    setTimeout(() => setFlashSuccess(null), 2500);
  };

  // Choice 2: Permanent Transfer (transfers student to active group, preserves old as CH, new as N)
  const handleAcceptPermanentTransfer = (
    req: PendingCoverRequest,
    targetGid?: string,
    targetSession?: number,
    sourceGid?: string
  ) => {
    const finalTargetGid = targetGid || req.targetActiveGroupId;
    const targetAg = activeGroups.find((ag) => ag.groupId === finalTargetGid);
    const finalSessionIdx = targetSession ?? targetAg?.sessionIndex ?? req.sessionIdx;

    const finalSourceGid = sourceGid || req.coveringMatch?.matchedGroup?.groupId || req.homeGroupId;

    // Resolve student record directly in finalSourceGid
    const homeGroup = data.groupData[finalSourceGid];
    const targetStudentInHomeGroup =
      (req.coveringMatch?.matchedGroup?.groupId === finalSourceGid ? req.coveringMatch?.matchedStudent : undefined) ||
      homeGroup?.students.find(
        (s) =>
          !isSummaryRow(s, finalSourceGid) &&
          ((req.student.barcode && s.barcode && s.barcode.trim().toUpperCase() === req.student.barcode.trim().toUpperCase()) ||
            normalizeArabicName(s.name) === normalizeArabicName(req.student.name))
      ) ||
      req.student;

    const ok = transferStudent(
      finalSourceGid,
      finalTargetGid,
      targetStudentInHomeGroup.rowId,
      finalSessionIdx,
      { name: req.student.name, barcode: req.student.barcode }
    );
    if (ok) {
      recordScanToLog({
        groupId: finalTargetGid,
        sessionIndex: finalSessionIdx,
        studentRowId: targetStudentInHomeGroup.rowId,
        studentName: req.student.name,
        barcode: req.student.barcode || '',
        dateStr: new Date().toISOString().split('T')[0],
        timeStr: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' }),
        status: 'P'
      });
      playSuccessChime();

      setRecentScans((prev) =>
        prev.map((s) =>
          s.studentName === req.student.name && (s.groupId === req.targetActiveGroupId || s.groupId === finalTargetGid)
            ? { ...s, groupId: finalTargetGid, sessionIndex: finalSessionIdx, status: 'P' }
            : s
        )
      );

      setFlashSuccess({
        name: req.student.name,
        statusText: `تم تحويل التلميذ نهائياً إلى فوج ${finalTargetGid} ✓`,
        details: `حُفظت بيانات ${finalSourceGid} السابقة وسُجل كـ (P) في الحصة ${finalSessionIdx + 1}`
      });

      setPendingCoverRequests((prev) => prev.filter((r) => r.id !== req.id));
      setTimeout(() => setFlashSuccess(null), 2500);
    } else {
      alert('تعذر إتمام عملية النقل');
    }
  };

  // Choice 3: Enroll as New Student (N) in this group
  const handleAcceptNewStudentCover = (
    req: PendingCoverRequest,
    targetGid?: string,
    targetSession?: number
  ) => {
    const finalTargetGid = targetGid || req.targetActiveGroupId;
    const targetAg = activeGroups.find((ag) => ag.groupId === finalTargetGid);
    const sessionIdx = targetSession ?? targetAg?.sessionIndex ?? req.sessionIdx;

    const { student } = req;
    const targetGroup = data.groupData[finalTargetGid];
    if (!targetGroup) return;

    const newStudent = addStudent(finalTargetGid, {
      name: student.name,
      phone: student.phone,
      discount: student.discount,
      barcode: student.barcode
    });

    if (newStudent) {
      updateAttendance(finalTargetGid, newStudent.rowId, sessionIdx, 'P');
      playSuccessChime();

      setRecentScans((prev) =>
        prev.map((s) =>
          s.studentName === student.name && (s.groupId === req.targetActiveGroupId || s.groupId === finalTargetGid)
            ? { ...s, groupId: finalTargetGid, sessionIndex: sessionIdx, status: 'P' }
            : s
        )
      );

      setFlashSuccess({
        name: student.name,
        statusText: `تم تسجيل التلميذ كـ (تلميذ جديد N) في فوج ${finalTargetGid} ✓`,
        details: `مادة ${targetGroup.subject} • الحصة ${sessionIdx + 1}`
      });

      setPendingCoverRequests((prev) => prev.filter((r) => r.id !== req.id));
      setTimeout(() => setFlashSuccess(null), 2500);
    } else {
      alert('تعذر إضافة التلميذ كجديد');
    }
  };

  // Choice 3: Cancel Cover Request - does NOT take attendance
  const handleCancelCoverRequest = (reqId: string) => {
    const req = pendingCoverRequests.find((r) => r.id === reqId);
    setPendingCoverRequests((prev) => prev.filter((r) => r.id !== reqId));

    if (req) {
      // Remove from recent scans
      setRecentScans((prev) =>
        prev.filter(
          (s) =>
            !(
              s.studentName === req.student.name &&
              s.groupId === req.targetActiveGroupId &&
              s.status === 'COVER_REQ'
            )
        )
      );

      setFlashSuccess({
        name: req.student.name,
        statusText: 'تم إلغاء الطلب ولم يتم احتساب الحضور ✕',
        details: 'تم إلغاء العملية بناءً على طلب المسؤول',
        isWarning: true
      });
      setTimeout(() => setFlashSuccess(null), 2000);
    }
  };

  // Debtor Quick Action: Settle Payment
  const isSettlingDebtRef = React.useRef<Set<string>>(new Set());
  const handleSettleDebtorInQueue = (debtorItem: typeof pendingDebtors[0], amount?: number, printNow: boolean = true) => {
    if (isSettlingDebtRef.current.has(debtorItem.id)) return;
    isSettlingDebtRef.current.add(debtorItem.id);
    setTimeout(() => {
      isSettlingDebtRef.current.delete(debtorItem.id);
    }, 2000);

    const { student, groupId, sessionIdx, debt } = debtorItem;
    const amountNum = amount !== undefined ? Number(amount) : debt;
    if (amountNum <= 0 || isNaN(amountNum)) return;

    recordAttendanceAndPayment(groupId, student.rowId, sessionIdx, 'P', amountNum);
    playSuccessChime();

    const receiptNo = `${groupId}-${student.rowId.toString().padStart(3, '0')}`;
    const now = new Date();
    const dateStr = now.toLocaleDateString('ar-DZ');
    const timeStr = now.toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' });
    const targetGroup = data.groupData[groupId];
    const totalFee = student.fee || (debtorItem.debt + (student.totalReceived || 0)) || 2500;
    const totalPaid = (student.totalReceived || 0) + amountNum;
    const balance = totalPaid - totalFee;

    const receiptData: ThermalReceiptData = {
      receiptNo,
      centerName: data.centerName,
      cycle: data.cycle,
      academicYear: data.academicYear,
      date: dateStr,
      time: timeStr,
      studentName: student.name,
      studentPhone: student.phone,
      groupId,
      subject: targetGroup?.subject || '',
      teacherName: targetGroup?.teacherName || '',
      amount: amountNum,
      totalFee,
      totalPaid,
      balance,
      isCover: false,
      sessionNumber: sessionIdx + 1,
      totalSessions: targetGroup?.sessionDates?.length || targetGroup?.sessionCount || 4,
      sessionDate: targetGroup?.sessionDates?.[sessionIdx] ? formatToYYYYMMDD(targetGroup.sessionDates[sessionIdx]) : undefined
    };

    if (printNow) {
      printSingleThermalReceipt(receiptData);
      markReceiptsPrinted([{ groupId, rowId: student.rowId, studentName: student.name, paidAmount: totalPaid }], true);
    } else {
      markReceiptsPrinted([{ groupId, rowId: student.rowId, studentName: student.name }], false);
      addToPrintQueue({
        id: `queue-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        receiptNo,
        groupId,
        subject: targetGroup?.subject || '',
        teacherName: targetGroup?.teacherName || '',
        studentRowId: student.rowId,
        studentName: student.name,
        studentPhone: student.phone,
        amount: amountNum,
        totalFee,
        totalPaid,
        balance,
        date: dateStr,
        time: timeStr,
        sessionIndex: sessionIdx,
        isCover: false
      });
    }

    // Remove from pending debtors and clean up custom amount state
    setPendingDebtors((prev) => prev.filter((d) => d.id !== debtorItem.id));
    setDebtorCustomAmounts((prev) => {
      const next = { ...prev };
      delete next[debtorItem.id];
      return next;
    });

    // Update status in recent scans
    const remainingDebt = Math.max(0, debtorItem.debt - amountNum);
    setRecentScans((prev) =>
      prev.map((s) =>
        s.studentName === student.name && s.groupId === groupId
          ? { ...s, status: remainingDebt > 0 ? 'DEBT' : 'P', debt: remainingDebt }
          : s
      )
    );

    setFlashSuccess({
      name: student.name,
      statusText:
        remainingDebt > 0
          ? `تم تسديد ${amountNum.toLocaleString()} دج (متبقي كدين: ${remainingDebt.toLocaleString()} دج) بنجاح ✓`
          : `تم تسديد ${amountNum.toLocaleString()} دج بنجاح ✓`,
      details: printNow ? 'تمت طباعة الوصل الحراري' : 'أُضيف لطابور الطباعة'
    });

    setTimeout(() => setFlashSuccess(null), 2000);
  };

  // Debtor Quick Action: Confirm entry as debtor (dismiss from waiting queue, keep attendance)
  const handleDismissDebtorFromQueue = (debtorId: string) => {
    setPendingDebtors((prev) => prev.filter((d) => d.id !== debtorId));
    setDebtorCustomAmounts((prev) => {
      const next = { ...prev };
      delete next[debtorId];
      return next;
    });
  };

  // Debtor Action 3: Cancel debtor attendance - reverses attendance (does NOT take attendance)
  const handleCancelDebtorAttendance = (debtorItem: typeof pendingDebtors[0]) => {
    const { student, groupId, sessionIdx } = debtorItem;

    // Reset attendance in sheet back to empty string
    updateAttendance(groupId, student.rowId, sessionIdx, '');

    // Remove from pending debtors queue
    setPendingDebtors((prev) => prev.filter((d) => d.id !== debtorItem.id));
    setDebtorCustomAmounts((prev) => {
      const next = { ...prev };
      delete next[debtorItem.id];
      return next;
    });

    // Remove from recent scans
    setRecentScans((prev) =>
      prev.filter(
        (s) => !(s.studentName === student.name && s.groupId === groupId && s.sessionIndex === sessionIdx)
      )
    );

    setFlashSuccess({
      name: student.name,
      statusText: 'تم إلغاء الحضور ولم يتم احتسابه ✕',
      details: `فوج ${groupId} • الحصة ${sessionIdx + 1}`,
      isWarning: true
    });

    setTimeout(() => setFlashSuccess(null), 2000);
  };

  // ==========================================
  // HANDLERS FOR MANUAL TABS (ADD, PAY, TRANSFER, COVER)
  // ==========================================

  // Tab 2: Add Student
  const handleAddStudentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addName.trim()) {
      alert('يرجى كتابة اسم التلميذ');
      return;
    }
    const targetGid = addGid || activeGroupId || data.groups[0]?.id;
    if (!targetGid) {
      alert('يرجى اختيار الفوج المستهدف');
      return;
    }

    const created = addStudent(targetGid, {
      name: addName.trim(),
      phone: addPhone.trim(),
      discount: addDiscount
    });

    if (created) {
      const payNum = parseFloat(addInitialPay);
      if (!isNaN(payNum) && payNum > 0) {
        const targetGroupForAdd = data.groupData[targetGid];
        const addSessionIdx = resolvePaymentSessionIndex(targetGroupForAdd, undefined, new Date());
        updatePayment(targetGid, created.rowId, addSessionIdx, payNum);
      }
      playSuccessChime();
      setAddSuccess({
        name: created.name,
        barcode: created.barcode || '',
        group: targetGid,
        rowId: created.rowId
      });
      setAddName('');
      setAddPhone('');
      setAddInitialPay('');
    } else {
      alert('حدث خطأ أثناء إضافة التلميذ');
    }
  };

  // Tab 3: Pay Student Search Submit
  const handlePayStudentSubmit = (printImmediately: boolean) => {
    if (!paySelectedStudent) return;
    const { student, groupId } = paySelectedStudent;
    const amountNum = parseFloat(payCustomAmount) || 0;
    if (amountNum <= 0) {
      alert('يرجى إدخال مبلغ صحيح للتسديد');
      return;
    }

    const targetGroup = data.groupData[groupId];
    const sessionCount = targetGroup?.sessionDates?.length || targetGroup?.sessionCount || 4;
    const paySessionIdx = Math.min(
      sessionCount - 1,
      Math.max(0, resolvePaymentSessionIndex(targetGroup, student, new Date()))
    );
    const paySessionDate = targetGroup?.sessionDates?.[paySessionIdx]
      ? formatToYYYYMMDD(targetGroup.sessionDates[paySessionIdx])
      : undefined;
    const currentPayments = Array.isArray(student.payments) ? [...student.payments] : Array(sessionCount).fill('');
    while (currentPayments.length < sessionCount) currentPayments.push('');
    currentPayments[paySessionIdx] = (parseFloat(String(currentPayments[paySessionIdx] || 0)) || 0) + amountNum;
    updateStudentFullFinances(groupId, student.rowId, currentPayments, student.discount);

    playSuccessChime();

    const receiptNo = `${groupId}-${student.rowId.toString().padStart(3, '0')}`;
    const now = new Date();
    const dateStr = now.toLocaleDateString('ar-DZ');
    const timeStr = now.toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' });
    const totalFee = student.fee || 2500;
    const totalPaid = (student.totalReceived || 0) + amountNum;
    const balance = totalPaid - totalFee;

    const receiptData: ThermalReceiptData = {
      receiptNo,
      centerName: data.centerName,
      cycle: data.cycle,
      academicYear: data.academicYear,
      date: dateStr,
      time: timeStr,
      studentName: student.name,
      studentPhone: student.phone,
      groupId,
      subject: targetGroup?.subject || '',
      teacherName: targetGroup?.teacherName || '',
      amount: amountNum,
      totalFee,
      totalPaid,
      balance,
      isCover: false,
      sessionNumber: paySessionIdx + 1,
      totalSessions: sessionCount,
      sessionDate: paySessionDate
    };

    if (printImmediately) {
      printSingleThermalReceipt(receiptData);
      markReceiptsPrinted([{ groupId, rowId: student.rowId, studentName: student.name, paidAmount: totalPaid }], true);
    } else {
      markReceiptsPrinted([{ groupId, rowId: student.rowId, studentName: student.name }], false);
      addToPrintQueue({
        id: `queue-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        receiptNo,
        groupId,
        subject: targetGroup?.subject || '',
        teacherName: targetGroup?.teacherName || '',
        studentRowId: student.rowId,
        studentName: student.name,
        studentPhone: student.phone,
        amount: amountNum,
        totalFee,
        totalPaid,
        balance,
        date: dateStr,
        time: timeStr,
        sessionIndex: paySessionIdx,
        isCover: false
      });
    }

    setPaySuccessMsg(`تم تسجيل دفعة بقيمة ${amountNum.toLocaleString()} دج للتلميذ "${student.name}" بنجاح ✓`);
    setPaySelectedStudent(null);
    setPaySearchQuery('');
    setPayCustomAmount('');
    setTimeout(() => setPaySuccessMsg(null), 4000);
  };

  // Tab 4: Manual Change Student Group
  const handleTransferStudentSubmit = () => {
    if (!changeSelectedStudent) return;
    const { student, fromGroupId } = changeSelectedStudent;
    const availableGroups = data.groups.filter(
      (g) => g.id.trim().toUpperCase() !== fromGroupId.trim().toUpperCase()
    );
    const targetGid =
      (changeTargetGroupId && availableGroups.some((g) => g.id === changeTargetGroupId))
        ? changeTargetGroupId
        : availableGroups[0]?.id;

    if (!targetGid || targetGid.toUpperCase() === fromGroupId.toUpperCase()) {
      alert('يرجى اختيار فوج وجهة مختلف عن الفوج الحالي');
      return;
    }

    const success = transferStudent(fromGroupId, targetGid, student.rowId, changeTargetSessionIdx, {
      name: student.name,
      barcode: student.barcode
    });
    if (success) {
      playSuccessChime();
      setChangeSuccessMsg(`تم نقل التلميذ "${student.name}" من فوج ${fromGroupId} إلى فوج ${targetGid} بنجاح (سُجل كـ N وحفظت بيانات الفوج القديم كـ CH) ✓`);
      setChangeSelectedStudent(null);
      setChangeSearchQuery('');
      setChangeTargetGroupId('');
      setTimeout(() => setChangeSuccessMsg(null), 4000);
    } else {
      alert('تعذر إتمام عملية النقل');
    }
  };

  // Tab 5: Manual Covering Registration
  const handleCoverStudentSubmit = () => {
    if (!coverSelectedStudent) return;
    const { student, originalGroupId } = coverSelectedStudent;
    const targetGid = coverTargetGid || activeGroupId;
    if (!targetGid) {
      alert('يرجى تحديد الفوج المستهدف لحصة التعويض');
      return;
    }

    const payAmt = parseFloat(coverAmountInput) || 0;
    recordCoverAttendance(targetGid, originalGroupId, student.rowId, coverSessionIdx, payAmt, undefined, {
      name: student.name,
      barcode: student.barcode
    });
    recordScanToLog({
      groupId: targetGid,
      sessionIndex: coverSessionIdx,
      studentRowId: student.rowId,
      studentName: student.name,
      barcode: student.barcode || '',
      dateStr: new Date().toISOString().split('T')[0],
      timeStr: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' }),
      status: 'M',
      isCover: true
    });
    playSuccessChime();

    setRecentScans((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        studentName: student.name,
        groupId: targetGid,
        sessionIndex: coverSessionIdx,
        status: 'C',
        time: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })
      },
      ...prev.slice(0, 9)
    ]);

    setCoverSuccessMsg(
      `تم تسجيل حضور التعويض للتلميذ "${student.name}" في فوجه الأصلي (${originalGroupId} - الحصة ${coverSessionIdx + 1}) بنجاح دون إضافة اسمه لفوج ${targetGid} ✓`
    );
    setCoverSelectedStudent(null);
    setCoverSearchQuery('');
    setCoverAmountInput('');
    setTimeout(() => setCoverSuccessMsg(null), 4000);
  };

  // Local Scan Log Recovery: Recover any offline/uncounted scans from immutable local audit log
  const handleRecoverFromScanLog = () => {
    const scans = getScanLog();
    if (!scans || scans.length === 0) {
      alert('لا توجد أي مسوحات مسجلة في السجل المحلي.');
      return;
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const recentScans = scans.filter(
      (s) => s.dateStr === todayStr || Date.now() - s.timestamp < 24 * 3600 * 1000
    );

    if (recentScans.length === 0) {
      alert('لا توجد مسوحات مسجلة خلال آخر 24 ساعة في السجل المحلي.');
      return;
    }

    let restoredCount = 0;
    recentScans.forEach((scan) => {
      const group = data.groupData[scan.groupId];
      if (!group) return;
      const student = group.students.find(
        (s) =>
          !isSummaryRow(s, scan.groupId) &&
          (s.rowId === scan.studentRowId ||
            (scan.barcode && s.barcode && s.barcode.toUpperCase() === scan.barcode.toUpperCase()) ||
            normalizeArabicName(s.name) === normalizeArabicName(scan.studentName))
      );
      if (student) {
        const currAtt = student.attendance?.[scan.sessionIndex];
        if (currAtt !== 'P' && currAtt !== 'M') {
          updateAttendance(scan.groupId, student.rowId, scan.sessionIndex, scan.status === 'M' ? 'M' : 'P');
          restoredCount++;
        }
      }
    });

    if (restoredCount > 0) {
      alert(`تم بنجاح استعادة حضور ${restoredCount} تلميذ من السجل المحلي وإضافتهم للأفواج!`);
    } else {
      alert('جميع التلاميذ المسجلين في السجل المحلي محتسبون بالفعل في الحضور ولا يوجد نقص.');
    }
  };

  // Total pending items in the Live Queue
  const totalQueueCount = pendingCoverRequests.length + pendingDebtors.length;

  // ==========================================
  // RENDER: CODEBAR SECTION (اليمين)
  // Continuous scanning, clean, unobstructed!
  // ==========================================
  const renderCodebarSection = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {/* Restoring dismissed groups button (only visible if any are dismissed) */}
      {isMounted && dismissedGroupIds.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={handleRestoreDismissedGroups}
            className="m3-btn-text"
            style={{
              fontSize: '0.72rem',
              fontWeight: 800,
              padding: '2px 8px',
              borderRadius: '4px',
              backgroundColor: '#eff6ff',
              border: '1px dashed #93c5fd',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              color: '#1d4ed8'
            }}
            title="إعادة إظهار جميع الأفواج التي تم حذفها اليوم في المحطة"
          >
            <RotateCcw size={12} />
            <span>إعادة إظهار الأفواج المحذوفة ({dismissedGroupIds.length})</span>
          </button>
        </div>
      )}
      {/* Active Group Cards Container */}
      <div
        style={{
          backgroundColor: 'var(--md-sys-color-surface-container)',
          padding: '8px',
          borderRadius: 'var(--md-shape-md)',
          border: '1px solid var(--md-sys-color-outline-variant)'
        }}
      >
        {activeGroups.length > 0 ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: activeGroups.length > 1 ? 'repeat(auto-fit, minmax(230px, 1fr))' : '1fr',
              gap: '8px'
            }}
          >
            {activeGroups.map((ag, idx) => {
              const gSheet = data.groupData[ag.groupId];
              const gStats = getGroupStats(ag.groupId, ag.sessionIndex);
              const isCoveringToday = coveringGroupIds.includes(ag.groupId);

              return (
                <div
                  key={`${ag.groupId}-${idx}`}
                  style={{
                    backgroundColor: isCoveringToday ? '#fffbeb' : 'var(--md-sys-color-surface)',
                    borderRadius: '8px',
                    border: isCoveringToday ? '2px solid #f59e0b' : '1px solid var(--md-sys-color-outline-variant)',
                    padding: '8px 10px',
                    boxShadow: isCoveringToday ? '0 2px 8px rgba(245, 158, 11, 0.15)' : '0 1px 3px rgba(0,0,0,0.03)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '6px',
                    position: 'relative'
                  }}
                >
                  {isCoveringToday && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: '#fef3c7',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        marginBottom: '2px'
                      }}
                    >
                      <span
                        style={{
                          fontSize: '0.68rem',
                          fontWeight: 900,
                          color: '#b45309',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px'
                        }}
                      >
                        ⭐ فوج تعويض لهذا اليوم 🔄
                      </span>
                      <button
                        type="button"
                        onClick={() => setCoveringGroupIds((prev) => prev.filter((id) => id !== ag.groupId))}
                        className="m3-btn-text"
                        style={{ fontSize: '0.65rem', color: '#b45309', padding: '0 4px', fontWeight: 800 }}
                        title="إلغاء وسم التعويض عن هذا الفوج"
                      >
                        إلغاء التعويض ✕
                      </button>
                    </div>
                  )}

                  {/* Card Header */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                      <span
                        style={{
                          width: '20px',
                          height: '20px',
                          borderRadius: '50%',
                          backgroundColor: isCoveringToday ? '#f59e0b' : 'var(--md-sys-color-primary)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.7rem',
                          fontWeight: 900,
                          flexShrink: 0
                        }}
                      >
                        {idx + 1}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div
                          role="link"
                          tabIndex={0}
                          onClick={() => openGroupAttendance(ag.groupId)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') openGroupAttendance(ag.groupId);
                          }}
                          title={`فتح كشف حضور فوج ${ag.groupId}`}
                          style={{
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            color: 'var(--md-sys-color-primary)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            textUnderlineOffset: '3px'
                          }}
                        >
                          فوج {ag.groupId} ({gSheet?.subject || ''})
                        </div>
                        <div
                          style={{
                            fontSize: '0.68rem',
                            color: 'var(--md-sys-color-on-surface-variant)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }}
                        >
                          الأستاذ: {gSheet?.teacherName || '—'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRequestRemoveActiveGroup(idx)}
                      className="m3-btn-text"
                      style={{
                        color: '#dc2626',
                        borderRadius: '50%',
                        width: '22px',
                        height: '22px',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      title="إزالة هذا الفوج من المحطة"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  {/* Card Selectors */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '6px' }}>
                    <div>
                      <span style={{ fontSize: '0.66rem', fontWeight: 700, color: 'var(--md-sys-color-on-surface-variant)', display: 'block' }}>
                        الفوج:
                      </span>
                      <CompactGroupSearchSelect
                        selectedGroupId={ag.groupId}
                        onSelectGroup={(newGid) => handleUpdateActiveGroup(idx, newGid)}
                        groups={data.groups}
                        groupData={data.groupData}
                      />
                    </div>

                    <div>
                      <span style={{ fontSize: '0.66rem', fontWeight: 700, color: 'var(--md-sys-color-on-surface-variant)', display: 'block' }}>
                        الحصة:
                      </span>
                      <select
                        value={ag.sessionIndex}
                        onChange={(e) => handleUpdateActiveSession(idx, Number(e.target.value))}
                        className="m3-input"
                        style={{ padding: '3px 6px', fontSize: '0.76rem', fontWeight: 700, width: '100%', height: '28px' }}
                      >
                        {Array.from({ length: gSheet?.sessionCount || 4 }).map((_, sIdx) => {
                          const sDate = gSheet?.sessionDates?.[sIdx] ? formatToYYYYMMDD(gSheet.sessionDates[sIdx]) : '';
                          return (
                            <option key={sIdx} value={sIdx}>
                              الحصة {sIdx + 1}{sDate ? ` (${sDate})` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderTop: '1px dashed var(--md-sys-color-outline-variant)',
                      paddingTop: '5px',
                      gap: '4px',
                      flexWrap: 'wrap'
                    }}
                  >
                    {/* Action buttons (End Session, + Student, Manual Attendance, Covering) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEndSessionTarget({ groupId: ag.groupId, sessionIndex: ag.sessionIndex });
                          setShowEndSessionConfirm(true);
                        }}
                        className="m3-btn m3-btn-sm"
                        style={{
                          backgroundColor: '#fee2e2',
                          color: '#b91c1c',
                          border: '1px solid #fca5a5',
                          fontWeight: 800,
                          fontSize: '0.68rem',
                          padding: '2px 6px',
                          borderRadius: '5px',
                          height: '24px'
                        }}
                        title="إنهاء الحصة وتثبيت الغياب لمن لم يحضر"
                      >
                        إنهاء الحصة (A)
                      </button>

                      <button
                        type="button"
                        onClick={() => setQuickAddStudentGroupId(ag.groupId)}
                        className="m3-btn m3-btn-sm"
                        style={{
                          backgroundColor: '#e0f2fe',
                          color: '#0369a1',
                          border: '1px solid #bae6fd',
                          fontWeight: 800,
                          fontSize: '0.68rem',
                          padding: '2px 6px',
                          borderRadius: '5px',
                          height: '24px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          cursor: 'pointer'
                        }}
                        title={`إضافة تلميذ جديد لفوج ${ag.groupId} مباشرة`}
                      >
                        <UserPlus size={11} />
                        <span>+ تلميذ</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setManualAttendanceSearch('');
                          setManualAttendanceFilter('all');
                          setManualSearchCenterWide(false);
                          setManualAttendanceToast(null);
                          setQuickManualAttendanceTarget({ groupId: ag.groupId, sessionIndex: ag.sessionIndex });
                        }}
                        className="m3-btn m3-btn-sm"
                        style={{
                          backgroundColor: '#ecfdf5',
                          color: '#047857',
                          border: '1px solid #a7f3d0',
                          fontWeight: 800,
                          fontSize: '0.68rem',
                          padding: '2px 6px',
                          borderRadius: '5px',
                          height: '24px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          cursor: 'pointer'
                        }}
                        title={`تسجيل حضور يدوي لتلميذ بدون بطاقة بالاسم في فوج ${ag.groupId}`}
                      >
                        <UserCheck size={11} />
                        <span>تحضير يدوي</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setQuickCoveringSearchQuery('');
                          setQuickCoveringPayAmount('');
                          setQuickCoveringToast(null);
                          setQuickCoveringTarget({ groupId: ag.groupId, sessionIndex: ag.sessionIndex });
                        }}
                        className="m3-btn m3-btn-sm"
                        style={{
                          backgroundColor: '#fef3c7',
                          color: '#b45309',
                          border: '1px solid #fde68a',
                          fontWeight: 800,
                          fontSize: '0.68rem',
                          padding: '2px 6px',
                          borderRadius: '5px',
                          height: '24px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          cursor: 'pointer'
                        }}
                        title={`تسجيل حصة تعويض لتلميذ من فوج آخر في فوج ${ag.groupId}`}
                      >
                        <ArrowLeftRight size={11} />
                        <span>تعويض</span>
                      </button>
                    </div>

                    {/* Attendance count indicators */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          padding: '1px 5px',
                          borderRadius: '4px',
                          backgroundColor: '#f0fdf4',
                          border: '1px solid #bbf7d0',
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          color: '#166534'
                        }}
                      >
                        حاضر: {gStats.present}/{gStats.total}
                      </span>
                      {gStats.absent > 0 && (
                        <span
                          style={{
                            display: 'inline-flex',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            backgroundColor: '#fee2e2',
                            border: '1px solid #fca5a5',
                            fontSize: '0.66rem',
                            fontWeight: 800,
                            color: '#b91c1c'
                          }}
                        >
                          غائب: {gStats.absent}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Quick Add Another Group Card in Grid */}
            <button
              type="button"
              onClick={() => {
                const existingGids = new Set(activeGroups.map((g) => g.groupId));
                const available =
                  data.groups.find((g) => !existingGids.has(g.id) && isGroupToday(g, data.groupData[g.id])) ||
                  data.groups.find((g) => !existingGids.has(g.id)) ||
                  data.groups[0];
                const gid = available?.id || '';
                setStationSelectedGid(gid);
                const gSheet = data.groupData[gid];
                setStationSelectedSessionIdx(gSheet ? getDefaultSessionIndex(gSheet, new Date()) : 0);
                setStationIsCovering(false);
                setStationCoverDate(getTodayInputDate());
                setShowAddStationGroupModal(true);
              }}
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                borderRadius: '8px',
                border: '2px dashed var(--md-sys-color-outline-variant)',
                padding: '12px 10px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                cursor: 'pointer',
                color: 'var(--md-sys-color-primary)',
                fontWeight: 800,
                fontSize: '0.78rem',
                minHeight: '88px',
                transition: 'all 0.15s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'var(--md-sys-color-primary)';
                e.currentTarget.style.backgroundColor = 'var(--md-sys-color-primary-container)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--md-sys-color-outline-variant)';
                e.currentTarget.style.backgroundColor = 'var(--md-sys-color-surface-container-lowest)';
              }}
              title="إضافة وتفعيل فوج آخر في محطة المسح"
            >
              <Plus size={20} />
              <span>+ إضافة فوج للمحطة</span>
            </button>
          </div>
        ) : (
          <div
            style={{
              backgroundColor: '#fff7ed',
              border: '1.5px dashed #fdba74',
              borderRadius: '8px',
              padding: '12px',
              textAlign: 'center'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', color: '#ea580c', fontWeight: 800, fontSize: '0.86rem', marginBottom: '8px' }}>
              <Clock size={16} />
              <span>لا يوجد أي فوج دراسي في هذا الوقت</span>
            </div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  const firstGid = data.groups[0]?.id || '';
                  setNewCoverGroupId(firstGid);
                  setNewCoverGroupSessionIdx(getCoveringDefaultSessionIndex(data.groupData[firstGid]));
                  setNewCoverDate(getTodayInputDate());
                  setShowAddCoverGroupModal(true);
                }}
                className="m3-btn m3-btn-sm"
                style={{ backgroundColor: '#f59e0b', color: '#fff', fontSize: '0.72rem', fontWeight: 800 }}
              >
                + إضافة فوج تعويض لهذا اليوم 🔄
              </button>
              <button
                type="button"
                onClick={() => handleAddActiveGroup()}
                className="m3-btn m3-btn-outlined m3-btn-sm"
                style={{ fontSize: '0.72rem', fontWeight: 700 }}
              >
                + تفعيل فوج يدوياً
              </button>
              <button
                type="button"
                onClick={() => setIsAddGroupModalOpen(true)}
                className="m3-btn m3-btn-sm"
                style={{ backgroundColor: '#15803d', color: '#fff', fontSize: '0.72rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <FolderPlus size={13} />
                <span>+ إنشاء فوج جديد بالمركز</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Session Counter Banner */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '6px',
          textAlign: 'center'
        }}
      >
        <div style={{ backgroundColor: '#dcfce7', color: '#15803d', padding: '4px 6px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 700 }}>حاضر (P):</span>
          <span style={{ fontSize: '0.94rem', fontWeight: 900 }}>{sessionStats.present}</span>
        </div>
        <div style={{ backgroundColor: '#fef3c7', color: '#b45309', padding: '4px 6px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 700 }}>تعويض (M/C):</span>
          <span style={{ fontSize: '0.94rem', fontWeight: 900 }}>{sessionStats.makeup}</span>
        </div>
        <div style={{ backgroundColor: '#fee2e2', color: '#b91c1c', padding: '4px 6px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 700 }}>غائب (A):</span>
          <span style={{ fontSize: '0.94rem', fontWeight: 900 }}>{sessionStats.absent}</span>
        </div>
        <div style={{ backgroundColor: 'var(--md-sys-color-surface-container)', color: 'var(--md-sys-color-on-surface)', padding: '4px 6px', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 700 }}>لم يمسح:</span>
          <span style={{ fontSize: '0.94rem', fontWeight: 900 }}>{sessionStats.unmarked}</span>
        </div>
      </div>

      {/* Barcode Scanner Box Area */}
      <form onSubmit={handleBarcodeSubmit}>
        <div
          style={{
            border: '2px dashed var(--md-sys-color-primary)',
            borderRadius: 'var(--md-shape-md)',
            padding: '10px 14px',
            textAlign: 'center',
            backgroundColor: 'var(--md-sys-color-primary-container)',
            position: 'relative'
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <Scan size={20} color="var(--md-sys-color-primary)" className="animate-pulse" />
              <span style={{ fontWeight: 900, fontSize: '0.9rem', color: 'var(--md-sys-color-on-primary-container)' }}>
                وجّه قارئ الباركود نحو بطاقة التلميذ
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: 'rgba(21, 128, 61, 0.12)', color: '#15803d', padding: '1px 7px', borderRadius: '8px', fontSize: '0.66rem', fontWeight: 800 }}>
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#22c55e' }} className="animate-pulse" />
                <span>الماسح يعمل في الخلفية ⚡</span>
              </span>
              <button
                type="button"
                onClick={() => setFastScanMode((prev) => !prev)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  border: '1px solid',
                  cursor: 'pointer',
                  backgroundColor: fastScanMode ? '#16a34a' : 'rgba(0,0,0,0.04)',
                  borderColor: fastScanMode ? '#15803d' : 'var(--md-sys-color-outline-variant)',
                  color: fastScanMode ? '#ffffff' : 'var(--md-sys-color-on-surface-variant)'
                }}
              >
                <Sparkles size={11} />
                <span>مسح متواصل: {fastScanMode ? 'مفعّل ⚡' : 'معطل'}</span>
              </button>
            </div>

            <div style={{ display: 'flex', gap: '6px', width: '100%', maxWidth: '380px' }}>
              <input
                ref={scannerInputRef}
                type="text"
                value={barcodeInput}
                onChange={(e) => {
                  const val = normalizeScannedBarcode(e.target.value);
                  setBarcodeInput(val);
                  if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
                  if (val.trim().length >= 1) {
                    scanTimeoutRef.current = setTimeout(() => {
                      handleBarcodeSubmit(undefined, val);
                    }, 350);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (scanTimeoutRef.current) {
                      clearTimeout(scanTimeoutRef.current);
                      scanTimeoutRef.current = null;
                    }
                    const val = (e.currentTarget.value || barcodeInput || '').trim();
                    const cleanVal = normalizeScannedBarcode(val) || val;
                    handleBarcodeSubmit(undefined, cleanVal);
                  }
                }}
                placeholder="امسح البطاقة أو اكتب الرمز هنا..."
                className="m3-input"
                style={{
                  textAlign: 'center',
                  fontSize: '0.86rem',
                  fontWeight: 800,
                  padding: '5px 10px',
                  height: '34px',
                  backgroundColor: '#fff',
                  borderColor: 'var(--md-sys-color-primary)'
                }}
              />
              <button type="submit" className="m3-btn m3-btn-primary" style={{ fontWeight: 800, padding: '4px 14px', fontSize: '0.82rem', height: '34px' }}>
                تأكيد
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Short Toast Banner on Right */}
      {flashSuccess && (
        <div
          style={{
            backgroundColor: flashSuccess.isWarning ? '#fff7ed' : '#dcfce7',
            border: flashSuccess.isWarning ? '1.5px solid #fdba74' : '1.5px solid #86efac',
            borderRadius: 'var(--md-shape-md)',
            padding: '8px 12px',
            textAlign: 'center',
            animation: 'fadeIn 0.2s ease'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
            {flashSuccess.isWarning ? (
              <AlertTriangle size={18} color="#c2410c" />
            ) : (
              <CheckCircle2 size={18} color="#15803d" />
            )}
            <span style={{ fontWeight: 900, fontSize: '0.94rem', color: flashSuccess.isWarning ? '#c2410c' : '#15803d' }}>
              {flashSuccess.name}
            </span>
            <span style={{ fontWeight: 800, fontSize: '0.82rem', color: flashSuccess.isWarning ? '#9a3412' : '#166534' }}>
              — {flashSuccess.statusText}
            </span>
          </div>
          {flashSuccess.details && (
            <div style={{ fontSize: '0.74rem', color: flashSuccess.isWarning ? '#7c2d12' : '#14532d', marginTop: '2px' }}>
              {flashSuccess.details}
            </div>
          )}
        </div>
      )}

      {/* Live Recent Scans History Card (Right side) */}
      <div
        style={{
          border: '1px solid var(--md-sys-color-outline-variant)',
          borderRadius: 'var(--md-shape-md)',
          backgroundColor: 'var(--md-sys-color-surface)',
          padding: '10px 12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ListOrdered size={15} color="var(--md-sys-color-primary)" />
            <span style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)' }}>
              سجل المسح المباشر (آخر العمليات في هذه الجلسة):
            </span>
          </div>
          {recentScans.length > 0 && (
            <button
              onClick={() => setRecentScans([])}
              className="m3-btn-text"
              style={{ fontSize: '0.68rem', color: 'var(--md-sys-color-outline)' }}
            >
              مسح السجل
            </button>
          )}
        </div>

        {recentScans.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '200px', overflowY: 'auto' }}>
            {recentScans.map((scan) => (
              <div
                key={scan.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '5px 8px',
                  borderRadius: '5px',
                  backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                  border: '1px solid var(--md-sys-color-outline-variant)',
                  fontSize: '0.76rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '0.68rem', color: 'var(--md-sys-color-outline)', fontWeight: 600 }}>
                    {scan.time}
                  </span>
                  <strong style={{ color: 'var(--md-sys-color-on-surface)' }}>{scan.studentName}</strong>
                  <span style={{ color: 'var(--md-sys-color-on-surface-variant)', fontSize: '0.7rem' }}>
                    ({scan.groupId} • ح{scan.sessionIndex + 1})
                  </span>
                </div>

                <div>
                  {scan.status === 'P' && (
                    <span style={{ backgroundColor: '#dcfce7', color: '#15803d', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, fontSize: '0.68rem' }}>
                      حاضر ✓
                    </span>
                  )}
                  {(scan.status === 'M' || scan.status === 'C') && (
                    <span style={{ backgroundColor: '#fef3c7', color: '#b45309', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, fontSize: '0.68rem' }}>
                      تعويض 🔄
                    </span>
                  )}
                  {scan.status === 'DEBT' && (
                    <span style={{ backgroundColor: '#fee2e2', color: '#b91c1c', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, fontSize: '0.68rem' }}>
                      مدين ({scan.debt?.toLocaleString()} دج) ⚠️
                    </span>
                  )}
                  {scan.status === 'COVER_REQ' && (
                    <span style={{ backgroundColor: '#eff6ff', color: '#1d4ed8', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, fontSize: '0.68rem' }}>
                      طلب تعويض 👈
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  // ==========================================
  // RENDER: OPERATIONS & LIVE ACTION QUEUE (اليسار)
  // All notifications (covering requests, unpaid waiting list) appear here!
  // ==========================================
  const renderOperationsPanel = () => {
    const paySearchResults = searchStudentsAcrossCenter(paySearchQuery);
    const changeSearchResults = searchStudentsAcrossCenter(changeSearchQuery);
    const coverSearchResults = searchStudentsAcrossCenter(coverSearchQuery);

    return (
      <div
        style={{
          backgroundColor: 'var(--md-sys-color-surface)',
          borderRadius: 'var(--md-shape-lg)',
          border: '1px solid var(--md-sys-color-outline-variant)',
          boxShadow: '0 2px 12px rgba(0,0,0,0.05)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* ========================================================================= */}
        {/* GLOBAL ALL-SUBJECTS PAYMENT BUTTON (COMPLETELY OUTSIDE & ABOVE INDIVIDUAL SUBJECT CONTAINERS) */}
        {/* ========================================================================= */}
        <div
          style={{
            padding: '10px 14px',
            background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
            borderBottom: '1.5px solid #075985',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            boxShadow: '0 2px 6px rgba(2, 132, 199, 0.2)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#fff' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255, 255, 255, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <CreditCard size={18} color="#fff" />
            </div>
            <div>
              <div style={{ fontSize: '0.86rem', fontWeight: 900, color: '#fff' }}>
                تسديد شامل لجميع المواد (All Subjects)
              </div>
              <div style={{ fontSize: '0.7rem', color: '#e0f2fe' }}>
                استرجاع وعرض جميع ديون التلميذ غير المسددة عبر النظام بالكامل وتسديدها معاً
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const activeStudent = pendingDebtors.length > 0 ? {
                name: pendingDebtors[0].student.name,
                barcode: pendingDebtors[0].student.barcode,
                phone: pendingDebtors[0].student.phone
              } : undefined;

              setMultiPaymentModalConfig({
                isOpen: true,
                student: activeStudent,
                subjectFilter: undefined // All subjects across entire platform!
              });
            }}
            className="m3-btn"
            style={{
              backgroundColor: '#fff',
              color: '#0369a1',
              fontWeight: 900,
              fontSize: '0.76rem',
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 2px 4px rgba(0, 0, 0, 0.1)',
              flexShrink: 0
            }}
            title="تسديد ديون التلميذ لجميع المواد والأفواج معاً واستخراج وصل موحد"
          >
            <Layers size={14} />
            <span>تسديد جميع المواد ↗</span>
          </button>
        </div>

        {/* Tabs Bar */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1.2fr 1fr 1fr 1fr 1fr',
            backgroundColor: 'var(--md-sys-color-surface-container-low)',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)'
          }}
        >
          {/* TAB 1: Live Queue */}
          <button
            type="button"
            onClick={() => setLeftTab('queue')}
            style={{
              padding: '9px 2px',
              fontSize: '0.74rem',
              fontWeight: 800,
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              backgroundColor: leftTab === 'queue' ? 'var(--md-sys-color-surface)' : 'transparent',
              color: leftTab === 'queue' ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
              borderBottom: leftTab === 'queue' ? '3px solid var(--md-sys-color-primary)' : '3px solid transparent'
            }}
          >
            <Bell size={13} />
            <span>قائمة الإجراءات</span>
            {totalQueueCount > 0 && (
              <span
                style={{
                  backgroundColor: '#b91c1c',
                  color: '#fff',
                  borderRadius: '50%',
                  width: '18px',
                  height: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '0.65rem',
                  fontWeight: 900
                }}
              >
                {totalQueueCount}
              </span>
            )}
          </button>

          {/* TAB 2: Add Student */}
          <button
            type="button"
            onClick={() => setLeftTab('add')}
            style={{
              padding: '9px 2px',
              fontSize: '0.74rem',
              fontWeight: 800,
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              backgroundColor: leftTab === 'add' ? 'var(--md-sys-color-surface)' : 'transparent',
              color: leftTab === 'add' ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
              borderBottom: leftTab === 'add' ? '3px solid var(--md-sys-color-primary)' : '3px solid transparent'
            }}
          >
            <UserPlus size={13} />
            <span>إضافة تلميذ</span>
          </button>

          {/* TAB 3: Pay Student */}
          <button
            type="button"
            onClick={() => setLeftTab('pay')}
            style={{
              padding: '9px 2px',
              fontSize: '0.74rem',
              fontWeight: 800,
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              backgroundColor: leftTab === 'pay' ? 'var(--md-sys-color-surface)' : 'transparent',
              color: leftTab === 'pay' ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
              borderBottom: leftTab === 'pay' ? '3px solid var(--md-sys-color-primary)' : '3px solid transparent'
            }}
          >
            <CreditCard size={13} />
            <span>تسديد مستحقات</span>
          </button>

          {/* TAB 4: Change Student */}
          <button
            type="button"
            onClick={() => setLeftTab('change')}
            style={{
              padding: '9px 2px',
              fontSize: '0.74rem',
              fontWeight: 800,
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              backgroundColor: leftTab === 'change' ? 'var(--md-sys-color-surface)' : 'transparent',
              color: leftTab === 'change' ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
              borderBottom: leftTab === 'change' ? '3px solid var(--md-sys-color-primary)' : '3px solid transparent'
            }}
          >
            <ArrowLeftRight size={13} />
            <span>نقل تلميذ</span>
          </button>

          {/* TAB 5: Covering */}
          <button
            type="button"
            onClick={() => setLeftTab('cover')}
            style={{
              padding: '9px 2px',
              fontSize: '0.74rem',
              fontWeight: 800,
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              backgroundColor: leftTab === 'cover' ? 'var(--md-sys-color-surface)' : 'transparent',
              color: leftTab === 'cover' ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
              borderBottom: leftTab === 'cover' ? '3px solid var(--md-sys-color-primary)' : '3px solid transparent'
            }}
          >
            <CalendarCheck size={13} />
            <span>تسجيل تعويض</span>
          </button>
        </div>

        {/* Tab Body */}
        <div style={{ padding: '14px', minHeight: '380px', display: 'flex', flexDirection: 'column' }}>
          {/* ========================================================================= */}
          {/* TAB 1: LIVE NOTIFICATION & ACTION QUEUE                                   */}
          {/* ========================================================================= */}
          {leftTab === 'queue' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* SECTION A: SCANNER COVERING & TRANSFER REQUEST CARD (COMPACT) */}
              {pendingCoverRequests.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#b45309' }}>
                    <AlertTriangle size={16} />
                    <span style={{ fontSize: '0.84rem', fontWeight: 800 }}>
                      طلبات التعويض والتحويل ({pendingCoverRequests.length}):
                    </span>
                  </div>

                  {pendingCoverRequests.map((req) => {
                    const match = req.coveringMatch;
                    const targetGroup = data.groupData[req.targetActiveGroupId];
                    const targetSubj = targetGroup?.subject || '';
                    const canCover = match ? match.canCover : true;
                    const isNewStudent = match?.isNewStudent;
                    const hasError = match && !match.canCover && !match.isNewStudent;

                    return (
                      <div
                        key={req.id}
                        style={{
                          backgroundColor: hasError ? '#fef2f2' : '#fffbeb',
                          border: `1.5px solid ${hasError ? '#f87171' : canCover ? '#f59e0b' : '#3b82f6'}`,
                          borderRadius: '8px',
                          padding: '10px 12px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          boxShadow: '0 2px 6px rgba(0, 0, 0, 0.06)'
                        }}
                      >
                        {/* Header: Name, Subject, Group Info */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '0.94rem', color: '#1e293b' }}>
                              {req.student.name}
                            </strong>
                            <span style={{ fontSize: '0.72rem', color: '#0f766e', backgroundColor: '#ccfbf1', padding: '1px 6px', borderRadius: '4px', fontWeight: 800 }}>
                              {targetSubj}
                            </span>
                            <span style={{ fontSize: '0.72rem', color: '#78350f', backgroundColor: '#fde68a', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                              الأصل: {match?.matchedGroup?.groupId || req.homeGroupId}
                            </span>
                            {activeGroups.length > 1 ? (
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ fontSize: '0.72rem', color: '#4338ca', fontWeight: 800 }}>
                                  ➔ يحضر في:
                                </span>
                                <select
                                  value={req.targetActiveGroupId}
                                  onChange={(e) => handleChangeRequestTargetGroup(req.id, e.target.value)}
                                  style={{
                                    fontSize: '0.74rem',
                                    fontWeight: 800,
                                    padding: '1px 6px',
                                    height: '24px',
                                    borderRadius: '5px',
                                    border: '1.5px solid #6366f1',
                                    backgroundColor: '#ffffff',
                                    color: '#4338ca',
                                    cursor: 'pointer'
                                  }}
                                  title="تغيير الفوج النشط المستهدف لهذا التلميذ على الشاشة"
                                >
                                  {activeGroups.map((ag) => {
                                    const g = data.groupData[ag.groupId];
                                    return (
                                      <option key={ag.groupId} value={ag.groupId}>
                                        فوج {ag.groupId} ({g?.subject || ''}) - ح {ag.sessionIndex + 1}
                                      </option>
                                    );
                                  })}
                                </select>
                              </div>
                            ) : (
                              <span style={{ fontSize: '0.72rem', color: '#4338ca', fontWeight: 700 }}>
                                ➔ يحضر في: {req.targetActiveGroupId} (ح {req.sessionIdx + 1})
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Match Status Explanation Message */}
                        {match && (
                          <div
                            style={{
                              fontSize: '0.76rem',
                              fontWeight: 700,
                              padding: '5px 8px',
                              borderRadius: '4px',
                              backgroundColor: hasError ? '#fee2e2' : canCover ? '#fef3c7' : '#e0f2fe',
                              color: hasError ? '#b91c1c' : canCover ? '#92400e' : '#0369a1',
                              border: `1px solid ${hasError ? '#fca5a5' : canCover ? '#fde68a' : '#bae6fd'}`
                            }}
                          >
                            {match.message}
                          </div>
                        )}

                        {/* Action Buttons */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          {canCover && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmActionModal({
                                  type: 'cover',
                                  req,
                                  selectedTargetGroupId: req.targetActiveGroupId,
                                  selectedSourceGroupId: match?.matchedGroup?.groupId || req.homeGroupId || req.studentEnrolledGroups[0]
                                })
                              }
                              className="m3-btn m3-btn-sm"
                              style={{
                                backgroundColor: '#d97706',
                                color: '#ffffff',
                                fontSize: '0.76rem',
                                padding: '3px 10px',
                                height: '28px',
                                fontWeight: 800,
                                borderRadius: '6px'
                              }}
                              title="تسجيل كحصة تعويض في الفوج الأصلي"
                            >
                              🔄 تسجيل تعويض
                            </button>
                          )}

                          {isNewStudent && (
                            <button
                              type="button"
                              onClick={() => handleAcceptNewStudentCover(req)}
                              className="m3-btn m3-btn-sm"
                              style={{
                                backgroundColor: '#059669',
                                color: '#ffffff',
                                fontSize: '0.76rem',
                                padding: '3px 10px',
                                height: '28px',
                                fontWeight: 800,
                                borderRadius: '6px'
                              }}
                              title="تسجيل كتلميذ جديد (N) في هذا الفوج"
                            >
                              ➕ تسجيل كجديد (N)
                            </button>
                          )}

                          {/* Always Show Change Student Group option */}
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmActionModal({
                                type: 'transfer',
                                req,
                                selectedTargetGroupId: req.targetActiveGroupId,
                                selectedSourceGroupId: match?.matchedGroup?.groupId || req.homeGroupId || req.studentEnrolledGroups[0]
                              })
                            }
                            className="m3-btn m3-btn-sm"
                            style={{
                              backgroundColor: '#4f46e5',
                              color: '#ffffff',
                              fontSize: '0.76rem',
                              padding: '3px 10px',
                              height: '28px',
                              fontWeight: 800,
                              borderRadius: '6px'
                            }}
                            title="نقل التلميذ نهائياً لهذا الفوج (CH في القديم / N في الجديد)"
                          >
                            🔀 نقل دائم (CH/N)
                          </button>

                          {/* Cancel Button */}
                          <button
                            type="button"
                            onClick={() => handleCancelCoverRequest(req.id)}
                            className="m3-btn m3-btn-sm"
                            style={{
                              backgroundColor: '#ffffff',
                              color: '#64748b',
                              border: '1px solid #cbd5e1',
                              fontSize: '0.74rem',
                              padding: '3px 8px',
                              height: '28px',
                              fontWeight: 700,
                              borderRadius: '6px'
                            }}
                            title="إلغاء الطلب وعدم احتساب الحضور"
                          >
                            ✕ إلغاء
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* SECTION B: UNPAID / DEBTORS WAITING LIST (COMPACT) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <CreditCard size={16} color="var(--md-sys-color-primary)" />
                    <span style={{ fontSize: '0.84rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)' }}>
                      قائمة غير المسددين ({pendingDebtors.length}):
                    </span>
                  </div>
                  {pendingDebtors.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingDebtors([]);
                        setDebtorCustomAmounts({});
                      }}
                      className="m3-btn-text"
                      style={{ fontSize: '0.68rem', color: '#b91c1c' }}
                    >
                      تفريغ القائمة
                    </button>
                  )}
                </div>

                {pendingDebtors.length === 0 && pendingCoverRequests.length === 0 ? (
                  <div
                    style={{
                      border: '1.5px dashed var(--md-sys-color-outline-variant)',
                      borderRadius: '8px',
                      padding: '24px 16px',
                      textAlign: 'center',
                      color: 'var(--md-sys-color-outline)'
                    }}
                  >
                    <CheckCheck size={28} color="#059669" style={{ margin: '0 auto 6px' }} />
                    <div style={{ fontWeight: 800, fontSize: '0.88rem', color: '#065f46' }}>
                      لا توجد طلبات تعويض أو ديون معلقة حالياً
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)', marginTop: '4px' }}>
                      عند مسح بطاقة تلميذ غير مسدد أو تلميذ من فوج آخر، سيظهر هنا فوراً لاتخاذ الإجراء المناسب.
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {pendingDebtors.map((debtor, idx) => {
                      const debtInfo = getStudentAccumulatedDebtInfo(debtor.student, debtor.groupId);
                      const subjectDebt = debtInfo.sameSubjectDebt > 0 ? debtInfo.sameSubjectDebt : debtor.debt;
                      const rawAmt = debtorCustomAmounts[debtor.id];
                      const currentValStr = rawAmt !== undefined ? rawAmt : String(subjectDebt);
                      const enteredAmount = rawAmt !== undefined ? (Number(rawAmt) || 0) : subjectDebt;
                      const isPartial = enteredAmount > 0 && enteredAmount < subjectDebt;
                      const remainingDebt = Math.max(0, subjectDebt - enteredAmount);
                      const halfDebt = Math.round(subjectDebt / 2);

                      const handleOpenPaymentModal = () => {
                        setMultiPaymentModalConfig({
                          isOpen: true,
                          student: {
                            name: debtor.student.name,
                            barcode: debtor.student.barcode,
                            phone: debtor.student.phone
                          },
                          subjectFilter: debtInfo.currentSubject
                        });
                      };

                      return (
                        <div
                          key={debtor.id}
                          style={{
                            backgroundColor: '#fef2f2',
                            border: '1px solid #fecaca',
                            borderRadius: '8px',
                            padding: '8px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            boxShadow: '0 1px 3px rgba(239, 68, 68, 0.08)'
                          }}
                        >
                          {/* Row 1: Student info and required amount / remaining debt */}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  width: '20px',
                                  height: '20px',
                                  borderRadius: '50%',
                                  backgroundColor: '#b91c1c',
                                  color: '#fff',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: '0.68rem',
                                  fontWeight: 900
                                }}
                              >
                                {idx + 1}
                              </span>
                              <strong style={{ fontSize: '0.92rem', color: '#7f1d1d' }}>
                                {debtor.student.name}
                              </strong>
                              {/* ONLY THIS SUBJECT ACCUMULATED DEBT */}
                              <span style={{ fontSize: '0.74rem', color: '#991b1b', backgroundColor: '#fee2e2', padding: '2px 8px', borderRadius: '4px', fontWeight: 800 }}>
                                المبلغ المطلوب ({debtInfo.currentSubject || 'هذه المادة'}): {subjectDebt.toLocaleString()} دج
                                {debtInfo.sameSubjectGroupsCount > 1 ? ` (${debtInfo.sameSubjectGroupsCount} أفواج متراكمة)` : ''}
                              </span>

                              {/* OTHER SUBJECTS BADGE IF PRESENT */}
                              {debtInfo.otherSubjectsDebt > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMultiPaymentModalConfig({
                                      isOpen: true,
                                      student: {
                                        name: debtor.student.name,
                                        barcode: debtor.student.barcode,
                                        phone: debtor.student.phone
                                      },
                                      subjectFilter: undefined // All subjects!
                                    });
                                  }}
                                  style={{
                                    fontSize: '0.7rem',
                                    color: '#0369a1',
                                    backgroundColor: '#e0f2fe',
                                    border: '1px solid #bae6fd',
                                    padding: '2px 8px',
                                    borderRadius: '4px',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px'
                                  }}
                                  title="عرض وتسديد جميع ديون المواد الأخرى للتلميذ"
                                >
                                  <Layers size={11} />
                                  <span>+ مواد أخرى: {debtInfo.otherSubjectsDebt.toLocaleString()} دج (All Subjects ↗)</span>
                                </button>
                              )}
                            </div>

                            {/* Badge if paying partial */}
                            {isPartial && (
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  color: '#b45309',
                                  backgroundColor: '#fef3c7',
                                  border: '1px solid #fde68a',
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  fontWeight: 800
                                }}
                              >
                                متبقي كدين: {remainingDebt.toLocaleString()} دج
                              </span>
                            )}
                          </div>

                          {/* Row 2: Amount input + Quick Presets + Action Buttons */}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                            {/* Amount Input & Shortcuts */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                              {/* Custom Amount Field */}
                              <div
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  backgroundColor: '#fff',
                                  border: '1.5px solid #16a34a',
                                  borderRadius: '6px',
                                  padding: '1px 6px',
                                  height: '28px'
                                }}
                              >
                                <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#15803d', marginLeft: '4px' }}>
                                  المبلغ:
                                </span>
                                <input
                                  type="number"
                                  min="1"
                                  step="100"
                                  value={currentValStr}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setDebtorCustomAmounts((prev) => ({ ...prev, [debtor.id]: val }));
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleOpenPaymentModal();
                                    }
                                  }}
                                  placeholder={String(subjectDebt)}
                                  style={{
                                    width: '74px',
                                    fontSize: '0.86rem',
                                    fontWeight: 900,
                                    color: '#15803d',
                                    border: 'none',
                                    outline: 'none',
                                    background: 'transparent',
                                    textAlign: 'center',
                                    direction: 'ltr'
                                  }}
                                  title="أدخل المبلغ واضغط Enter أو زر تسديد لفتح نافذة خيارات السداد"
                                />
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748b' }}>دج</span>
                              </div>

                              {/* Shortcut: Half (50%) */}
                              <button
                                type="button"
                                onClick={() =>
                                  setDebtorCustomAmounts((prev) => ({
                                    ...prev,
                                    [debtor.id]: String(halfDebt)
                                  }))
                                }
                                className="m3-btn m3-btn-sm"
                                style={{
                                  backgroundColor: '#fff',
                                  color: '#0369a1',
                                  border: '1px solid #bae6fd',
                                  fontSize: '0.7rem',
                                  padding: '2px 6px',
                                  height: '28px',
                                  fontWeight: 800,
                                  borderRadius: '6px',
                                  cursor: 'pointer'
                                }}
                                title={`دفع النصف (${halfDebt.toLocaleString()} دج)`}
                              >
                                ½ النصف
                              </button>

                              {/* Shortcut: Full */}
                              {enteredAmount !== subjectDebt && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDebtorCustomAmounts((prev) => ({
                                      ...prev,
                                      [debtor.id]: String(subjectDebt)
                                    }))
                                  }
                                  className="m3-btn m3-btn-sm"
                                  style={{
                                    backgroundColor: '#fff',
                                    color: '#475569',
                                    border: '1px solid #cbd5e1',
                                    fontSize: '0.7rem',
                                    padding: '2px 6px',
                                    height: '28px',
                                    fontWeight: 800,
                                    borderRadius: '6px',
                                    cursor: 'pointer'
                                  }}
                                  title={`إعادة تعيين لكامل المبلغ (${subjectDebt.toLocaleString()} دج)`}
                                >
                                  الكل
                                </button>
                              )}
                            </div>

                            {/* Action Buttons: 1. Pay with Modal options | 2. Cancel attendance (قبول كمدين removed as requested) */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                              {/* 1. Pay - opens modal prompting full vs manual selection */}
                              <button
                                type="button"
                                onClick={handleOpenPaymentModal}
                                className="m3-btn m3-btn-sm"
                                style={{
                                  backgroundColor: '#15803d',
                                  color: '#fff',
                                  fontSize: '0.74rem',
                                  padding: '3px 10px',
                                  height: '28px',
                                  fontWeight: 800,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  boxShadow: '0 1px 2px rgba(21, 128, 61, 0.2)'
                                }}
                                title={`تسديد مستحقات ${debtInfo.currentSubject} (${subjectDebt.toLocaleString()} دج) أو تحديد أفواج معينة`}
                              >
                                <Printer size={13} />
                                <span>تسديد ({subjectDebt.toLocaleString()}) 🖨️</span>
                              </button>

                              {/* 2. Cancel attendance (don't take attendance) */}
                              <button
                                type="button"
                                onClick={() => handleCancelDebtorAttendance(debtor)}
                                className="m3-btn m3-btn-sm"
                                style={{
                                  backgroundColor: '#fff',
                                  color: '#b91c1c',
                                  border: '1px solid #fca5a5',
                                  fontSize: '0.72rem',
                                  padding: '3px 8px',
                                  height: '28px',
                                  fontWeight: 800,
                                  borderRadius: '6px'
                                }}
                                title="إلغاء الحضور وعدم احتسابه نهائياً"
                              >
                                ✕ إلغاء الحضور
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}


          {/* ========================================================================= */}
          {/* TAB 2: ADD NEW STUDENT                                                    */}
          {/* ========================================================================= */}
          {leftTab === 'add' && (
            <div>
              {addSuccess && (
                <div
                  style={{
                    backgroundColor: '#ecfdf5',
                    border: '1.5px solid #a7f3d0',
                    borderRadius: 'var(--md-shape-md)',
                    padding: '10px 12px',
                    marginBottom: '12px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#065f46', fontWeight: 800, fontSize: '0.86rem' }}>
                    <CheckCircle size={18} />
                    <span>تمت إضافة التلميذ بنجاح وتوليد بطاقته!</span>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#047857', marginTop: '4px', lineHeight: 1.5 }}>
                    الاسم: <strong>{addSuccess.name}</strong> • الفوج: <strong>{addSuccess.group}</strong>
                    <br />
                    الرمز الشريطي: <strong style={{ letterSpacing: '1px' }}>{addSuccess.barcode}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAddSuccess(null)}
                    className="m3-btn m3-btn-outlined m3-btn-sm"
                    style={{ fontSize: '0.72rem', height: '26px', marginTop: '6px' }}
                  >
                    إضافة تلميذ آخر
                  </button>
                </div>
              )}

              <form onSubmit={handleAddStudentSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                    الفوج المستهدف:
                  </label>
                  <select
                    value={addGid}
                    onChange={(e) => setAddGid(e.target.value)}
                    className="m3-input"
                    style={{ width: '100%', height: '32px', padding: '3px 8px', fontSize: '0.8rem', fontWeight: 700, color: 'var(--md-sys-color-on-surface)', backgroundColor: '#fff' }}
                  >
                    {data.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        فوج {g.id} ({g.subject} - {g.teacherName})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                    اسم التلميذ الكامل *:
                  </label>
                  <input
                    type="text"
                    id="add-student-name-input"
                    value={addName}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = val.match(/(STU-[A-Za-z0-9]+|STU[A-Za-z0-9]+|\b\d{8}\b)/i);
                      if (match) {
                        const code = match[0];
                        const cleaned = val.replace(code, '').trim();
                        setAddName(cleaned);
                        handleBarcodeSubmit(undefined, code);
                        return;
                      }
                      setAddName(val);
                    }}
                    placeholder="مثال: أمين بلقاسم"
                    className="m3-input"
                    style={{ width: '100%', height: '32px', fontSize: '0.82rem', fontWeight: 700 }}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                      رقم الهاتف (اختياري):
                    </label>
                    <input
                      type="text"
                      value={addPhone}
                      onChange={(e) => setAddPhone(e.target.value)}
                      placeholder="05 / 06 / 07..."
                      className="m3-input"
                      style={{ width: '100%', height: '32px', fontSize: '0.8rem' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                      التخفيض:
                    </label>
                    <select
                      value={addDiscount}
                      onChange={(e) => setAddDiscount(e.target.value as DiscountType)}
                      className="m3-input"
                      style={{ width: '100%', height: '32px', padding: '3px 8px', fontSize: '0.76rem', fontWeight: 700, color: 'var(--md-sys-color-on-surface)', backgroundColor: '#fff' }}
                    >
                      <option value="1">كامل (0% خصم)</option>
                      <option value="0.8">أخوة (20% خصم)</option>
                      <option value="0">مجاني / معفى</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                    دفعة أولية للتسديد الفوري (اختياري - دج):
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="number"
                      value={addInitialPay}
                      onChange={(e) => setAddInitialPay(e.target.value)}
                      placeholder="0 دج أو ادخل المبلغ..."
                      className="m3-input"
                      style={{ flex: 1, height: '32px', fontSize: '0.82rem', fontWeight: 700 }}
                    />
                    <button
                      type="button"
                      onClick={() => setAddInitialPay('2500')}
                      className="m3-btn m3-btn-outlined m3-btn-sm"
                      style={{ fontSize: '0.72rem', height: '32px' }}
                    >
                      2500 دج
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddInitialPay('1000')}
                      className="m3-btn m3-btn-outlined m3-btn-sm"
                      style={{ fontSize: '0.72rem', height: '32px' }}
                    >
                      1000 دج
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="m3-btn m3-btn-primary"
                  style={{
                    marginTop: '6px',
                    height: '36px',
                    fontWeight: 800,
                    fontSize: '0.84rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                >
                  <UserPlus size={15} />
                  <span>إضافة التلميذ وتوليد بطاقة الباركود ⚡</span>
                </button>
              </form>
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 3: PAY STUDENT (MANUAL SEARCH)                                        */}
          {/* ========================================================================= */}
          {leftTab === 'pay' && (
            <div>
              {paySuccessMsg && (
                <div
                  style={{
                    backgroundColor: '#ecfdf5',
                    border: '1.5px solid #a7f3d0',
                    borderRadius: 'var(--md-shape-md)',
                    padding: '8px 12px',
                    color: '#065f46',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    marginBottom: '10px'
                  }}
                >
                  {paySuccessMsg}
                </div>
              )}

              <div style={{ marginBottom: '10px', position: 'relative' }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                  البحث عن التلميذ (بالاسم أو الهاتف أو الباركود):
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="text"
                    id="pay-search-input"
                    value={paySearchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = val.match(/(STU-[A-Za-z0-9]+|STU[A-Za-z0-9]+|\b\d{8}\b)/i);
                      if (match) {
                        const code = match[0];
                        const cleaned = val.replace(code, '').trim();
                        setPaySearchQuery(cleaned);
                        handleBarcodeSubmit(undefined, code);
                        return;
                      }
                      setPaySearchQuery(val);
                      if (paySelectedStudent) setPaySelectedStudent(null);
                    }}
                    placeholder="اكتب اسم التلميذ أو جزءاً منه..."
                    className="m3-input"
                    style={{ width: '100%', height: '34px', paddingRight: '28px', fontSize: '0.82rem' }}
                  />
                  <Search
                    size={14}
                    style={{ position: 'absolute', right: '8px', top: '10px', color: 'var(--md-sys-color-outline)' }}
                  />
                </div>

                {paySearchQuery.trim().length >= 2 && !paySelectedStudent && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      backgroundColor: '#fff',
                      borderRadius: '6px',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                      zIndex: 50,
                      maxHeight: '180px',
                      overflowY: 'auto'
                    }}
                  >
                    {paySearchResults.length === 0 ? (
                      <div style={{ padding: '8px', fontSize: '0.74rem', color: 'var(--md-sys-color-outline)', textAlign: 'center' }}>
                        لا يوجد تلميذ بهذا الاسم
                      </div>
                    ) : (
                      paySearchResults.map(({ student, groupId }) => (
                        <div
                          key={`${groupId}-${student.rowId}`}
                          onClick={() => {
                            setPaySelectedStudent({ student, groupId });
                            setPayCustomAmount(String(student.debt > 0 ? student.debt : 2500));
                          }}
                          style={{
                            padding: '8px 10px',
                            borderBottom: '1px solid #f1f5f9',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '0.78rem'
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#fff')}
                        >
                          <div>
                            <strong>{student.name}</strong>
                            <span style={{ fontSize: '0.7rem', color: '#64748b', marginRight: '6px' }}>
                              فوج {groupId}
                            </span>
                          </div>
                          <span
                            style={{
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              color: student.debt > 0 ? '#b91c1c' : '#15803d'
                            }}
                          >
                            {student.debt > 0 ? `دين: ${student.debt} دج` : 'خالص ✓'}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {paySelectedStudent && (
                <div
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container)',
                    borderRadius: '8px',
                    padding: '12px',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong style={{ fontSize: '0.94rem', color: 'var(--md-sys-color-primary)' }}>
                        {paySelectedStudent.student.name}
                      </strong>
                      <div style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                        فوج {paySelectedStudent.groupId} ({data.groupData[paySelectedStudent.groupId]?.subject || ''})
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPaySelectedStudent(null)}
                      className="m3-btn-text"
                      style={{ fontSize: '0.7rem', color: '#b91c1c' }}
                    >
                      تغيير التلميذ
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', textAlign: 'center' }}>
                    <div style={{ backgroundColor: '#f1f5f9', padding: '4px', borderRadius: '4px' }}>
                      <div style={{ fontSize: '0.66rem', color: '#475569' }}>المستحق:</div>
                      <strong style={{ fontSize: '0.8rem' }}>
                        {(paySelectedStudent.student.fee || 2500).toLocaleString()} دج
                      </strong>
                    </div>
                    <div style={{ backgroundColor: '#ecfdf5', padding: '4px', borderRadius: '4px' }}>
                      <div style={{ fontSize: '0.66rem', color: '#047857' }}>المسدد:</div>
                      <strong style={{ fontSize: '0.8rem', color: '#15803d' }}>
                        {(paySelectedStudent.student.totalReceived || 0).toLocaleString()} دج
                      </strong>
                    </div>
                    <div style={{ backgroundColor: '#fee2e2', padding: '4px', borderRadius: '4px' }}>
                      <div style={{ fontSize: '0.66rem', color: '#b91c1c' }}>المتبقي (الدين):</div>
                      <strong style={{ fontSize: '0.82rem', color: '#b91c1c' }}>
                        {(paySelectedStudent.student.debt || 0).toLocaleString()} دج
                      </strong>
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, marginBottom: '2px' }}>
                      المبلغ المراد تسديده الآن (دج):
                    </label>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <input
                        type="number"
                        value={payCustomAmount}
                        onChange={(e) => setPayCustomAmount(e.target.value)}
                        className="m3-input"
                        style={{ flex: 1, height: '34px', fontSize: '0.9rem', fontWeight: 900, color: '#15803d' }}
                      />
                      {paySelectedStudent.student.debt > 0 && (
                        <button
                          type="button"
                          onClick={() => setPayCustomAmount(String(paySelectedStudent.student.debt))}
                          className="m3-btn m3-btn-outlined m3-btn-sm"
                          style={{ fontSize: '0.7rem', height: '34px', whiteSpace: 'nowrap' }}
                        >
                          كامل الدين ({paySelectedStudent.student.debt})
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '4px' }}>
                    <button
                      type="button"
                      onClick={() => handlePayStudentSubmit(true)}
                      className="m3-btn m3-btn-primary"
                      style={{
                        height: '36px',
                        fontWeight: 800,
                        fontSize: '0.78rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px'
                      }}
                    >
                      <Printer size={14} />
                      <span>تسديد وطباعة الوصل 🖨️</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePayStudentSubmit(false)}
                      className="m3-btn"
                      style={{
                        height: '36px',
                        fontWeight: 800,
                        fontSize: '0.78rem',
                        backgroundColor: '#0284c7',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px'
                      }}
                    >
                      <ListOrdered size={14} />
                      <span>تأجيل للطابور 📋</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 4: MANUAL CHANGE STUDENT GROUP                                        */}
          {/* ========================================================================= */}
          {leftTab === 'change' && (
            <div>
              {changeSuccessMsg && (
                <div
                  style={{
                    backgroundColor: '#ecfdf5',
                    border: '1.5px solid #a7f3d0',
                    borderRadius: 'var(--md-shape-md)',
                    padding: '8px 12px',
                    color: '#065f46',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    marginBottom: '10px'
                  }}
                >
                  {changeSuccessMsg}
                </div>
              )}

              <div style={{ marginBottom: '10px', position: 'relative' }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                  ابحث عن التلميذ المراد نقله:
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="text"
                    id="change-search-input"
                    value={changeSearchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = val.match(/(STU-[A-Za-z0-9]+|STU[A-Za-z0-9]+|\b\d{8}\b)/i);
                      if (match) {
                        const code = match[0];
                        const cleaned = val.replace(code, '').trim();
                        setChangeSearchQuery(cleaned);
                        handleBarcodeSubmit(undefined, code);
                        return;
                      }
                      setChangeSearchQuery(val);
                      if (changeSelectedStudent) setChangeSelectedStudent(null);
                    }}
                    placeholder="اكتب اسم التلميذ أو هاتفه..."
                    className="m3-input"
                    style={{ width: '100%', height: '34px', paddingRight: '28px', fontSize: '0.82rem' }}
                  />
                  <Search
                    size={14}
                    style={{ position: 'absolute', right: '8px', top: '10px', color: 'var(--md-sys-color-outline)' }}
                  />
                </div>

                {changeSearchQuery.trim().length >= 2 && !changeSelectedStudent && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      backgroundColor: '#fff',
                      borderRadius: '6px',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                      zIndex: 50,
                      maxHeight: '180px',
                      overflowY: 'auto'
                    }}
                  >
                    {changeSearchResults.length === 0 ? (
                      <div style={{ padding: '8px', fontSize: '0.74rem', color: 'var(--md-sys-color-outline)', textAlign: 'center' }}>
                        لا يوجد تلميذ مطابق
                      </div>
                    ) : (
                      changeSearchResults.map(({ student, groupId }) => (
                        <div
                          key={`${groupId}-${student.rowId}`}
                          onClick={() => {
                            setChangeSelectedStudent({ student, fromGroupId: groupId });
                            const otherGroup = data.groups.find((g) => g.id.toUpperCase() !== groupId.toUpperCase())?.id || '';
                            setChangeTargetGroupId(otherGroup);
                          }}
                          style={{
                            padding: '8px 10px',
                            borderBottom: '1px solid #f1f5f9',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '0.78rem'
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#fff')}
                        >
                          <div>
                            <strong>{student.name}</strong>
                            <span style={{ fontSize: '0.7rem', color: '#64748b', marginRight: '6px' }}>
                              فوج حالي: {groupId}
                            </span>
                          </div>
                          <span style={{ fontSize: '0.7rem', color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
                            تحديد للنقل ←
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {changeSelectedStudent && (
                <div
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container)',
                    borderRadius: '8px',
                    padding: '12px',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong style={{ fontSize: '0.92rem', color: 'var(--md-sys-color-on-surface)' }}>
                        {changeSelectedStudent.student.name}
                      </strong>
                      <div style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                        الباركود: {changeSelectedStudent.student.barcode || '—'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setChangeSelectedStudent(null)}
                      className="m3-btn-text"
                      style={{ fontSize: '0.7rem', color: '#b91c1c' }}
                    >
                      إلغاء التحديد
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#64748b', marginBottom: '2px' }}>
                        الفوج الحالي (الأصلي):
                      </label>
                      <div
                        style={{
                          padding: '6px 10px',
                          borderRadius: '6px',
                          backgroundColor: '#fee2e2',
                          border: '1px solid #fca5a5',
                          fontWeight: 800,
                          fontSize: '0.78rem',
                          color: '#b91c1c'
                        }}
                      >
                        فوج {changeSelectedStudent.fromGroupId} ({data.groupData[changeSelectedStudent.fromGroupId]?.subject || ''})
                      </div>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#166534', marginBottom: '2px' }}>
                        الفوج الجديد (الوجهة):
                      </label>
                      {(() => {
                        const availableGroups = data.groups.filter(
                          (g) => g.id.trim().toUpperCase() !== changeSelectedStudent.fromGroupId.trim().toUpperCase()
                        );
                        const effectiveTargetId =
                          availableGroups.some((g) => g.id === changeTargetGroupId)
                            ? changeTargetGroupId
                            : (availableGroups[0]?.id || '');

                        return (
                          <select
                            value={effectiveTargetId}
                            onChange={(e) => setChangeTargetGroupId(e.target.value)}
                            className="m3-input"
                            style={{
                              width: '100%',
                              height: '34px',
                              padding: '3px 8px',
                              fontSize: '0.78rem',
                              fontWeight: 800,
                              borderColor: '#86efac',
                              color: 'var(--md-sys-color-on-surface)',
                              backgroundColor: '#ffffff'
                            }}
                          >
                            {availableGroups.length === 0 ? (
                              <option value="" disabled>لا توجد أفواج أخرى متاحة</option>
                            ) : (
                              availableGroups.map((g) => (
                                <option key={g.id} value={g.id}>
                                  فوج {g.id} ({g.subject}{g.teacherName ? ` - ${g.teacherName}` : ''})
                                </option>
                              ))
                            )}
                          </select>
                        );
                      })()}
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#166534', marginBottom: '2px' }}>
                      الحصة التي سيبدأ منها في الفوج الجديد (تُسجل كـ N):
                    </label>
                    <select
                      value={changeTargetSessionIdx}
                      onChange={(e) => setChangeTargetSessionIdx(Number(e.target.value))}
                      className="m3-input"
                      style={{ width: '100%', height: '34px', padding: '3px 8px', fontSize: '0.78rem', fontWeight: 800 }}
                    >
                      {Array.from({ length: data.groupData[changeTargetGroupId]?.sessionCount || 4 }).map((_, i) => (
                        <option key={i} value={i}>
                          الحصة {i + 1} (تُسجل كـ N)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', padding: '8px 10px', fontSize: '0.74rem', color: '#1e40af', lineHeight: 1.5 }}>
                    • <strong>الفوج السابق ({changeSelectedStudent.fromGroupId}):</strong> سيُحفظ سجله كاملاً والمدفوعات السابقة، والحصص المتبقية تصبح <strong>CH</strong>.<br />
                    • <strong>الفوج الجديد ({changeTargetGroupId || 'الوجهة'}):</strong> سيبدأ من الحصة {changeTargetSessionIdx + 1} كـ <strong>N</strong> ويتم تحويل أي رصيد متبقي مسدد.
                  </div>

                  <button
                    type="button"
                    onClick={handleTransferStudentSubmit}
                    className="m3-btn m3-btn-primary"
                    style={{
                      height: '38px',
                      fontWeight: 800,
                      fontSize: '0.84rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      marginTop: '4px'
                    }}
                  >
                    <ArrowLeftRight size={16} />
                    <span>تأكيد نقل التلميذ إلى الفوج الجديد الآن 🔄</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 5: MANUAL COVERING REGISTRATION                                       */}
          {/* ========================================================================= */}
          {leftTab === 'cover' && (
            <div>
              {coverSuccessMsg && (
                <div
                  style={{
                    backgroundColor: '#ecfdf5',
                    border: '1.5px solid #a7f3d0',
                    borderRadius: 'var(--md-shape-md)',
                    padding: '8px 12px',
                    color: '#065f46',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    marginBottom: '10px'
                  }}
                >
                  {coverSuccessMsg}
                </div>
              )}

              <div style={{ marginBottom: '10px', position: 'relative' }}>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>
                  البحث عن التلميذ لتسجيل حصة تعويض:
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="text"
                    id="cover-search-input"
                    value={coverSearchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = val.match(/(STU-[A-Za-z0-9]+|STU[A-Za-z0-9]+|\b\d{8}\b)/i);
                      if (match) {
                        const code = match[0];
                        const cleaned = val.replace(code, '').trim();
                        setCoverSearchQuery(cleaned);
                        handleBarcodeSubmit(undefined, code);
                        return;
                      }
                      setCoverSearchQuery(val);
                      if (coverSelectedStudent) setCoverSelectedStudent(null);
                    }}
                    placeholder="ابحث بالاسم أو الهاتف..."
                    className="m3-input"
                    style={{ width: '100%', height: '34px', paddingRight: '28px', fontSize: '0.82rem' }}
                  />
                  <Search
                    size={14}
                    style={{ position: 'absolute', right: '8px', top: '10px', color: 'var(--md-sys-color-outline)' }}
                  />
                </div>

                {coverSearchQuery.trim().length >= 2 && !coverSelectedStudent && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      backgroundColor: '#fff',
                      borderRadius: '6px',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                      zIndex: 50,
                      maxHeight: '180px',
                      overflowY: 'auto'
                    }}
                  >
                    {coverSearchResults.length === 0 ? (
                      <div style={{ padding: '8px', fontSize: '0.74rem', color: 'var(--md-sys-color-outline)', textAlign: 'center' }}>
                        لا يوجد تلميذ مطابق
                      </div>
                    ) : (
                      coverSearchResults.map(({ student, groupId }) => (
                        <div
                          key={`${groupId}-${student.rowId}`}
                          onClick={() => {
                            setCoverSelectedStudent({ student, originalGroupId: groupId });
                            setCoverTargetGid(activeGroupId || data.groups[0]?.id || '');
                            setCoverSessionIdx(activeSessionIdx || 0);
                          }}
                          style={{
                            padding: '8px 10px',
                            borderBottom: '1px solid #f1f5f9',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '0.78rem'
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#fff')}
                        >
                          <div>
                            <strong>{student.name}</strong>
                            <span style={{ fontSize: '0.7rem', color: '#64748b', marginRight: '6px' }}>
                              الفوج الأصلي: {groupId}
                            </span>
                          </div>
                          <span style={{ fontSize: '0.7rem', color: '#f59e0b', fontWeight: 800 }}>
                            تسجيل تعويض ←
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {coverSelectedStudent && (
                <div
                  style={{
                    backgroundColor: 'var(--md-sys-color-surface-container)',
                    borderRadius: '8px',
                    padding: '12px',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong style={{ fontSize: '0.92rem', color: 'var(--md-sys-color-on-surface)' }}>
                        {coverSelectedStudent.student.name}
                      </strong>
                      <div style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                        الفوج الأصلي: <strong>{coverSelectedStudent.originalGroupId}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCoverSelectedStudent(null)}
                      className="m3-btn-text"
                      style={{ fontSize: '0.7rem', color: '#b91c1c' }}
                    >
                      إلغاء التحديد
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '8px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '2px' }}>
                        الفوج المراد حضوره للتعويض:
                      </label>
                      <select
                        value={coverTargetGid}
                        onChange={(e) => setCoverTargetGid(e.target.value)}
                        className="m3-input"
                        style={{ width: '100%', height: '32px', padding: '3px 8px', fontSize: '0.78rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)', backgroundColor: '#fff' }}
                      >
                        {data.groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            فوج {g.id} ({g.subject}{g.teacherName ? ` - ${g.teacherName}` : ''})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '2px' }}>
                        الحصة:
                      </label>
                      <select
                        value={coverSessionIdx}
                        onChange={(e) => setCoverSessionIdx(Number(e.target.value))}
                        className="m3-input"
                        style={{ width: '100%', height: '32px', padding: '3px 8px', fontSize: '0.78rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)', backgroundColor: '#fff' }}
                      >
                        {Array.from({ length: data.groupData[coverTargetGid]?.sessionCount || data.groupData[coverTargetGid]?.sessionDates?.length || 4 }).map((_, i) => (
                          <option key={i} value={i}>
                            الحصة {i + 1}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, marginBottom: '2px' }}>
                      مبلغ مستلم لحصة التعويض (اختياري - دج):
                    </label>
                    <input
                      type="number"
                      value={coverAmountInput}
                      onChange={(e) => setCoverAmountInput(e.target.value)}
                      placeholder="0 دج"
                      className="m3-input"
                      style={{ width: '100%', height: '32px', fontSize: '0.8rem' }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleCoverStudentSubmit}
                    className="m3-btn m3-btn-primary"
                    style={{
                      height: '38px',
                      fontWeight: 800,
                      fontSize: '0.84rem',
                      backgroundColor: '#d97706',
                      borderColor: '#d97706',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      marginTop: '4px'
                    }}
                  >
                    <CalendarCheck size={16} />
                    <span>تسجيل حضور التعويض (C في الفوج الأصلي) ⚡</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  // ==========================================
  // MAIN MODAL / SCREEN CONTAINER CONTENT
  // ==========================================
  const modalContent = (
    <div
      className={isScreen ? 'scanner-screen-card' : 'm3-dialog'}
      onClick={isScreen ? undefined : (e) => e.stopPropagation()}
      style={
        isScreen
          ? {
              width: '100%',
              maxWidth: '1480px',
              margin: '0 auto',
              padding: '18px 22px',
              backgroundColor: 'var(--md-sys-color-surface)',
              borderRadius: 'var(--md-shape-xl)',
              boxShadow: 'var(--md-elevation-1)',
              border: '1px solid var(--md-sys-color-outline-variant)',
              boxSizing: 'border-box'
            }
          : {
              maxWidth: '800px',
              maxHeight: '90vh',
              width: '95%',
              padding: '12px 16px',
              backgroundColor: 'var(--md-sys-color-surface)',
              borderRadius: 'var(--md-shape-lg)',
              boxShadow: 'var(--md-elevation-4)',
              position: 'relative',
              overflowY: 'auto'
            }
      }
    >
      {/* SPLIT SCREEN LAYOUT: Right is Codebar Section, Left is Operations Panel */}
      {isScreen ? (
        <div className="scanner-split-grid">
          {/* RIGHT COLUMN (Child 1 in RTL = Right side): Codebar Section */}
          <div className="codebar-column">{renderCodebarSection()}</div>

          {/* LEFT COLUMN (Child 2 in RTL = Left side): Operations Panel */}
          <div className="operations-column">{renderOperationsPanel()}</div>
        </div>
      ) : (
        <div>{renderCodebarSection()}</div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: ADD COVERING GROUP FOR TODAY MODAL                                */}
      {/* ========================================================================= */}
      {showAddCoverGroupModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 180
          }}
          onClick={() => setShowAddCoverGroupModal(false)}
        >
          <div
            style={{
              backgroundColor: '#fff',
              padding: '22px',
              borderRadius: 'var(--md-shape-xl)',
              maxWidth: '460px',
              width: '92%',
              boxShadow: 'var(--md-elevation-4)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#b45309', marginBottom: '10px' }}>
              <Sparkles size={22} color="#f59e0b" />
              <h3 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0 }}>
                إضافة فوج تعويض لهذا اليوم 🔄
              </h3>
            </div>

            <p style={{ fontSize: '0.84rem', color: '#475569', lineHeight: 1.5, marginBottom: '14px' }}>
              اختر الفوج الذي يقدم حصة تعويض اليوم. سيظهر الفوج فوراً بوسم مميز في محطة المسح لتسجيل حضور التلاميذ مباشرة.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '3px' }}>
                  الفوج:
                </label>
                <CompactGroupSearchSelect
                  selectedGroupId={newCoverGroupId}
                  onSelectGroup={(selectedGid) => {
                    setNewCoverGroupId(selectedGid);
                    setNewCoverGroupSessionIdx(getCoveringDefaultSessionIndex(data.groupData[selectedGid]));
                  }}
                  groups={data.groups}
                  groupData={data.groupData}
                  height="38px"
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '3px' }}>
                  الحصة المعوضة:
                </label>
                <select
                  value={newCoverGroupSessionIdx}
                  onChange={(e) => setNewCoverGroupSessionIdx(Number(e.target.value))}
                  className="m3-input"
                  style={{ width: '100%', height: '36px', padding: '4px 8px', fontSize: '0.84rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)', backgroundColor: '#fff' }}
                >
                  {Array.from({ length: data.groupData[newCoverGroupId]?.sessionCount || data.groupData[newCoverGroupId]?.sessionDates?.length || 4 }).map((_, i) => {
                    const existingDate = data.groupData[newCoverGroupId]?.sessionDates?.[i]
                      ? formatToYYYYMMDD(data.groupData[newCoverGroupId].sessionDates[i])
                      : '';
                    return (
                      <option key={i} value={i}>
                        الحصة {i + 1}{existingDate ? ` (المبرمجة: ${existingDate})` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '3px' }}>
                  تاريخ حصة التعويض (سيتم تحديث تاريخ الحصة المختارة إليه):
                </label>
                <input
                  type="date"
                  value={newCoverDate}
                  onChange={(e) => setNewCoverDate(e.target.value)}
                  className="m3-input"
                  style={{ width: '100%', height: '36px', padding: '4px 10px', fontSize: '0.84rem', fontWeight: 800, direction: 'ltr', textAlign: 'right' }}
                />
                {newCoverDate && (
                  <div
                    style={{
                      marginTop: '6px',
                      fontSize: '0.76rem',
                      fontWeight: 700,
                      color: '#92400e',
                      backgroundColor: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: '6px',
                      padding: '6px 10px'
                    }}
                  >
                    📅 سيتم تحديث تاريخ <strong>الحصة {newCoverGroupSessionIdx + 1}</strong> تلقائياً إلى{' '}
                    <strong dir="ltr">{formatToYYYYMMDD(newCoverDate)}</strong>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setShowAddCoverGroupModal(false)}
                className="m3-btn m3-btn-text"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmAddCoverGroup}
                className="m3-btn m3-btn-primary"
                style={{ backgroundColor: '#f59e0b', borderColor: '#f59e0b', fontWeight: 800 }}
              >
                تفعيل كفوج تعويض اليوم ⚡
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CONFIRM COVER OR MOVE FOR SCANNER REQUEST                          */}
      {/* ========================================================================= */}
      {confirmActionModal && (() => {
        const req = confirmActionModal.req;
        const currentTargetGid =
          (confirmActionModal.selectedTargetGroupId && activeGroups.some((ag) => ag.groupId === confirmActionModal.selectedTargetGroupId))
            ? confirmActionModal.selectedTargetGroupId
            : (req.targetActiveGroupId && activeGroups.some((ag) => ag.groupId === req.targetActiveGroupId))
            ? req.targetActiveGroupId
            : (activeGroups[0]?.groupId || req.targetActiveGroupId);

        const currentSourceGid =
          confirmActionModal.selectedSourceGroupId ||
          req.coveringMatch?.matchedGroup?.groupId ||
          req.homeGroupId ||
          req.studentEnrolledGroups[0] ||
          '';

        const targetAg = activeGroups.find((ag) => ag.groupId === currentTargetGid);
        const targetSessionIdx = targetAg ? targetAg.sessionIndex : req.sessionIdx;
        const targetGroupSheet = data.groupData[currentTargetGid];
        const targetGroupMeta = data.groups.find((g) => g.id === currentTargetGid);
        const targetSubject = targetGroupSheet?.subject || targetGroupMeta?.subject || '';
        const targetTeacher = targetGroupSheet?.teacherName || targetGroupMeta?.teacherName || '';

        const sourceGroupSheet = data.groupData[currentSourceGid];
        const sourceSubject = sourceGroupSheet?.subject || '';

        // All groups where this student is enrolled (excluding the group he attends today),
        // same subject first, then the rest. The operator picks which one receives the 'P'.
        const reqBarcode = (req.student.barcode || '').trim().toUpperCase();
        const reqNormName = normalizeArabicName(req.student.name || '');
        const targetSubjNorm = normalizeSubjectName(targetSubject);
        // Session time label for a group (e.g. "18:00" or "14:00 / 18:00" when the two weekly sessions differ)
        const getGroupTimeLabel = (gid: string): string => {
          const sh = data.groupData[gid];
          const mt = data.groups.find((g) => g.id === gid);
          const t1 = formatGroupTime(String(sh?.time1 || mt?.time1 || ''));
          const t2 = formatGroupTime(String(sh?.time2 || mt?.time2 || ''));
          if (t1 && t2 && t1 !== t2) return `${t1} / ${t2}`;
          return t1 || t2;
        };
        const coverSourceOptions = Object.entries(data.groupData)
          .filter(([gid]) => gid !== currentTargetGid)
          .map(([gid, sheet]) => {
            const stu = (sheet.students || []).find(
              (s) =>
                !isSummaryRow(s, gid) &&
                ((reqBarcode && s.barcode && s.barcode.trim().toUpperCase() === reqBarcode) ||
                  (reqNormName && normalizeArabicName(s.name) === reqNormName))
            );
            if (!stu) return null;
            const sessionCount = sheet.sessionDates?.length || sheet.sessionCount || 4;
            const markIdx = Math.min(Math.max(0, targetSessionIdx), sessionCount - 1);
            const markDate = sheet.sessionDates?.[markIdx] ? formatToYYYYMMDD(sheet.sessionDates[markIdx]) : '';
            const currentMark = String(stu.attendance?.[markIdx] || '').trim().toUpperCase();
            const sameSubject = normalizeSubjectName(sheet.subject) === targetSubjNorm;
            const meta = data.groups.find((g) => g.id === gid);
            const firstDate = sheet.sessionDates?.[0] ? formatToYYYYMMDD(sheet.sessionDates[0]) : '';
            return {
              gid,
              subject: sheet.subject || meta?.subject || '',
              teacher: sheet.teacherName || meta?.teacherName || '',
              markIdx,
              sessionCount,
              markDate,
              currentMark,
              sameSubject,
              firstDate
            };
          })
          .filter((o): o is NonNullable<typeof o> => Boolean(o))
          .sort((a, b) => {
            if (a.sameSubject !== b.sameSubject) return a.sameSubject ? -1 : 1;
            return b.firstDate.localeCompare(a.firstDate);
          });
        const selectedSourceOption =
          coverSourceOptions.find((o) => o.gid === currentSourceGid) || coverSourceOptions[0];
        const chosenSourceGid = selectedSourceOption?.gid || '';

        const liveCoverMatch =
          confirmActionModal.type === 'cover'
            ? findCoveringMatch(req.student, currentTargetGid, targetSessionIdx, data.groups, data.groupData)
            : null;

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(0,0,0,0.6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 250,
              padding: '16px'
            }}
            onClick={() => setConfirmActionModal(null)}
          >
            <div
              style={{
                backgroundColor: '#fff',
                padding: '24px',
                borderRadius: 'var(--md-shape-xl, 16px)',
                maxWidth: '540px',
                width: '100%',
                maxHeight: '92vh',
                overflowY: 'auto',
                boxShadow: 'var(--md-elevation-5, 0 10px 30px rgba(0,0,0,0.2))',
                direction: 'rtl',
                border: confirmActionModal.type === 'cover' ? '2px solid #f59e0b' : '2px solid #6366f1'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {confirmActionModal.type === 'cover' ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#b45309', marginBottom: '12px' }}>
                    <Sparkles size={22} color="#f59e0b" />
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0 }}>
                      تأكيد تسجيل حصة تعويض 🔄
                    </h3>
                  </div>

                  <div style={{ fontSize: '0.9rem', color: '#334155', lineHeight: 1.6, marginBottom: '14px' }}>
                    تسجيل حصة تعويض للتلميذ <strong style={{ color: '#b45309' }}>{req.student.name}</strong>
                  </div>

                  {/* Active Groups Selection on Screen */}
                  <div style={{ marginBottom: '14px' }}>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 800, color: '#1e293b', marginBottom: '6px' }}>
                      اختر فوج التعويض اليوم (من بين الأفواج النشطة على هذه الشاشة):
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {activeGroups.map((ag) => {
                        const isSelected = ag.groupId === currentTargetGid;
                        const gSheet = data.groupData[ag.groupId];
                        const gMeta = data.groups.find((g) => g.id === ag.groupId);
                        const subj = gSheet?.subject || gMeta?.subject || '';
                        const teacher = gSheet?.teacherName || gMeta?.teacherName || '';
                        return (
                          <div
                            key={ag.groupId}
                            onClick={() =>
                              setConfirmActionModal((prev) =>
                                prev ? { ...prev, selectedTargetGroupId: ag.groupId } : null
                              )
                            }
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '8px 12px',
                              borderRadius: '8px',
                              border: isSelected ? '2px solid #f59e0b' : '1px solid #e2e8f0',
                              backgroundColor: isSelected ? '#fffbeb' : '#ffffff',
                              cursor: 'pointer'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <div
                                style={{
                                  width: '16px',
                                  height: '16px',
                                  borderRadius: '50%',
                                  border: isSelected ? '5px solid #f59e0b' : '2px solid #94a3b8',
                                  backgroundColor: '#fff'
                                }}
                              />
                              <div>
                                <strong style={{ fontSize: '0.88rem', color: isSelected ? '#92400e' : '#1e293b' }}>
                                  فوج {ag.groupId}
                                </strong>
                                <span style={{ marginRight: '6px', fontSize: '0.74rem', backgroundColor: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: '4px', fontWeight: 800 }}>
                                  {subj}
                                </span>
                                {teacher && <span style={{ fontSize: '0.74rem', color: '#64748b', marginRight: '6px' }}>({teacher})</span>}
                                {getGroupTimeLabel(ag.groupId) && (
                                  <span dir="ltr" style={{ fontSize: '0.78rem', fontWeight: 900, color: '#1e293b', marginRight: '6px' }}>
                                    🕒 {getGroupTimeLabel(ag.groupId)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#b45309' }}>
                              الحصة {ag.sessionIndex + 1}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {liveCoverMatch && (
                    <div
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        padding: '8px 10px',
                        borderRadius: '6px',
                        marginBottom: '14px',
                        backgroundColor: liveCoverMatch.canCover ? '#fef3c7' : '#fee2e2',
                        color: liveCoverMatch.canCover ? '#92400e' : '#b91c1c',
                        border: `1px solid ${liveCoverMatch.canCover ? '#fde68a' : '#fca5a5'}`
                      }}
                    >
                      {liveCoverMatch.message}
                    </div>
                  )}

                  {/* Choose which group receives the 'P' mark */}
                  <div style={{ marginBottom: '14px' }}>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 800, color: '#1e293b', marginBottom: '6px' }}>
                      اختر الفوج الذي سيُسجَّل فيه حضور التلميذ (P):
                    </label>
                    {coverSourceOptions.length === 0 ? (
                      <div style={{ fontSize: '0.8rem', color: '#b91c1c', fontWeight: 700 }}>
                        التلميذ غير مسجل في أي فوج آخر.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
                        {coverSourceOptions.map((opt) => {
                          const isSelected = opt.gid === chosenSourceGid;
                          const alreadyP = opt.currentMark === 'P' || opt.currentMark === 'ح';
                          return (
                            <div
                              key={opt.gid}
                              onClick={() =>
                                setConfirmActionModal((prev) => (prev ? { ...prev, selectedSourceGroupId: opt.gid } : null))
                              }
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                                padding: '8px 12px',
                                borderRadius: '8px',
                                border: isSelected ? '2px solid #16a34a' : '1px solid #e2e8f0',
                                backgroundColor: isSelected ? '#f0fdf4' : '#ffffff',
                                cursor: 'pointer'
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div
                                  style={{
                                    width: '16px',
                                    height: '16px',
                                    borderRadius: '50%',
                                    border: isSelected ? '5px solid #16a34a' : '2px solid #94a3b8',
                                    backgroundColor: '#fff',
                                    flexShrink: 0
                                  }}
                                />
                                <div>
                                  <strong style={{ fontSize: '0.88rem', color: isSelected ? '#166534' : '#1e293b' }}>
                                    فوج {opt.gid}
                                  </strong>
                                  <span style={{ marginRight: '6px', fontSize: '0.74rem', backgroundColor: opt.sameSubject ? '#dcfce7' : '#f1f5f9', color: opt.sameSubject ? '#166534' : '#475569', padding: '1px 6px', borderRadius: '4px', fontWeight: 800 }}>
                                    {opt.subject}
                                  </span>
                                  {opt.teacher && <span style={{ fontSize: '0.74rem', color: '#64748b', marginRight: '6px' }}>({opt.teacher})</span>}
                                  {getGroupTimeLabel(opt.gid) && (
                                    <span dir="ltr" style={{ fontSize: '0.78rem', fontWeight: 900, color: '#1e293b', marginRight: '6px' }}>
                                      🕒 {getGroupTimeLabel(opt.gid)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div style={{ textAlign: 'left', flexShrink: 0 }}>
                                <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#166534' }}>
                                  P ← الحصة {opt.markIdx + 1} من {opt.sessionCount}
                                </div>
                                <div style={{ fontSize: '0.7rem', color: alreadyP ? '#b91c1c' : '#64748b', fontWeight: 700 }}>
                                  {opt.markDate ? `(${opt.markDate})` : ''}
                                  {alreadyP ? ' • مسجل حاضر مسبقاً' : ''}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div style={{ backgroundColor: '#fffbeb', padding: '10px 12px', borderRadius: '8px', border: '1px solid #fde68a', fontSize: '0.82rem', color: '#78350f', marginBottom: '16px' }}>
                    <div>• <strong>يُسجَّل حاضر (P) في:</strong> فوج {chosenSourceGid || '—'} — <strong>الحصة {(selectedSourceOption?.markIdx ?? targetSessionIdx) + 1}</strong>{selectedSourceOption?.markDate ? ` (${selectedSourceOption.markDate})` : ''}</div>
                    <div style={{ marginTop: '4px' }}>• <strong>يحضر اليوم مع:</strong> فوج {currentTargetGid} (دون إضافة اسمه لقائمة الفوج)</div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setConfirmActionModal(null)}
                      className="m3-btn m3-btn-text"
                      style={{ fontSize: '0.84rem' }}
                    >
                      تراجع
                    </button>
                    <button
                      type="button"
                      disabled={!selectedSourceOption}
                      onClick={() => {
                        handleAcceptTemporaryCover(req, currentTargetGid, targetSessionIdx, chosenSourceGid, selectedSourceOption?.markIdx);
                        setConfirmActionModal(null);
                      }}
                      className="m3-btn m3-btn-primary"
                      style={{ backgroundColor: '#f59e0b', borderColor: '#f59e0b', fontWeight: 800, fontSize: '0.84rem', opacity: !selectedSourceOption ? 0.5 : 1 }}
                    >
                      تأكيد: P في فوج {chosenSourceGid} — الحصة {(selectedSourceOption?.markIdx ?? targetSessionIdx) + 1} ✓
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#4338ca', marginBottom: '8px' }}>
                    <ArrowLeftRight size={22} color="#4f46e5" />
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0 }}>
                      تحويل التلميذ إلى فوج نشط (نقل دائم) 🔀
                    </h3>
                  </div>

                  <div style={{ fontSize: '0.9rem', color: '#334155', marginBottom: '12px' }}>
                    تحويل التلميذ <strong style={{ color: '#4338ca' }}>{req.student.name}</strong> بشكل نهائي من فوجه الحالي.
                  </div>

                  {/* Origin Group (Source) */}
                  <div style={{ marginBottom: '12px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px 12px' }}>
                    <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#64748b', marginBottom: '4px' }}>
                      الفوج الأصلي المراد النقل منه:
                    </label>
                    {req.studentEnrolledGroups && req.studentEnrolledGroups.length > 1 ? (
                      <select
                        value={currentSourceGid}
                        onChange={(e) =>
                          setConfirmActionModal((prev) =>
                            prev ? { ...prev, selectedSourceGroupId: e.target.value } : null
                          )
                        }
                        className="m3-input"
                        style={{
                          width: '100%',
                          height: '32px',
                          fontSize: '0.82rem',
                          fontWeight: 700,
                          borderRadius: '6px',
                          borderColor: '#cbd5e1'
                        }}
                      >
                        {req.studentEnrolledGroups.map((gid) => {
                          const g = data.groupData[gid];
                          return (
                            <option key={gid} value={gid}>
                              فوج {gid} ({g?.subject || ''})
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#1e293b' }}>
                        فوج {currentSourceGid} {sourceSubject ? `(${sourceSubject})` : ''}
                      </div>
                    )}
                  </div>

                  {/* Active Group Selection (Target) */}
                  <div style={{ marginBottom: '14px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <label style={{ fontSize: '0.82rem', fontWeight: 800, color: '#1e293b' }}>
                        اختر الفوج الجديد (من الأفواج النشطة في هذه الشاشة):
                      </label>
                      <span style={{ fontSize: '0.7rem', backgroundColor: '#e0e7ff', color: '#4338ca', padding: '2px 8px', borderRadius: '12px', fontWeight: 800 }}>
                        {activeGroups.length} أفواج نشطة
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {activeGroups.map((ag) => {
                        const isSelected = ag.groupId === currentTargetGid;
                        const gSheet = data.groupData[ag.groupId];
                        const gMeta = data.groups.find((g) => g.id === ag.groupId);
                        const subj = gSheet?.subject || gMeta?.subject || '';
                        const teacher = gSheet?.teacherName || gMeta?.teacherName || '';
                        return (
                          <div
                            key={ag.groupId}
                            onClick={() =>
                              setConfirmActionModal((prev) =>
                                prev ? { ...prev, selectedTargetGroupId: ag.groupId } : null
                              )
                            }
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '10px 12px',
                              borderRadius: '8px',
                              border: isSelected ? '2px solid #4f46e5' : '1px solid #cbd5e1',
                              backgroundColor: isSelected ? '#eef2ff' : '#ffffff',
                              cursor: 'pointer',
                              boxShadow: isSelected ? '0 2px 6px rgba(79, 70, 229, 0.12)' : 'none',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <div
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  borderRadius: '50%',
                                  border: isSelected ? '5px solid #4f46e5' : '2px solid #94a3b8',
                                  backgroundColor: '#fff'
                                }}
                              />
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <strong style={{ fontSize: '0.9rem', color: isSelected ? '#3730a3' : '#1e293b' }}>
                                    فوج {ag.groupId}
                                  </strong>
                                  <span
                                    style={{
                                      fontSize: '0.72rem',
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      fontWeight: 800,
                                      backgroundColor: isSelected ? '#c7d2fe' : '#f1f5f9',
                                      color: isSelected ? '#312e81' : '#475569'
                                    }}
                                  >
                                    {subj}
                                  </span>
                                </div>
                                {teacher && (
                                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
                                    الأستاذ: {teacher}
                                  </div>
                                )}
                              </div>
                            </div>

                            <span
                              style={{
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '6px',
                                backgroundColor: isSelected ? '#4f46e5' : '#f8fafc',
                                color: isSelected ? '#ffffff' : '#64748b',
                                border: isSelected ? 'none' : '1px solid #e2e8f0'
                              }}
                            >
                              الحصة {ag.sessionIndex + 1}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Summary Box */}
                  <div style={{ backgroundColor: '#eef2ff', padding: '10px 12px', borderRadius: '8px', border: '1px solid #c7d2fe', fontSize: '0.8rem', color: '#3730a3', lineHeight: 1.6, marginBottom: '16px' }}>
                    <div style={{ fontWeight: 800, color: '#312e81', marginBottom: '2px' }}>
                      ملخص التحويل النهائي:
                    </div>
                    <div>• <strong>الفوج السابق ({currentSourceGid}):</strong> الحصص المتبقية ستُسجل كـ <strong>CH</strong> مع الاحتفاظ بكافة المدفوعات السابقة.</div>
                    <div>• <strong>الفوج الجديد ({currentTargetGid}):</strong> سيبدأ التلميذ في <strong>الحصة {targetSessionIdx + 1}</strong> كـ (تلميذ جديد <strong>N</strong>) ويُحسب حاضراً اليوم.</div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setConfirmActionModal(null)}
                      className="m3-btn m3-btn-text"
                      style={{ fontSize: '0.84rem' }}
                    >
                      تراجع
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleAcceptPermanentTransfer(req, currentTargetGid, targetSessionIdx, currentSourceGid);
                        setConfirmActionModal(null);
                      }}
                      className="m3-btn m3-btn-primary"
                      style={{ backgroundColor: '#4f46e5', borderColor: '#4f46e5', fontWeight: 800, fontSize: '0.85rem', padding: '6px 16px' }}
                    >
                      تأكيد النقل إلى فوج {currentTargetGid} ✓
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL: CONFIRM REMOVE ACTIVE GROUP FROM SCANNER STATION                   */}
      {/* ========================================================================= */}
      {groupToRemove && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 300,
            backdropFilter: 'blur(3px)'
          }}
          onClick={() => setGroupToRemove(null)}
        >
          <div
            style={{
              backgroundColor: '#fff',
              padding: '24px',
              borderRadius: 'var(--md-shape-xl)',
              maxWidth: '460px',
              width: '92%',
              boxShadow: 'var(--md-elevation-5)',
              direction: 'rtl'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#dc2626', marginBottom: '14px' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '50%',
                  backgroundColor: '#fee2e2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Trash2 size={20} color="#dc2626" />
              </div>
              <div>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0 }}>
                  تأكيد إزالة الفوج من المحطة
                </h3>
                <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                  إيقاف عرض ومتابعة هذا الفوج في محطة المسح
                </span>
              </div>
            </div>

            <p style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.6, marginBottom: '14px' }}>
              هل أنت متأكد من رغبتك في إزالة{' '}
              <strong style={{ color: '#0f172a' }}>
                فوج {groupToRemove.groupId}
                {groupToRemove.subject ? ` (${groupToRemove.subject})` : ''}
              </strong>
              {groupToRemove.teacherName ? (
                <>
                  {' '}— الأستاذ: <strong>{groupToRemove.teacherName}</strong>
                </>
              ) : null}{' '}
              من محطة المسح الحالية؟
            </p>

            <div
              style={{
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                padding: '10px 12px',
                fontSize: '0.8rem',
                color: '#991b1b',
                lineHeight: 1.5,
                marginBottom: '20px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px'
              }}
            >
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                لن يظهر هذا الفوج مجدداً بشكل تلقائي اليوم في محطة المسح، ولكن يمكنك إعادة تفعيله يدوياً في أي وقت.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setGroupToRemove(null)}
                className="m3-btn m3-btn-text"
                style={{ fontWeight: 700, fontSize: '0.88rem' }}
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmRemoveActiveGroup}
                className="m3-btn m3-btn-primary"
                style={{
                  backgroundColor: '#dc2626',
                  borderColor: '#dc2626',
                  fontWeight: 800,
                  fontSize: '0.88rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Trash2 size={16} />
                <span>تأكيد الإزالة</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: END SESSION CONFIRMATION MODAL                                    */}
      {/* ========================================================================= */}
      {showEndSessionConfirm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 190
          }}
          onClick={() => setShowEndSessionConfirm(false)}
        >
          <div
            style={{
              backgroundColor: '#fff',
              padding: '24px',
              borderRadius: 'var(--md-shape-xl)',
              maxWidth: '480px',
              width: '90%',
              boxShadow: 'var(--md-elevation-4)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#b91c1c', marginBottom: '12px' }}>
              <UserX size={26} />
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0 }}>
                تأكيد إنهاء الحصة وتسجيل الغياب التلقائي
              </h3>
            </div>

            <p style={{ fontSize: '0.9rem', color: '#444', lineHeight: 1.6, marginBottom: '16px' }}>
              {endSessionTarget === 'ALL' ? (
                <>
                  أنت على وشك إنهاء الحصص لجميع الأفواج النشطة حالياً:{' '}
                  <strong>({activeGroups.map((g) => g.groupId).join(' ، ')})</strong>.
                  <br />
                  سيقوم النظام بتسجيل جميع التلاميذ الذين لم يحضروا كـ{' '}
                  <strong style={{ color: '#b91c1c' }}>غائب (A)</strong> تلقائياً.
                </>
              ) : (
                <>
                  أنت على وشك إنهاء <strong>الحصة {(endSessionTarget?.sessionIndex ?? activeSessionIdx) + 1}</strong> لفوج{' '}
                  <strong>{endSessionTarget?.groupId || activeGroupId}</strong>.
                  <br />
                  سيقوم النظام بالبحث عن التلاميذ الذين لم يمسحوا بطاقاتهم، وتسجيلهم كـ{' '}
                  <strong style={{ color: '#b91c1c' }}>غائب (A)</strong> تلقائياً.
                </>
              )}
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setShowEndSessionConfirm(false)}
                className="m3-btn m3-btn-text"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmEndSession}
                className="m3-btn m3-btn-primary"
                style={{ backgroundColor: '#b91c1c', borderColor: '#b91c1c', fontWeight: 700 }}
              >
                نعم، أنهِ وسجل الغياب الآن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: END SESSION STATS SUMMARY TOAST                                  */}
      {/* ========================================================================= */}
      {endSessionStats && (
        <div
          style={{
            backgroundColor: '#ecfdf5',
            border: '2px solid #a7f3d0',
            borderRadius: 'var(--md-shape-lg)',
            padding: '14px',
            textAlign: 'center',
            marginTop: '12px'
          }}
        >
          <CheckCircle2 size={28} color="#059669" style={{ margin: '0 auto 4px' }} />
          <h4 style={{ fontWeight: 800, fontSize: '1.05rem', color: '#065f46', margin: '0 0 4px' }}>
            تم إنهاء {endSessionStats.groupLabel ? `حصة ${endSessionStats.groupLabel}` : 'الحصة'} بنجاح وحساب الغياب التلقائي!
          </h4>
          <div style={{ fontSize: '0.84rem', color: '#047857' }}>
            تم تسجيل: <strong>{endSessionStats.presentCount} حاضر</strong> •{' '}
            <strong>{endSessionStats.makeupCount} تعويض</strong> •{' '}
            <strong style={{ color: '#b91c1c' }}>{endSessionStats.absentCount} غائب</strong>
          </div>
          <button
            onClick={() => setEndSessionStats(null)}
            className="m3-btn m3-btn-sm m3-btn-outlined"
            style={{ marginTop: '8px', fontSize: '0.74rem' }}
          >
            إغلاق
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: MULTI ACTIVE CANDIDATE RESOLUTION                                */}
      {/* ========================================================================= */}
      {multiActiveCandidate && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 195
          }}
          onClick={() => setMultiActiveCandidate(null)}
        >
          <div
            style={{
              backgroundColor: '#fff',
              padding: '24px',
              borderRadius: 'var(--md-shape-xl)',
              maxWidth: '500px',
              width: '90%',
              boxShadow: 'var(--md-elevation-4)',
              textAlign: 'center'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '50%',
                backgroundColor: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 10px'
              }}
            >
              <Layers size={24} />
            </div>

            <h3 style={{ fontSize: '1.15rem', fontWeight: 900, marginBottom: '6px', color: 'var(--md-sys-color-on-surface)' }}>
              تحديد الفوج المطلوب للتلميذ
            </h3>

            <p style={{ fontSize: '0.86rem', color: 'var(--md-sys-color-on-surface-variant)', marginBottom: '14px' }}>
              التلميذ <strong style={{ color: 'var(--md-sys-color-primary)' }}>{multiActiveCandidate.student.name}</strong> مسجل في أكثر من فوج نشط في نفس الوقت.
              <br />
              اختر الفوج الذي يحضره الآن:
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
              {multiActiveCandidate.matchingActiveGroups.map((ag) => {
                const gSheet = data.groupData[ag.groupId];
                return (
                  <button
                    key={ag.groupId}
                    type="button"
                    onClick={() => {
                      const targetStudent =
                        gSheet?.students?.find(
                          (s) =>
                            !isSummaryRow(s, ag.groupId) &&
                            ((multiActiveCandidate.result.student.barcode &&
                              s.barcode &&
                              s.barcode.toUpperCase() === multiActiveCandidate.result.student.barcode.toUpperCase()) ||
                              normalizeArabicName(s.name) === normalizeArabicName(multiActiveCandidate.result.student.name))
                        ) || multiActiveCandidate.result.student;

                      setMultiActiveCandidate(null);
                      proceedToPaymentCheck(targetStudent, ag.groupId, ag.sessionIndex, false);
                    }}
                    className="m3-btn"
                    style={{
                      backgroundColor: 'var(--md-sys-color-surface-container-high)',
                      color: 'var(--md-sys-color-on-surface)',
                      border: '2px solid var(--md-sys-color-primary)',
                      borderRadius: '10px',
                      padding: '10px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ color: 'var(--md-sys-color-primary)', fontWeight: 900 }}>
                        فوج {ag.groupId} ({gSheet?.subject || ''})
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)', fontWeight: 600 }}>
                        الأستاذ: {gSheet?.teacherName || '—'} • الحصة {ag.sessionIndex + 1}
                      </div>
                    </div>
                    <span
                      style={{
                        backgroundColor: 'var(--md-sys-color-primary)',
                        color: '#fff',
                        padding: '3px 10px',
                        borderRadius: '20px',
                        fontSize: '0.74rem'
                      }}
                    >
                      حضور هذا الفوج ✓
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setMultiActiveCandidate(null)}
              className="m3-btn m3-btn-text"
              style={{ fontWeight: 700 }}
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: PRINT QUEUE MODAL                                                */}
      {/* ========================================================================= */}
      {showQueueModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 195
          }}
          onClick={() => setShowQueueModal(false)}
        >
          <div
            style={{
              backgroundColor: '#fff',
              padding: '24px',
              borderRadius: 'var(--md-shape-xl)',
              maxWidth: '650px',
              width: '90%',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: 'var(--md-elevation-4)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                paddingBottom: '12px',
                marginBottom: '16px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Printer size={22} color="var(--md-sys-color-primary)" />
                <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0 }}>
                  طابور الوصلات المؤجلة للطباعة ({printQueue.length})
                </h3>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  onClick={() => openReceiptsFolder()}
                  className="m3-btn-outlined"
                  title="فتح مجلد وصولات PDF على الكمبيوتر"
                  style={{
                    fontSize: '0.78rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 10px',
                    borderRadius: 'var(--md-shape-sm)'
                  }}
                >
                  <FolderOpen size={14} />
                  <span>مجلد الوصولات (PDF)</span>
                </button>
                <button
                  onClick={() => setShowQueueModal(false)}
                  className="m3-btn-text"
                  style={{ borderRadius: '50%', width: '32px', height: '32px', padding: 0 }}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {printQueue.length === 0 ? (
              <div style={{ padding: '36px', textAlign: 'center', color: 'var(--md-sys-color-outline)' }}>
                طابور الطباعة فارغ حالياً.
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <button
                    onClick={() => {
                      printBatchThermalReceipts(
                        printQueue.map((q) => {
                          const gSheet = data.groupData[q.groupId];
                          const sIdx = typeof q.sessionIndex === 'number' ? q.sessionIndex : 0;
                          return {
                            receiptNo: q.receiptNo,
                            centerName: data.centerName,
                            cycle: data.cycle,
                            academicYear: data.academicYear,
                            date: q.date,
                            time: q.time,
                            studentName: q.studentName,
                            studentPhone: q.studentPhone,
                            groupId: q.groupId,
                            subject: q.subject,
                            teacherName: q.teacherName,
                            amount: q.amount,
                            totalFee: q.totalFee,
                            totalPaid: q.totalPaid,
                            balance: q.balance,
                            isCover: q.isCover,
                            originalGroup: q.originalGroup,
                            sessionNumber: sIdx + 1,
                            totalSessions: gSheet?.sessionDates?.length || gSheet?.sessionCount || 4,
                            sessionDate: gSheet?.sessionDates?.[sIdx] ? formatToYYYYMMDD(gSheet.sessionDates[sIdx]) : undefined
                          };
                        })
                      );
                      markReceiptsPrinted(
                        printQueue.map((q) => ({
                          groupId: q.groupId,
                          rowId: q.studentRowId,
                          studentName: q.studentName,
                          paidAmount: q.totalPaid
                        })),
                        true
                      );
                    }}
                    className="m3-btn m3-btn-primary"
                    style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Printer size={16} />
                    <span>طباعة جميع الوصلات المؤجلة ({printQueue.length})</span>
                  </button>

                  <button
                    onClick={clearPrintQueue}
                    className="m3-btn m3-btn-outlined m3-btn-sm"
                    style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
                  >
                    تفريغ الطابور
                  </button>
                </div>

                <div style={{ overflowY: 'auto', flex: 1, border: '1px solid var(--md-sys-color-outline-variant)', borderRadius: 'var(--md-shape-md)' }}>
                  {printQueue.map((item, idx) => (
                    <div
                      key={item.id}
                      style={{
                        padding: '10px 14px',
                        borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: idx % 2 === 1 ? 'var(--md-sys-color-surface-container-lowest)' : 'transparent'
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>{item.studentName}</div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                          فوج {item.groupId} ({item.subject}) • وصل رقم #{item.receiptNo} • {item.date} {item.time}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontWeight: 800, fontSize: '0.95rem', color: '#15803d' }}>
                          {item.amount.toLocaleString()} دج
                        </span>
                        <button
                          onClick={() => {
                            const gSheet = data.groupData[item.groupId];
                            const sIdx = typeof item.sessionIndex === 'number' ? item.sessionIndex : 0;
                            printSingleThermalReceipt({
                              receiptNo: item.receiptNo,
                              centerName: data.centerName,
                              cycle: data.cycle,
                              academicYear: data.academicYear,
                              date: item.date,
                              time: item.time,
                              studentName: item.studentName,
                              studentPhone: item.studentPhone,
                              groupId: item.groupId,
                              subject: item.subject,
                              teacherName: item.teacherName,
                              amount: item.amount,
                              totalFee: item.totalFee,
                              totalPaid: item.totalPaid,
                              balance: item.balance,
                              isCover: item.isCover,
                              originalGroup: item.originalGroup,
                              sessionNumber: sIdx + 1,
                              totalSessions: gSheet?.sessionDates?.length || gSheet?.sessionCount || 4,
                              sessionDate: gSheet?.sessionDates?.[sIdx] ? formatToYYYYMMDD(gSheet.sessionDates[sIdx]) : undefined
                            });
                            markReceiptsPrinted(
                              [{ groupId: item.groupId, rowId: item.studentRowId, studentName: item.studentName, paidAmount: item.totalPaid }],
                              true
                            );
                            removeFromPrintQueue(item.id);
                          }}
                          className="m3-btn m3-btn-outlined m3-btn-sm"
                          style={{ padding: '3px 8px', fontSize: '0.75rem' }}
                        >
                          طباعة الآن
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: ADD / ACTIVATE GROUP IN SCANNER STATION                             */}
      {/* ========================================================================= */}
      {showAddStationGroupModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 220
          }}
          onClick={() => setShowAddStationGroupModal(false)}
        >
          <div
            style={{
              backgroundColor: '#fff',
              padding: '24px',
              borderRadius: 'var(--md-shape-xl)',
              maxWidth: '480px',
              width: '92%',
              boxShadow: 'var(--md-elevation-5)',
              direction: 'rtl'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--md-sys-color-primary)' }}>
                <Layers size={22} />
                <h3 style={{ fontSize: '1.15rem', fontWeight: 900, margin: 0 }}>
                  إضافة / تفعيل فوج في محطة المسح
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddStationGroupModal(false)}
                className="m3-btn-text"
                style={{ padding: '4px', borderRadius: '50%', color: '#64748b' }}
              >
                <X size={18} />
              </button>
            </div>

            <p style={{ fontSize: '0.84rem', color: '#64748b', lineHeight: 1.5, marginBottom: '16px' }}>
              اختر الفوج والحصة المراد متابعتها ومسح بطاقات تلاميذها في محطة المسح الحالية:
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '18px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#334155' }}>
                  الفوج المطلوب:
                </label>
                <CompactGroupSearchSelect
                  selectedGroupId={stationSelectedGid}
                  onSelectGroup={(newGid) => {
                    setStationSelectedGid(newGid);
                    const gSheet = data.groupData[newGid];
                    setStationSelectedSessionIdx(
                      stationIsCovering
                        ? getCoveringDefaultSessionIndex(gSheet)
                        : (gSheet ? getDefaultSessionIndex(gSheet, new Date()) : 0)
                    );
                  }}
                  groups={data.groups}
                  groupData={data.groupData}
                  height="38px"
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#334155' }}>
                  رقم الحصة:
                </label>
                <select
                  value={stationSelectedSessionIdx}
                  onChange={(e) => setStationSelectedSessionIdx(Number(e.target.value))}
                  className="m3-input"
                  style={{ width: '100%', height: '38px', padding: '4px 10px', fontSize: '0.86rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)', backgroundColor: '#fff' }}
                >
                  {Array.from({ length: data.groupData[stationSelectedGid]?.sessionCount || data.groupData[stationSelectedGid]?.sessionDates?.length || 4 }).map((_, i) => {
                    const existingDate = data.groupData[stationSelectedGid]?.sessionDates?.[i]
                      ? formatToYYYYMMDD(data.groupData[stationSelectedGid].sessionDates[i])
                      : '';
                    return (
                      <option key={i} value={i}>
                        الحصة {i + 1}{existingDate ? ` (${existingDate})` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  backgroundColor: '#fffbeb',
                  border: '1px solid #fde68a',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  color: '#92400e'
                }}
              >
                <input
                  type="checkbox"
                  checked={stationIsCovering}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setStationIsCovering(checked);
                    if (checked) {
                      setStationCoverDate(getTodayInputDate());
                      const gSheet = data.groupData[stationSelectedGid];
                      if (gSheet) {
                        setStationSelectedSessionIdx(getCoveringDefaultSessionIndex(gSheet));
                      }
                    }
                  }}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <span>تحديد كفوج تعويض لهذا اليوم 🔄</span>
              </label>

              {stationIsCovering && (
                <div
                  style={{
                    backgroundColor: '#fffbeb',
                    border: '1px solid #fcd34d',
                    borderRadius: '8px',
                    padding: '10px 12px'
                  }}
                >
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 800, color: '#92400e', marginBottom: '4px' }}>
                    تاريخ حصة التعويض:
                  </label>
                  <input
                    type="date"
                    value={stationCoverDate}
                    onChange={(e) => setStationCoverDate(e.target.value)}
                    className="m3-input"
                    style={{ width: '100%', height: '34px', padding: '4px 8px', fontSize: '0.84rem', fontWeight: 800, direction: 'ltr', textAlign: 'right', backgroundColor: '#fff' }}
                  />
                  {stationCoverDate && (
                    <div style={{ marginTop: '6px', fontSize: '0.74rem', fontWeight: 700, color: '#92400e' }}>
                      📅 سيتم تحديث تاريخ <strong>الحصة {stationSelectedSessionIdx + 1}</strong> تلقائياً إلى{' '}
                      <strong dir="ltr">{formatToYYYYMMDD(stationCoverDate)}</strong>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  setShowAddStationGroupModal(false);
                  setIsAddGroupModalOpen(true);
                }}
                className="m3-btn m3-btn-text"
                style={{ fontSize: '0.78rem', color: '#059669', display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px' }}
              >
                <FolderPlus size={15} />
                <span>+ إنشاء فوج جديد بالمركز</span>
              </button>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowAddStationGroupModal(false)}
                  className="m3-btn m3-btn-text"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleConfirmAddStationGroup}
                  className="m3-btn m3-btn-primary"
                  style={{ fontWeight: 800 }}
                >
                  تفعيل في المحطة ✓
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREATE NEW GROUP IN CENTER                                         */}
      {/* ========================================================================= */}
      {isAddGroupModalOpen && (
        <AddGroupModal
          onClose={() => {
            setIsAddGroupModalOpen(false);
          }}
        />
      )}

      {/* ========================================================================= */}
      {/* QUICK MODAL 1: ADD STUDENT TO SPECIFIC GROUP                              */}
      {/* ========================================================================= */}
      {quickAddStudentGroupId && (
        <AddStudentModal
          groupId={quickAddStudentGroupId}
          onClose={() => setQuickAddStudentGroupId(null)}
        />
      )}

      {/* ========================================================================= */}
      {/* QUICK MODAL 2: MANUAL ATTENDANCE (WITHOUT CARD)                           */}
      {/* ========================================================================= */}
      {quickManualAttendanceTarget && (() => {
        const targetGid = quickManualAttendanceTarget.groupId;
        const targetSessionIdx = quickManualAttendanceTarget.sessionIndex;
        const targetGroupSheet = data.groupData[targetGid];
        const targetMeta = data.groups.find((g) => g.id === targetGid);
        const groupStudents = (targetGroupSheet?.students || []).filter(
          (s) => !isSummaryRow(s, targetGid) && s.name && s.name.trim()
        );

        // Gather candidates
        let candidates: Array<{ student: StudentRecord; homeGid: string; isCurrentGroup: boolean }> = [];
        if (manualSearchCenterWide) {
          Object.keys(data.groupData).forEach((gid) => {
            const gSheet = data.groupData[gid];
            if (gSheet && gSheet.students) {
              gSheet.students.forEach((s) => {
                if (!isSummaryRow(s, gid) && s.name && s.name.trim()) {
                  candidates.push({
                    student: s,
                    homeGid: gid,
                    isCurrentGroup: gid === targetGid
                  });
                }
              });
            }
          });
        } else {
          candidates = groupStudents.map((s) => ({
            student: s,
            homeGid: targetGid,
            isCurrentGroup: true
          }));
        }

        // Search filter
        const query = manualAttendanceSearch.trim();
        const normQuery = normalizeArabicName(query);
        let list = candidates;
        if (query) {
          list = list.filter(({ student }) => {
            const normName = normalizeArabicName(student.name);
            const phoneMatch = student.phone && student.phone.includes(query);
            const barcodeMatch = student.barcode && student.barcode.toLowerCase().includes(query.toLowerCase());
            return normName.includes(normQuery) || phoneMatch || barcodeMatch;
          });
        }

        // Tab filter for current group
        if (!manualSearchCenterWide) {
          if (manualAttendanceFilter === 'unmarked') {
            list = list.filter(({ student }) => {
              const att = student.attendance?.[targetSessionIdx];
              return att !== 'P' && att !== 'ح' && att !== 'C' && att !== 'M' && att !== 'م';
            });
          } else if (manualAttendanceFilter === 'present') {
            list = list.filter(({ student }) => {
              const att = student.attendance?.[targetSessionIdx];
              return att === 'P' || att === 'ح';
            });
          } else if (manualAttendanceFilter === 'debt') {
            list = list.filter(({ student }) => student.debt > 0);
          }
        }

        const presentCount = groupStudents.filter((s) => s.attendance?.[targetSessionIdx] === 'P' || s.attendance?.[targetSessionIdx] === 'ح').length;
        const debtCount = groupStudents.filter((s) => s.debt > 0).length;
        const unmarkedCount = groupStudents.length - presentCount;

        return (
          <div
            className="m3-dialog-backdrop"
            style={{ zIndex: 125, backgroundColor: 'rgba(0,0,0,0.65)' }}
            onClick={() => setQuickManualAttendanceTarget(null)}
          >
            <div
              className="m3-dialog"
              style={{
                maxWidth: '640px',
                width: '95%',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                padding: 0,
                overflow: 'hidden'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                style={{
                  padding: '14px 20px',
                  backgroundColor: 'var(--md-sys-color-surface-container)',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '36px',
                      height: '36px',
                      borderRadius: '50%',
                      backgroundColor: '#ecfdf5',
                      color: '#059669',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <UserCheck size={20} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800 }}>
                      تسجيل حضور تلميذ بدون بطاقة (يدوياً)
                    </h3>
                    <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                      فوج <strong style={{ color: 'var(--md-sys-color-primary)' }}>{targetGid}</strong> • الحصة <strong>{targetSessionIdx + 1}</strong> • {targetGroupSheet?.subject || targetMeta?.subject || ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickManualAttendanceTarget(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--md-sys-color-on-surface-variant)', padding: '6px' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Toast message if action taken */}
              {manualAttendanceToast && (
                <div
                  style={{
                    padding: '8px 16px',
                    backgroundColor: manualAttendanceToast.isDebt ? '#fef3c7' : '#ecfdf5',
                    color: manualAttendanceToast.isDebt ? '#92400e' : '#065f46',
                    borderBottom: `1px solid ${manualAttendanceToast.isDebt ? '#fde68a' : '#a7f3d0'}`,
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  {manualAttendanceToast.isDebt ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
                  <span>
                    {manualAttendanceToast.isDebt
                      ? `تم تسجيل حضور "${manualAttendanceToast.name}" بنجاح، وتوجيهه لقائمة الانتظار على اليسار لتسوية الدين المستحق!`
                      : `تم تسجيل حضور "${manualAttendanceToast.name}" بنجاح (مسدد بالكامل ✓)`}
                  </span>
                </div>
              )}

              {/* Search & Filter Toolbar */}
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--md-sys-color-outline-variant)', backgroundColor: 'var(--md-sys-color-surface-container-lowest)' }}>
                <div style={{ position: 'relative', marginBottom: '10px' }}>
                  <input
                    type="text"
                    value={manualAttendanceSearch}
                    onChange={(e) => setManualAttendanceSearch(e.target.value)}
                    placeholder="ابحث بالاسم، اللقب، رقم الهاتف، أو الباركود..."
                    className="m3-input"
                    style={{ width: '100%', height: '36px', paddingRight: '32px', fontSize: '0.85rem' }}
                    autoFocus
                  />
                  <Search
                    size={16}
                    style={{ position: 'absolute', right: '10px', top: '10px', color: 'var(--md-sys-color-outline)' }}
                  />
                  {manualAttendanceSearch && (
                    <button
                      type="button"
                      onClick={() => setManualAttendanceSearch('')}
                      style={{ position: 'absolute', left: '10px', top: '8px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--md-sys-color-outline)' }}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  {!manualSearchCenterWide ? (
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => setManualAttendanceFilter('all')}
                        className="m3-chip"
                        style={{
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          backgroundColor: manualAttendanceFilter === 'all' ? 'var(--md-sys-color-primary-container)' : 'transparent',
                          color: manualAttendanceFilter === 'all' ? 'var(--md-sys-color-on-primary-container)' : 'var(--md-sys-color-on-surface)'
                        }}
                      >
                        الكل ({groupStudents.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setManualAttendanceFilter('unmarked')}
                        className="m3-chip"
                        style={{
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          backgroundColor: manualAttendanceFilter === 'unmarked' ? '#e0f2fe' : 'transparent',
                          color: manualAttendanceFilter === 'unmarked' ? '#0369a1' : 'var(--md-sys-color-on-surface)'
                        }}
                      >
                        لم يسجلوا بعد ({unmarkedCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setManualAttendanceFilter('present')}
                        className="m3-chip"
                        style={{
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          backgroundColor: manualAttendanceFilter === 'present' ? '#f0fdf4' : 'transparent',
                          color: manualAttendanceFilter === 'present' ? '#166534' : 'var(--md-sys-color-on-surface)'
                        }}
                      >
                        حاضرون ({presentCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setManualAttendanceFilter('debt')}
                        className="m3-chip"
                        style={{
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          backgroundColor: manualAttendanceFilter === 'debt' ? '#fee2e2' : 'transparent',
                          color: manualAttendanceFilter === 'debt' ? '#991b1b' : 'var(--md-sys-color-on-surface)'
                        }}
                      >
                        عليهم دين ({debtCount})
                      </button>
                    </div>
                  ) : (
                    <span style={{ fontSize: '0.76rem', color: 'var(--md-sys-color-primary)', fontWeight: 800 }}>
                      عرض نتائج البحث في جميع أفواج المركز
                    </span>
                  )}

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={manualSearchCenterWide}
                      onChange={(e) => setManualSearchCenterWide(e.target.checked)}
                      style={{ cursor: 'pointer' }}
                    />
                    <span>البحث في كل المركز 🌐</span>
                  </label>
                </div>
              </div>

              {/* Student List */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {list.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--md-sys-color-outline)' }}>
                    <UserX size={36} style={{ margin: '0 auto 8px', opacity: 0.5 }} />
                    <p style={{ margin: 0, fontWeight: 700 }}>لم يتم العثور على أي تلميذ مطابق</p>
                    <p style={{ margin: '4px 0 12px', fontSize: '0.78rem' }}>
                      {!manualSearchCenterWide ? 'جرب تفعيل "البحث في كل المركز 🌐" أو إضافة التلميذ للفوج' : 'تأكد من كتابة الاسم بالشكل الصحيح'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setQuickManualAttendanceTarget(null);
                        setQuickAddStudentGroupId(targetGid);
                      }}
                      className="m3-btn m3-btn-tonal m3-btn-sm"
                      style={{ fontWeight: 800 }}
                    >
                      <UserPlus size={14} style={{ marginLeft: '4px' }} />
                      <span>+ إضافة تلميذ جديد لفوج {targetGid}</span>
                    </button>
                  </div>
                ) : (
                  list.map(({ student, homeGid, isCurrentGroup }) => {
                    const isPresent = isCurrentGroup && (student.attendance?.[targetSessionIdx] === 'P' || student.attendance?.[targetSessionIdx] === 'ح');
                    const isAbsent = isCurrentGroup && (student.attendance?.[targetSessionIdx] === 'A' || student.attendance?.[targetSessionIdx] === 'غ');
                    const isCovering = isCurrentGroup && (student.attendance?.[targetSessionIdx] === 'C' || student.attendance?.[targetSessionIdx] === 'M' || student.attendance?.[targetSessionIdx] === 'م');
                    const hasDebt = student.debt > 0;
                    const isFree = student.discount === '0';

                    return (
                      <div
                        key={`${homeGid}-${student.rowId}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 14px',
                          borderRadius: 'var(--md-shape-sm)',
                          backgroundColor: isPresent ? '#f0fdf4' : 'var(--md-sys-color-surface-container-lowest)',
                          border: isPresent ? '1.5px solid #86efac' : '1px solid var(--md-sys-color-outline-variant)',
                          gap: '12px'
                        }}
                      >
                        {/* Student Details */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--md-sys-color-on-surface)' }}>
                              {student.name}
                            </span>
                            {!isCurrentGroup && (
                              <span
                                className="m3-chip"
                                style={{ fontSize: '0.7rem', padding: '1px 6px', backgroundColor: '#e0e7ff', color: '#3730a3', fontWeight: 800 }}
                              >
                                فوج {homeGid}
                              </span>
                            )}
                            {isPresent && (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                  fontSize: '0.72rem',
                                  fontWeight: 800,
                                  color: '#166534',
                                  backgroundColor: '#dcfce7',
                                  padding: '1px 6px',
                                  borderRadius: '4px'
                                }}
                              >
                                <Check size={12} />
                                حاضر (الحصة {targetSessionIdx + 1})
                              </span>
                            )}
                            {isAbsent && (
                              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#b91c1c', backgroundColor: '#fee2e2', padding: '1px 6px', borderRadius: '4px' }}>
                                مسجل غائب
                              </span>
                            )}
                            {isCovering && (
                              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#b45309', backgroundColor: '#fef3c7', padding: '1px 6px', borderRadius: '4px' }}>
                                حصة تعويض
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '3px', fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)', flexWrap: 'wrap' }}>
                            {student.phone && <span>📞 {student.phone}</span>}
                            {student.barcode && <span>💳 {student.barcode}</span>}
                            {isFree ? (
                              <span style={{ color: '#2563eb', fontWeight: 700 }}>معفى 100%</span>
                            ) : hasDebt ? (
                              <span style={{ color: '#dc2626', fontWeight: 800 }}>⚠️ دين: {student.debt.toLocaleString()} دج</span>
                            ) : (
                              <span style={{ color: '#16a34a', fontWeight: 700 }}>✓ مسدد</span>
                            )}
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {isCurrentGroup ? (
                            isPresent ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '0.78rem', color: '#166534', fontWeight: 800 }}>
                                  ✓ مسجل حاضر
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateAttendance(targetGid, student.rowId, targetSessionIdx, '');
                                    playWarningAlert();
                                    setManualAttendanceToast(null);
                                  }}
                                  className="m3-btn m3-btn-text m3-btn-sm"
                                  style={{ color: 'var(--md-sys-color-error)', fontSize: '0.7rem', padding: '2px 6px' }}
                                  title="إلغاء الحضور"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  proceedToPaymentCheck(student, targetGid, targetSessionIdx, false);
                                  const effectiveDebt = student.debt > 0 || (student.totalReceived || 0) === 0;
                                  setManualAttendanceToast({
                                    name: student.name,
                                    isDebt: effectiveDebt && student.discount !== '0'
                                  });
                                }}
                                className="m3-btn m3-btn-primary m3-btn-sm"
                                style={{ fontWeight: 800, fontSize: '0.78rem', padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              >
                                <Check size={14} />
                                <span>تسجيل حاضر</span>
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                recordCoverAttendance(targetGid, homeGid, student.rowId, targetSessionIdx, 0, undefined, {
                                  name: student.name,
                                  barcode: student.barcode
                                });
                                recordScanToLog({
                                  groupId: targetGid,
                                  sessionIndex: targetSessionIdx,
                                  studentRowId: student.rowId,
                                  studentName: student.name,
                                  barcode: student.barcode || '',
                                  dateStr: new Date().toISOString().split('T')[0],
                                  timeStr: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' }),
                                  status: 'M',
                                  isCover: true
                                });
                                playSuccessChime();
                                setRecentScans((prev) => [
                                  {
                                    id: `${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
                                    studentName: student.name,
                                    groupId: targetGid,
                                    sessionIndex: targetSessionIdx,
                                    status: 'C',
                                    time: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })
                                  },
                                  ...prev.slice(0, 9)
                                ]);
                                setManualAttendanceToast({
                                  name: student.name,
                                  isDebt: false
                                });
                              }}
                              className="m3-btn m3-btn-tonal m3-btn-sm"
                              style={{ fontWeight: 800, fontSize: '0.74rem', padding: '4px 10px' }}
                            >
                              <ArrowLeftRight size={13} style={{ marginLeft: '4px' }} />
                              <span>تعويض في {targetGid}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer */}
              <div
                style={{
                  padding: '12px 16px',
                  borderTop: '1px solid var(--md-sys-color-outline-variant)',
                  backgroundColor: 'var(--md-sys-color-surface-container)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setQuickManualAttendanceTarget(null);
                    setQuickAddStudentGroupId(targetGid);
                  }}
                  className="m3-btn m3-btn-text"
                  style={{ fontSize: '0.78rem', color: 'var(--md-sys-color-primary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <UserPlus size={14} />
                  <span>+ إضافة تلميذ جديد لهذا الفوج</span>
                </button>

                <button
                  type="button"
                  onClick={() => setQuickManualAttendanceTarget(null)}
                  className="m3-btn m3-btn-tonal"
                  style={{ fontWeight: 700 }}
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* QUICK MODAL 3: QUICK COVERING (حصة تعويض)                                 */}
      {/* ========================================================================= */}
      {quickCoveringTarget && (() => {
        const targetGid = quickCoveringTarget.groupId;
        const targetSessionIdx = quickCoveringTarget.sessionIndex;
        const targetGroupSheet = data.groupData[targetGid];
        const targetSubject = targetGroupSheet?.subject || '';

        // Gather all students from other groups of the same subject (or all other groups)
        const candidates: Array<{
          student: StudentRecord;
          homeGid: string;
          homeSubject: string;
          teacherName: string;
          missedSessions: number[];
        }> = [];

        Object.keys(data.groupData).forEach((gid) => {
          if (gid === targetGid) return;
          const gSheet = data.groupData[gid];
          if (!gSheet || !gSheet.students) return;
          const gMeta = data.groups.find((g) => g.id === gid);
          const teacher = gMeta?.teacherName || gSheet.teacherName || '';
          const subj = gMeta?.subject || gSheet.subject || '';

          gSheet.students.forEach((s) => {
            if (isSummaryRow(s, gid) || !s.name || !s.name.trim()) return;
            const missed: number[] = [];
            if (Array.isArray(s.attendance)) {
              s.attendance.forEach((att, sIdx) => {
                if (att === 'A' || att === 'غ') {
                  missed.push(sIdx + 1);
                }
              });
            }
            candidates.push({
              student: s,
              homeGid: gid,
              homeSubject: subj,
              teacherName: teacher,
              missedSessions: missed
            });
          });
        });

        // Search query filter
        const query = quickCoveringSearchQuery.trim();
        const normQuery = normalizeArabicName(query);
        let list = candidates;
        if (query) {
          list = list.filter((c) => {
            const normName = normalizeArabicName(c.student.name);
            const phoneMatch = c.student.phone && c.student.phone.includes(query);
            const gidMatch = c.homeGid.toLowerCase().includes(query.toLowerCase());
            return normName.includes(normQuery) || phoneMatch || gidMatch;
          });
        } else {
          // If no query, prioritize students from same subject who missed sessions
          list = list
            .filter((c) => normalizeSubjectName(c.homeSubject) === normalizeSubjectName(targetSubject))
            .sort((a, b) => b.missedSessions.length - a.missedSessions.length)
            .slice(0, 30);
        }

        return (
          <div
            className="m3-dialog-backdrop"
            style={{ zIndex: 125, backgroundColor: 'rgba(0,0,0,0.65)' }}
            onClick={() => setQuickCoveringTarget(null)}
          >
            <div
              className="m3-dialog"
              style={{
                maxWidth: '640px',
                width: '95%',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                padding: 0,
                overflow: 'hidden'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                style={{
                  padding: '14px 20px',
                  backgroundColor: 'var(--md-sys-color-surface-container)',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '36px',
                      height: '36px',
                      borderRadius: '50%',
                      backgroundColor: '#fef3c7',
                      color: '#b45309',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <ArrowLeftRight size={20} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800 }}>
                      تسجيل حصة تعويض (Covering Session)
                    </h3>
                    <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                      الفوج المستهدف: <strong style={{ color: 'var(--md-sys-color-primary)' }}>{targetGid}</strong> • الحصة <strong>{targetSessionIdx + 1}</strong> • مادة <strong>{targetSubject}</strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickCoveringTarget(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--md-sys-color-on-surface-variant)', padding: '6px' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Toast message if action taken */}
              {quickCoveringToast && (
                <div
                  style={{
                    padding: '8px 16px',
                    backgroundColor: '#ecfdf5',
                    color: '#065f46',
                    borderBottom: '1px solid #a7f3d0',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <CheckCircle2 size={16} />
                  <span>{quickCoveringToast}</span>
                </div>
              )}

              {/* Search input & amount input */}
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--md-sys-color-outline-variant)', backgroundColor: 'var(--md-sys-color-surface-container-lowest)' }}>
                <div style={{ position: 'relative', marginBottom: '8px' }}>
                  <input
                    type="text"
                    value={quickCoveringSearchQuery}
                    onChange={(e) => setQuickCoveringSearchQuery(e.target.value)}
                    placeholder="ابحث باسم التلميذ من أي فوج آخر لتسجيله كتعويض..."
                    className="m3-input"
                    style={{ width: '100%', height: '36px', paddingRight: '32px', fontSize: '0.85rem' }}
                    autoFocus
                  />
                  <Search
                    size={16}
                    style={{ position: 'absolute', right: '10px', top: '10px', color: 'var(--md-sys-color-outline)' }}
                  />
                  {quickCoveringSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setQuickCoveringSearchQuery('')}
                      style={{ position: 'absolute', left: '10px', top: '8px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--md-sys-color-outline)' }}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                    💡 يتم ترشيح التلاميذ الغائبين في أفواج مادة <strong>"{targetSubject}"</strong> تلقائياً
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>مبلغ الدفع للتعويض (اختياري):</span>
                    <input
                      type="number"
                      value={quickCoveringPayAmount}
                      onChange={(e) => setQuickCoveringPayAmount(e.target.value)}
                      placeholder="0 دج"
                      className="m3-input"
                      style={{ width: '80px', height: '28px', fontSize: '0.76rem', padding: '2px 6px', textAlign: 'center' }}
                    />
                  </div>
                </div>
              </div>

              {/* Candidate Students List */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {list.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--md-sys-color-outline)' }}>
                    <Search size={36} style={{ margin: '0 auto 8px', opacity: 0.5 }} />
                    <p style={{ margin: 0, fontWeight: 700 }}>لا توجد اقتراحات مطابقة</p>
                    <p style={{ margin: '4px 0 0', fontSize: '0.78rem' }}>اكتب اسم التلميذ في خانة البحث أعلاه</p>
                  </div>
                ) : (
                  list.map(({ student, homeGid, homeSubject, teacherName, missedSessions }) => {
                    const payNum = parseFloat(quickCoveringPayAmount) || 0;
                    return (
                      <div
                        key={`${homeGid}-${student.rowId}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 14px',
                          borderRadius: 'var(--md-shape-sm)',
                          backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          gap: '12px'
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--md-sys-color-on-surface)' }}>
                              {student.name}
                            </span>
                            <span
                              className="m3-chip"
                              style={{ fontSize: '0.7rem', padding: '1px 6px', backgroundColor: '#e0e7ff', color: '#3730a3', fontWeight: 800 }}
                            >
                              فوج {homeGid} ({homeSubject})
                            </span>
                            {missedSessions.length > 0 && (
                              <span
                                style={{
                                  fontSize: '0.7rem',
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  backgroundColor: '#fee2e2',
                                  color: '#b91c1c',
                                  fontWeight: 800
                                }}
                              >
                                غائب في الحصة: {missedSessions.join(', ')}
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '3px', fontSize: '0.74rem', color: 'var(--md-sys-color-on-surface-variant)', flexWrap: 'wrap' }}>
                            <span>الأستاذ: {teacherName || 'غير محدد'}</span>
                            {student.phone && <span>📞 {student.phone}</span>}
                            {student.debt > 0 ? (
                              <span style={{ color: '#dc2626', fontWeight: 700 }}>دين بفوزه: {student.debt.toLocaleString()} دج</span>
                            ) : (
                              <span style={{ color: '#16a34a', fontWeight: 700 }}>مسدد بفوزه ✓</span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            recordCoverAttendance(targetGid, homeGid, student.rowId, targetSessionIdx, payNum, undefined, {
                              name: student.name,
                              barcode: student.barcode
                            });
                            recordScanToLog({
                              groupId: targetGid,
                              sessionIndex: targetSessionIdx,
                              studentRowId: student.rowId,
                              studentName: student.name,
                              barcode: student.barcode || '',
                              dateStr: new Date().toISOString().split('T')[0],
                              timeStr: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' }),
                              status: 'M',
                              isCover: true
                            });
                            playSuccessChime();
                            setRecentScans((prev) => [
                              {
                                id: `${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
                                studentName: student.name,
                                groupId: targetGid,
                                sessionIndex: targetSessionIdx,
                                status: 'C',
                                time: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })
                              },
                              ...prev.slice(0, 9)
                            ]);
                            setQuickCoveringToast(`تم تسجيل حصة تعويض للتلميذ "${student.name}" بنجاح في فوج ${targetGid} ✓`);
                            setTimeout(() => setQuickCoveringToast(null), 4000);
                          }}
                          className="m3-btn m3-btn-sm"
                          style={{
                            backgroundColor: '#fef3c7',
                            color: '#b45309',
                            border: '1px solid #fde68a',
                            fontWeight: 800,
                            fontSize: '0.74rem',
                            padding: '5px 12px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: 'pointer'
                          }}
                        >
                          <ArrowLeftRight size={13} />
                          <span>تسجيل تعويض 🔄</span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer */}
              <div
                style={{
                  padding: '12px 16px',
                  borderTop: '1px solid var(--md-sys-color-outline-variant)',
                  backgroundColor: 'var(--md-sys-color-surface-container)',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  alignItems: 'center'
                }}
              >
                <button
                  type="button"
                  onClick={() => setQuickCoveringTarget(null)}
                  className="m3-btn m3-btn-tonal"
                  style={{ fontWeight: 700 }}
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MULTI-GROUP PAYMENT MODAL (SINGLE SUBJECT OR ALL SUBJECTS)                 */}
      {/* ========================================================================= */}
      {multiPaymentModalConfig?.isOpen && (
        <MultiGroupPaymentModal
          isOpen={multiPaymentModalConfig.isOpen}
          onClose={() => setMultiPaymentModalConfig(null)}
          initialStudent={multiPaymentModalConfig.student}
          initialSubjectFilter={multiPaymentModalConfig.subjectFilter}
          onPaymentSuccess={handleMultiPaymentSuccess}
        />
      )}
    </div>
  );


  if (isScreen) {
    return (
      <div className="scanner-screen-page" style={{ width: '100%', paddingBottom: '32px' }}>
        {modalContent}
      </div>
    );
  }

  return (
    <div className="m3-dialog-backdrop" onClick={onClose} style={{ zIndex: 110 }}>
      {modalContent}
    </div>
  );
}

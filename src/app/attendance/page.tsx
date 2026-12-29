'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useApp, calcStudentFinancesPure } from '../../context/AppContext';
import { AttendanceStatus, StudentRecord, Teacher } from '../../types';
import { useRouter } from 'next/navigation';
import {
  CalendarCheck,
  Search,
  UserPlus,
  Printer,
  Download,
  CheckCircle2,
  XCircle,
  Clock,
  CreditCard,
  Trash2,
  Filter,
  Sparkles,
  ChevronDown,
  Coins,
  Receipt,
  RotateCw,
  Eye,
  EyeOff,
  CheckCheck,
  Scan,
  UserX,
  IdCard,
  ArrowUp,
  X,
  Banknote,
  AlertTriangle,
  RotateCcw,
  ArrowLeftRight,
  ArrowLeft,
  PlayCircle
} from 'lucide-react';
import StudentPaymentModal from '../../components/StudentPaymentModal';
import AddStudentModal from '../../components/AddStudentModal';
import ThermalReceiptsModal from '../../components/ThermalReceiptsModal';
import EditGroupModal from '../../components/EditGroupModal';
import RenewGroupModal from '../../components/RenewGroupModal';
import GroupSearchSelect from '../../components/GroupSearchSelect';
import GroupBadgesModal from '../../components/GroupBadgesModal';
import SecurityPinModal from '../../components/SecurityPinModal';
import HourlyPaymentFilterModal from '../../components/HourlyPaymentFilterModal';
import GroupSessionPaymentsModal from '../../components/GroupSessionPaymentsModal';
import TeacherPaymentModal from '../../components/TeacherPaymentModal';
import ChangeStudentGroupModal from '../../components/ChangeStudentGroupModal';
import { collectTodayAndHourlyPayments } from '../../utils/paymentLogger';
import { normalizeScannedBarcode, normalizeArabicName } from '../../utils/barcodeUtils';
import { rankStudents } from '../../utils/studentSearch';
import {
  isSessionDateToday,
  isGroupToday,
  formatGroupTime,
  getGroupStatus,
  isGroupActive,
  isGroupEnded,
  isSummaryRow,
  isStudentCountedForTeacherPay,
  formatToYYYYMMDD,
  generateSessionDates,
  updateGroupScheduleDates,
  getStudentSessionInfo,
  recalculateSubsequentDates,
  getDefaultSessionIndex,
  isDormantStudent,
  isNeverStartedAtCourseEnd
} from '../../utils/sessionUtils';

export default function AttendancePage() {
  const {
    data,
    selectedGroup,
    setSelectedGroup,
    updateAttendance,
    cycleAttendance,
    markAllPresent,
    deleteStudent,
    resetStudentPayment,
    getGroupStats,
    updateSessionDates,
    endSessionAndMarkAbsent,
    updateGroup,
    activateDormantStudent,
    removeNeverStartedStudents
  } = useApp();

  const router = useRouter();

  const group = data.groupData[selectedGroup] || Object.values(data.groupData)[0];
  const groupStats = getGroupStats(group?.groupId || selectedGroup);

  const handleGoBack = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('groups_last_group_id', group?.groupId || selectedGroup);
    }
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push('/groups');
    }
  };

  // Confirmation state for marking all present in a session
  const [confirmMarkAllSession, setConfirmMarkAllSession] = useState<{
    sessionIndex: number;
    sessionDate: string;
    isAllPresent: boolean;
    studentCount: number;
  } | null>(null);

  useEffect(() => {
    if (!confirmMarkAllSession) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmMarkAllSession(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmMarkAllSession]);

  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [filterDebt, setFilterDebt] = useState<'all' | 'debt' | 'paid' | 'exempt' | 'dormant'>('all');
  // Dormant student activation ("starts attending from session N")
  const [activationTarget, setActivationTarget] = useState<StudentRecord | null>(null);
  const [activationStartIdx, setActivationStartIdx] = useState<number>(0);
  const [activeStudentForPayment, setActiveStudentForPayment] = useState<StudentRecord | null>(null);
  const [actionStudentTarget, setActionStudentTarget] = useState<StudentRecord | null>(null);
  const [isAddStudentOpen, setIsAddStudentOpen] = useState(false);
  const [isThermalModalOpen, setIsThermalModalOpen] = useState(false);
  const [isEditFinancesOpen, setIsEditFinancesOpen] = useState(false);
  const [isRenewModalOpen, setIsRenewModalOpen] = useState(false);
  const [isGroupBadgesModalOpen, setIsGroupBadgesModalOpen] = useState(false);
  const [isEditingDates, setIsEditingDates] = useState(false);
  const [showFinancialStats, setShowFinancialStats] = useState(false);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [isHourlyModalOpen, setIsHourlyModalOpen] = useState(false);
  const [isSessionPaymentsModalOpen, setIsSessionPaymentsModalOpen] = useState(false);
  const [isGroupTeacherPayModalOpen, setIsGroupTeacherPayModalOpen] = useState(false);
  const [studentForGroupChange, setStudentForGroupChange] = useState<StudentRecord | null>(null);
  const [statsDisplayMode, setStatsDisplayMode] = useState<'cumulative' | 'hourly'>('cumulative');
  const [inlineFromTime, setInlineFromTime] = useState('13:00');
  const [inlineToTime, setInlineToTime] = useState('15:00');
  const [inlinePreset, setInlinePreset] = useState('1to3pm');

  // Synchronize URL search params and selectedGroup so browser refresh preserves the exact group sheet
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const qGroup = params.get('group') || params.get('groupId');
    if (qGroup && qGroup.trim()) {
      const cleanQ = qGroup.trim().toUpperCase();
      // Only sync selectedGroup once the group exists in data.groupData; never overwrite
      // the URL's ?group= param with the default fallback (BAC03) while data is still loading.
      if (cleanQ !== selectedGroup && data.groupData[cleanQ]) {
        setSelectedGroup(cleanQ);
      }
      return;
    }

    // No ?group= in URL yet: wait for saved selection in localStorage before defaulting
    const saved = localStorage.getItem('da3m_selected_group_v1')?.trim().toUpperCase();
    const target = saved && data.groupData[saved] ? saved : selectedGroup;
    if (target && target !== selectedGroup) {
      setSelectedGroup(target);
      return;
    }
    if (target) {
      const url = new URL(window.location.href);
      if (url.searchParams.get('group') !== target) {
        url.searchParams.set('group', target);
        window.history.replaceState({}, '', url.toString());
      }
    }
  }, [selectedGroup, setSelectedGroup, data.groupData]);

  // Find assigned teacher for this group
  const currentGroupTeacher = useMemo(() => {
    if (!group) return null;
    const tNorm = normalizeArabicName(group.teacherName || '');
    let found = data.teachers.find((t) => normalizeArabicName(t.name) === tNorm);
    if (!found && (group as any).teacherId) {
      found = data.teachers.find((t) => t.id === (group as any).teacherId);
    }
    if (!found) {
      return {
        id: `T-${group.groupId}`,
        name: group.teacherName || 'أستاذ الفوج',
        subject: group.subject || '',
        paidAmount: 0,
        paymentHistory: []
      } as Teacher;
    }
    return found;
  }, [data.teachers, group]);

  // Calculate teacher financial dues specifically for this group
  const groupTeacherStats = useMemo(() => {
    if (!group) {
      return {
        totalStudents: 0,
        totalTeacherPay: 0,
        totalCollectedInGroups: 0,
        groups: []
      };
    }
    const realStudents = (group.students || []).filter((s) => !isSummaryRow(s, group.groupId));
    const eligibleStudents = realStudents.filter((s) =>
      isStudentCountedForTeacherPay(s, group.groupId)
    );
    let totalTeacherPay = 0;
    let totalCollected = 0;
    realStudents.forEach((s) => {
      totalTeacherPay += s.teacherPay || 0;
      totalCollected += s.totalReceived || 0;
    });

    return {
      totalStudents: eligibleStudents.length,
      totalTeacherPay,
      totalCollectedInGroups: totalCollected,
      groups: [group]
    };
  }, [group]);

  // Calculate live hourly payments for today and selected hours in this group
  const inlineHourlySummary = React.useMemo(() => {
    return collectTodayAndHourlyPayments(data, {
      dateStr: formatToYYYYMMDD(new Date()),
      fromTime: inlineFromTime,
      toTime: inlineToTime,
      groupId: group?.groupId || selectedGroup
    });
  }, [data, inlineFromTime, inlineToTime, group?.groupId, selectedGroup]);
  const [editableDates, setEditableDates] = useState<string[]>(
    group?.sessionDates || ['حصة 1', 'حصة 2', 'حصة 3', 'حصة 4']
  );
  const [autoCascadeDates, setAutoCascadeDates] = useState(true);

  // Sticky Floating Header on scroll
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 150);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Automated Absence Tracking: End Session action
  const handleEndSession = (sessionIndex: number) => {
    const sessionLabel = group.sessionDates[sessionIndex] || `حصة ${sessionIndex + 1}`;
    if (
      confirm(
        `هل أنت متأكد من إنهاء "${sessionLabel}" للفوج (${group.groupId})؟\n\nتنبيه: سيتم تلقائياً رصد جميع التلاميذ المسجلين في هذا الفوج الذين لم يمسحوا بطاقاتهم كـ "غائب (A)" مع إعادة احتساب ديونهم المالية فوراً.`
      )
    ) {
      const res = endSessionAndMarkAbsent(group.groupId, sessionIndex);
      alert(
        `تم إنهاء الحصة بنجاح:\n✓ الحاضرون: ${res.presentCount}\n✓ في حصة تعويض: ${res.makeupCount}\n✓ تم تسجيلهم غياب تلقائي (A): ${res.absentCount}`
      );
    }
  };

  // Sync editableDates whenever group changes
  React.useEffect(() => {
    if (group?.sessionDates) {
      setEditableDates(group.sessionDates);
    }
  }, [group?.groupId, group?.sessionDates]);

  const realStudents = React.useMemo(() => {
    if (!group) return [];
    return (group.students || []).filter((s) => !isSummaryRow(s, group.groupId));
  }, [group?.students, group?.groupId]);

  const todaySessionIndex = (group?.sessionDates || []).findIndex((d) => isSessionDateToday(formatToYYYYMMDD(d) || d));

  // Dynamic Session Attendance Stats Selector (defaults to today or latest session with attendance)
  const [selectedSessionStatsIndex, setSelectedSessionStatsIndex] = useState<number>(() => {
    if (!group) return 0;
    return todaySessionIndex !== -1 ? todaySessionIndex : getDefaultSessionIndex(group, new Date());
  });

  // Keep selectedSessionStatsIndex in sync when group changes
  React.useEffect(() => {
    if (group?.sessionDates) {
      const todayIdx = group.sessionDates.findIndex((d) => isSessionDateToday(formatToYYYYMMDD(d) || d));
      const defaultIdx = todayIdx !== -1 ? todayIdx : getDefaultSessionIndex(group, new Date());
      setSelectedSessionStatsIndex(defaultIdx >= 0 && defaultIdx < group.sessionDates.length ? defaultIdx : 0);
    }
  }, [group?.groupId, group?.sessionDates]);

  // Filter students (supports Name, Student ID / Barcode, Phone)
  // Results are ranked by relevance so the searched student always appears at the top.
  const debtFilteredStudents = realStudents.filter((s) => {
    if (filterDebt === 'debt') return s.debt > 0;
    if (filterDebt === 'paid') return s.debt === 0 && s.fee > 0;
    if (filterDebt === 'exempt') return s.discount === '0';
    if (filterDebt === 'dormant') return isDormantStudent(s);
    return true;
  });
  const filteredStudents = searchQuery.trim()
    ? rankStudents(debtFilteredStudents, searchQuery, (s) => ({
        name: s.name,
        phone: s.phone,
        barcodes: [s.barcode],
        rowIds: [s.rowId]
      }))
    : debtFilteredStudents;

  // Calculate live aggregate attendance statistics for the selected session
  const sessionAttendanceStats = React.useMemo(() => {
    if (!group || selectedSessionStatsIndex < 0) {
      return { present: 0, absent: 0, makeup: 0, unmarked: 0, total: 0, rate: 0 };
    }
    const baseStudents = filteredStudents.length > 0 ? filteredStudents : realStudents;
    // Dormant (never-started) students are not part of the group headcount
    const activeOnly = baseStudents.filter((s) => !isDormantStudent(s));
    const targetStudents = activeOnly.length > 0 ? activeOnly : baseStudents;
    let present = 0;
    let absent = 0;
    let makeup = 0;
    let unmarked = 0;

    targetStudents.forEach((s) => {
      const val = s.attendance?.[selectedSessionStatsIndex];
      const st = typeof val === 'string' ? val.trim().toUpperCase() : '';
      if (st === 'P' || st === 'ح' || st === 'C') present++;
      else if (st === 'A' || st === 'غ') absent++;
      else if (st === 'M' || st === 'م') makeup++;
      else unmarked++;
    });

    const total = targetStudents.length;
    const rate = total > 0 ? Math.round((present / total) * 100) : 0;
    return { present, absent, makeup, unmarked, total, rate };
  }, [group, selectedSessionStatsIndex, filteredStudents, realStudents]);

  // IMPORTANT: keep this early return AFTER every hook call (Rules of Hooks).
  if (!group) {
    return <div>لم يتم العثور على الفوج المطلوب.</div>;
  }

  // ---- Dormant / never-started students ----
  const activationCycleSessions = group.sessionCount || group.sessionDates?.length || 4;
  const defaultActivationIdx = (() => {
    if (todaySessionIndex !== -1 && todaySessionIndex < activationCycleSessions) return todaySessionIndex;
    const todayStr = formatToYYYYMMDD(new Date());
    const upcoming = (group.sessionDates || []).findIndex((d) => {
      const f = formatToYYYYMMDD(d);
      return Boolean(f) && f >= todayStr;
    });
    if (upcoming !== -1 && upcoming < activationCycleSessions) return upcoming;
    return Math.max(0, activationCycleSessions - 1);
  })();
  const groupIsEndedForCleanup = isGroupEnded(group, undefined, data.pricingTiers);
  const neverStartedCount = groupIsEndedForCleanup
    ? realStudents.filter((s) => isNeverStartedAtCourseEnd(s)).length
    : 0;
  const activationPreview = activationTarget
    ? calcStudentFinancesPure(
        { ...activationTarget, startSessionIndex: activationStartIdx },
        group.type,
        data.pricingTiers,
        group
      )
    : null;


  // Save session dates (with explicit confirmation so dates are never changed by mistake)
  const handleSaveDates = () => {
    const formatted = editableDates.map((d) => formatToYYYYMMDD(d) || d);
    const oldFormatted = (group.sessionDates || []).map((d) => formatToYYYYMMDD(d) || d);
    const hasChanged =
      formatted.length !== oldFormatted.length ||
      formatted.some((d, idx) => d !== oldFormatted[idx]);

    if (hasChanged) {
      const confirmed = window.confirm(
        `هل أنت متأكد من تغيير تواريخ الحصص للفوج (${group.groupId})؟\n\n` +
          `التواريخ السابقة: ${oldFormatted.join(' ، ')}\n` +
          `التواريخ الجديدة: ${formatted.join(' ، ')}`
      );
      if (!confirmed) return;
    }

    updateSessionDates(group.groupId, formatted);
    setEditableDates(formatted);
    setIsEditingDates(false);
  };

  // Cascade recalculation of subsequent dates when session date at index `idx` changes
  const handleDateChange = (idx: number, newDateVal: string, isFinalDate: boolean = false) => {
    const groupMeta = data.groups.find((g) => g.id === group.groupId);
    const effectiveDay1 = groupMeta?.day1 || group.day1 || 'السبت';
    const effectiveDay2 = groupMeta?.day2 || group.day2;

    if (autoCascadeDates) {
      if (isFinalDate) {
        const next = recalculateSubsequentDates(editableDates, idx, newDateVal, effectiveDay1, effectiveDay2);
        setEditableDates(next);
      } else {
        const clean = formatToYYYYMMDD(newDateVal);
        const isComplete = /^\d{4}\/\d{2}\/\d{2}$/.test(clean);
        if (isComplete) {
          const next = recalculateSubsequentDates(editableDates, idx, clean, effectiveDay1, effectiveDay2);
          setEditableDates(next);
        } else {
          const next = [...editableDates];
          next[idx] = newDateVal;
          setEditableDates(next);
        }
      }
    } else {
      const next = [...editableDates];
      next[idx] = isFinalDate ? (formatToYYYYMMDD(newDateVal) || newDateVal) : newDateVal;
      setEditableDates(next);
    }
  };

  // Auto-generate weekly dates in YYYY/MM/DD for this group based on Session 1's date (if entered) or historical sessions
  const handleAutoGenerateDates = () => {
    const groupMeta = data.groups.find((g) => g.id === group.groupId);
    const day = groupMeta?.day1 || group.day1 || 'السبت';
    const day2 = groupMeta?.day2 || group.day2;
    const firstClean = formatToYYYYMMDD(editableDates[0] || '');
    if (firstClean && /^\d{4}\/\d{2}\/\d{2}$/.test(firstClean)) {
      const cascaded = recalculateSubsequentDates(editableDates, 0, firstClean, day, day2);
      setEditableDates(cascaded);
      return;
    }
    const generated = updateGroupScheduleDates({
      currentDates: editableDates,
      totalSessions: editableDates.length || group.sessionCount || 4,
      newDay1: day,
      newDay2: day2,
      students: group.students
    });
    setEditableDates(generated);
  };

  // Generate new upcoming dates for this group (preserving historical completed sessions)
  const handleGenerateNewUpcomingDates = () => {
    const groupMeta = data.groups.find((g) => g.id === group.groupId);
    const day = groupMeta?.day1 || group.day1 || 'السبت';
    const day2 = groupMeta?.day2 || group.day2;
    const generated = updateGroupScheduleDates({
      currentDates: editableDates,
      totalSessions: editableDates.length || group.sessionCount || 4,
      newDay1: day,
      newDay2: day2,
      students: group.students
    });
    setEditableDates(generated);
  };

  const handleAddSession = () => {
    let nextDateStr = '';
    const lastDate = editableDates[editableDates.length - 1];
    if (lastDate) {
      const groupMeta = data.groups.find((g) => g.id === group.groupId);
      const effectiveDay1 = groupMeta?.day1 || group.day1 || 'السبت';
      const effectiveDay2 = groupMeta?.day2 || group.day2;
      const rec = recalculateSubsequentDates([lastDate, ''], 0, lastDate, effectiveDay1, effectiveDay2);
      nextDateStr = rec[1];
    }
    if (!nextDateStr) {
      nextDateStr = formatToYYYYMMDD(new Date());
    }
    setEditableDates([...editableDates, nextDateStr]);
  };

  const handleRemoveSession = () => {
    if (editableDates.length <= 1) return;
    setEditableDates(editableDates.slice(0, -1));
  };

  // Export to CSV
  const handleExportCsv = () => {
    const sessionHeaders = group.sessionDates.map((d, i) => formatToYYYYMMDD(d) || `حصة ${i + 1}`);
    const headers = [
      '#',
      'الاسم واللقب',
      'الهاتف',
      ...sessionHeaders,
      'التخفيض',
      'المجموع',
      'مجموع المستلم',
      'مجموع الأستاذ',
      'المدرسة',
      'الدين',
      'مجموع الحضور'
    ];

    const rows = realStudents.map((s, idx) => {
      const attCells = group.sessionDates.map((_, i) => s.attendance[i] || '');
      return [
        idx + 1,
        `"${s.name}"`,
        `"${s.phone}"`,
        ...attCells,
        `"${s.discount}"`,
        s.fee,
        s.totalReceived,
        s.teacherPay,
        s.schoolEarn,
        s.debt,
        s.totalAttendance
      ];
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `حضور_فوج_${group.groupId}_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Sticky Floating Bar on Scroll (Always keeps Add Student, Group Info, Attendance Count & Print Worksheet) */}
      {isScrolled && (
        <div
          className="no-print"
          style={{
            position: 'fixed',
            top: '64px',
            insetInlineStart: '88px',
            insetInlineEnd: 0,
            zIndex: 45,
            backgroundColor: 'var(--md-sys-color-surface-container)',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.1)',
            padding: '7px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backdropFilter: 'blur(8px)',
            animation: 'fadeIn 0.2s ease-in-out'
          }}
        >
          {/* Right Section (in RTL): Essential Group Info & Session Attendance */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, overflow: 'hidden' }}>
            {/* Group ID & Subject Pill */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: 'var(--md-sys-color-surface-container-high)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                padding: '3px 10px',
                borderRadius: '8px',
                whiteSpace: 'nowrap'
              }}
            >
              <strong style={{ fontSize: '0.85rem', color: 'var(--md-sys-color-on-surface)' }}>
                فوج {group.groupId}
              </strong>
              <span style={{ fontSize: '0.78rem', color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
                ({group.subject})
              </span>
            </div>

            {/* Teacher, Day & Time */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.78rem',
                color: 'var(--md-sys-color-on-surface-variant)',
                whiteSpace: 'nowrap'
              }}
            >
              <span>|</span>
              <span>الأستاذ: <strong style={{ color: 'var(--md-sys-color-on-surface)' }}>{group.teacherName}</strong></span>
              <span>|</span>
              <span>التوقيت: <strong>{group.day1} ({formatGroupTime(group.time1) || 'صباحاً'})</strong></span>
            </div>

            {/* Number of students who attend the session */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: '#dcfce7',
                color: '#15803d',
                border: '1px solid #86efac',
                padding: '3px 10px',
                borderRadius: 'var(--md-shape-full)',
                fontSize: '0.78rem',
                fontWeight: 800,
                whiteSpace: 'nowrap'
              }}
              title={`إحصائيات الحصة ${selectedSessionStatsIndex + 1}: ${sessionAttendanceStats.present} حاضر من أصل ${sessionAttendanceStats.total}`}
            >
              <span>الحصة {selectedSessionStatsIndex + 1}:</span>
              <strong style={{ fontSize: '0.88rem' }}>{sessionAttendanceStats.present}</strong>
              <span style={{ fontSize: '0.7rem', opacity: 0.85 }}>/ {sessionAttendanceStats.total} حاضر</span>
              {sessionAttendanceStats.absent > 0 && (
                <span style={{ marginInlineStart: '4px', color: '#b91c1c' }}>
                  ({sessionAttendanceStats.absent} غائب)
                </span>
              )}
            </div>
          </div>

          {/* Left Section (in RTL): Print Worksheet, ADD STUDENT (Sticky!), and Scroll Top */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, whiteSpace: 'nowrap' }}>
            {/* Print Worksheet Link */}
            <Link
              href="/print"
              className="m3-btn m3-btn-outlined m3-btn-sm"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                height: '34px',
                padding: '0 12px',
                fontSize: '0.8rem',
                fontWeight: 700,
                borderRadius: 'var(--md-shape-full)',
                textDecoration: 'none',
                whiteSpace: 'nowrap'
              }}
              title="طباعة كشف الحضور لهذا الفوج (Worksheet / Roster)"
            >
              <Printer size={15} />
              <span>طباعة الكشف</span>
            </Link>

            {/* The primary requested ALWAYS VISIBLE Add Student button! */}
            <button
              onClick={() => setIsAddStudentOpen(true)}
              className="m3-btn m3-btn-primary m3-btn-sm"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                height: '34px',
                padding: '0 14px',
                fontSize: '0.82rem',
                fontWeight: 800,
                borderRadius: 'var(--md-shape-full)',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(0, 99, 155, 0.4)',
                whiteSpace: 'nowrap'
              }}
              title="إضافة تلميذ جديد لهذا الفوج"
            >
              <UserPlus size={16} />
              <span>إضافة تلميذ</span>
            </button>

            {/* Smooth Scroll Back to Top */}
            <button
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="m3-btn m3-btn-tonal m3-btn-sm"
              style={{
                width: '34px',
                height: '34px',
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 'var(--md-shape-full)',
                cursor: 'pointer'
              }}
              title="الرجوع إلى أعلى الصفحة"
            >
              <ArrowUp size={16} />
            </button>
          </div>
        </div>
      )}
      {/* Top Header & Group Selector Bar */}
      <div
        className="m3-card"
        style={{
          padding: '20px 24px',
          backgroundColor: 'var(--md-sys-color-surface-container-low)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px'
        }}
      >
        {/* Row 1: Quick Search & Group info on Right, Back Arrow Button on Left */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '16px',
            width: '100%'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
            <GroupSearchSelect
              selectedGroupId={group.groupId}
              onSelectGroup={(newGroupId) => {
                setSelectedGroup(newGroupId);
                const selectedG = data.groupData[newGroupId];
                if (selectedG) setEditableDates(selectedG.sessionDates);
              }}
              label="اختر الفوج الدراسي (بحث سريع):"
              placeholder="ابحث برمز الفوج، المادة، أو الأستاذ..."
              width="320px"
            />

          <div
            style={{
              paddingInlineStart: '16px',
              borderInlineStart: '1px solid var(--md-sys-color-outline-variant)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)' }}>
                فوج {group.groupId}
              </h2>
              {/* Group Active / Inactive Status */}
              {(() => {
                const groupMeta = data.groups.find((g) => g.id === group.groupId) || {
                  id: group.groupId,
                  type: group.type,
                  sessionCount: group.sessionCount,
                  isVip: group.isVip,
                  teacherId: '',
                  teacherName: group.teacherName,
                  subject: group.subject,
                  day1: group.day1,
                  time1: group.time1
                };
                const statusInfo = getGroupStatus(groupMeta, group, data.pricingTiers);
                return statusInfo.status === 'active' ? (
                  <span
                    className="m3-chip"
                    style={{
                      backgroundColor: 'var(--status-present-container)',
                      color: 'var(--status-present)',
                      fontWeight: 800,
                      fontSize: '0.75rem',
                      padding: '2px 8px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                    title={`فوج نشط - أنجز ${statusInfo.currentSession} من أصل ${statusInfo.totalSessions} حصص`}
                  >
                    <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--status-present)' }} />
                    <span>نشط ({statusInfo.currentSession}/{statusInfo.totalSessions})</span>
                  </span>
                ) : (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span
                      className="m3-chip"
                      style={{
                        backgroundColor: 'var(--md-sys-color-surface-container-highest)',
                        color: 'var(--md-sys-color-outline)',
                        fontWeight: 800,
                        fontSize: '0.75rem',
                        padding: '2px 8px',
                        border: '1px solid var(--md-sys-color-outline-variant)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                      title={`فوج غير نشط - بلغ آخر حصة (${statusInfo.totalSessions}/${statusInfo.totalSessions})`}
                    >
                      <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--md-sys-color-outline)' }} />
                      <span>غير نشط • مكتمل ({statusInfo.totalSessions}/{statusInfo.totalSessions})</span>
                    </span>

                    {/* New button next to status to open new group */}
                    <button
                      type="button"
                      onClick={() => setIsRenewModalOpen(true)}
                      className="m3-btn m3-btn-primary m3-btn-sm"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '0.78rem',
                        padding: '4px 12px',
                        fontWeight: 800,
                        borderRadius: 'var(--md-shape-full)',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
                        cursor: 'pointer'
                      }}
                      title="فتح دورة جديدة للفوج بمعرّف جديد ونقل تلاميذ الحصة الأولى تلقائياً"
                    >
                      <RotateCw size={13} />
                      <span>فتح فوج جديد (دورة جديدة) 🔁</span>
                    </button>
                  </div>
                );
              })()}
              {isGroupToday(group, group) && (
                <span
                  className="m3-chip"
                  style={{
                    backgroundColor: 'var(--status-present-container)',
                    color: 'var(--status-present)',
                    fontWeight: 800,
                    border: '1px solid var(--status-present)',
                    padding: '2px 8px'
                  }}
                >
                  موعد اليوم ★
                </span>
              )}
              {group.isVip && <span className="m3-chip m3-chip-vip">VIP خاص</span>}
              {group.ggid && (
                <span
                  className="m3-chip"
                  style={{
                    backgroundColor: '#e0f2fe',
                    color: '#0369a1',
                    fontWeight: 800,
                    fontSize: '0.75rem',
                    fontFamily: 'monospace',
                    padding: '2px 8px',
                    border: '1px solid #bae6fd'
                  }}
                  title={`معرف السلسلة (GGID): ${group.ggid}`}
                >
                  {group.ggid}
                </span>
              )}
              <span
                style={{
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  backgroundColor: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                  padding: '2px 8px',
                  borderRadius: 'var(--md-shape-sm)'
                }}
              >
                {group.type}
              </span>
              <span
                className="m3-chip"
                style={{
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  padding: '2px 8px',
                  backgroundColor: 'var(--md-sys-color-surface-container-high)',
                  color: 'var(--md-sys-color-on-surface)'
                }}
              >
                👥 {realStudents.length} تلميذ
              </span>

              {/* Group rates breakdown badge & edit trigger */}
              {(() => {
                const tier = data.pricingTiers.find((t) => t.id === group.type);
                const fee = group.studentFee ?? tier?.price ?? (group.type.includes('10000') ? 10000 : 2500);
                const teacherRate = group.teacherPayPerStudent ?? tier?.teacherRate ?? (group.type.includes('10000') ? 7500 : 1500);
                const schoolRate = group.schoolSharePerStudent ?? tier?.schoolRate ?? (fee - teacherRate);

                return (
                  <button
                    type="button"
                    onClick={() => setIsEditFinancesOpen(true)}
                    className="m3-btn-text"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      backgroundColor: 'var(--md-sys-color-surface-container)',
                      padding: '3px 10px',
                      borderRadius: 'var(--md-shape-sm)',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: '1px solid var(--md-sys-color-outline-variant)'
                    }}
                    title="تعديل جميع معلومات ومستحقات هذا الفوج"
                  >
                    <Coins size={14} color="var(--md-sys-color-primary)" />
                    <span>تسعيرة التلميذ:</span>
                    <span style={{ color: 'var(--md-sys-color-primary)' }}>{fee.toLocaleString()} دج</span>
                    <span style={{ textDecoration: 'underline', color: 'var(--md-sys-color-primary)', marginInlineStart: '4px' }}>تعديل الفوج ✏️</span>
                  </button>
                );
              })()}

              {/* Auto-Renew (Auto-Create New ID after 48h) Status Selector */}
              <select
                value={group.autoRenew === false ? 'disabled' : 'enabled'}
                onChange={(e) => {
                  const enabled = e.target.value === 'enabled';
                  updateGroup(group.groupId, { autoRenew: enabled });
                }}
                className="m3-input"
                style={{
                  width: 'auto',
                  padding: '3px 10px',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  borderRadius: 'var(--md-shape-sm)',
                  cursor: 'pointer',
                  backgroundColor: group.autoRenew === false ? '#fef2f2' : '#f0fdf4',
                  color: group.autoRenew === false ? '#b91c1c' : '#15803d',
                  border: `1px solid ${group.autoRenew === false ? '#fca5a5' : '#86efac'}`
                }}
                title="تحديد ما إذا كان الفوج يُنشئ معرفاً جديداً تلقائياً بعد 48 ساعة من انتهاء حصصه"
              >
                <option value="enabled">تجديد تلقائي (بعد 48س): مفعل ✓</option>
                <option value="disabled">تجديد تلقائي: معطل ✕</option>
              </select>
            </div>
            <p style={{ fontSize: '0.85rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
              المادة: <strong>{group.subject}</strong> | الأستاذ: <strong>{group.teacherName}</strong> | التوقيت:{' '}
              {group.day1} ({formatGroupTime(group.time1) || 'صباحاً'})
            </p>
          </div>
        </div>

        {/* Back Button to return to previous page / groups list */}
        <button
          type="button"
          onClick={handleGoBack}
          className="m3-btn m3-btn-outlined"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 18px',
            fontSize: '0.9rem',
            fontWeight: 800,
            borderRadius: 'var(--md-shape-full)',
            backgroundColor: '#ffffff',
            color: 'var(--md-sys-color-primary)',
            border: '1.5px solid var(--md-sys-color-outline-variant)',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            whiteSpace: 'nowrap'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--md-sys-color-primary-container)';
            e.currentTarget.style.borderColor = 'var(--md-sys-color-primary)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = '#ffffff';
            e.currentTarget.style.borderColor = 'var(--md-sys-color-outline-variant)';
          }}
          title="الرجوع إلى الصفحة السابقة / قائمة الأفواج"
        >
          <ArrowLeft size={18} />
          <span>العودة</span>
        </button>
      </div>

      {/* Action buttons */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Link
            href={`/scanner?groupId=${group.groupId}`}
            className="m3-btn m3-btn-sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
              color: '#ffffff',
              fontWeight: 800,
              boxShadow: '0 2px 8px rgba(79, 70, 229, 0.35)',
              border: 'none',
              cursor: 'pointer',
              textDecoration: 'none'
            }}
            title="الانتقال إلى محطة مسح الباركود والبطاقات الذكية لهذا الفوج"
          >
            <Scan size={16} />
            <span>قارئ الباركود والبطاقات ⚡</span>
          </Link>

          <button
            onClick={() => setIsAddStudentOpen(true)}
            className="m3-btn m3-btn-primary m3-btn-sm"
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <UserPlus size={16} />
            <span>إضافة تلميذ</span>
          </button>

          <button
            onClick={() => setIsThermalModalOpen(true)}
            className="m3-btn m3-btn-outlined m3-btn-sm"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', borderColor: 'var(--md-sys-color-primary)', color: 'var(--md-sys-color-primary)' }}
            title="طباعة وصولات حرارية لجميع طلبة الفوج (80mm)"
          >
            <Receipt size={16} />
            <span>وصولات حرارية (80mm)</span>
          </button>

          <Link
            href="/print"
            className="m3-btn m3-btn-outlined m3-btn-sm"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', textDecoration: 'none' }}
          >
            <Printer size={16} />
            <span>طباعة الكشف</span>
          </Link>

          <button
            onClick={handleExportCsv}
            className="m3-btn m3-btn-tonal m3-btn-sm"
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            title="تصدير إلى Excel / CSV"
          >
            <Download size={16} />
            <span>تصدير CSV</span>
          </button>

          {/* Hourly Income Filter Trigger Button */}
          <button
            type="button"
            onClick={() => setIsHourlyModalOpen(true)}
            className="m3-btn m3-btn-sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: '#ecfdf5',
              color: '#065f46',
              border: '1px solid #6ee7b7',
              fontWeight: 800
            }}
            title="تصفية المداخيل حسب الساعات واليوم لمعرفة المبالغ المحصلة وعدد التلاميذ الذين دفعوا"
          >
            <Clock size={16} />
            <span>تصفية المداخيل بالساعات 🕒</span>
          </button>

          {/* Pay Teacher For This Group Only Button */}
          <button
            type="button"
            onClick={() => setIsGroupTeacherPayModalOpen(true)}
            className="m3-btn m3-btn-sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: '#fef3c7',
              color: '#92400e',
              border: '1px solid #fcd34d',
              fontWeight: 800,
              cursor: 'pointer'
            }}
            title={`تسديد مستحقات وأتعاب الأستاذ (${group.teacherName}) لهذا الفوج (${group.groupId}) فقط - المستحق المحسوب: ${groupTeacherStats.totalTeacherPay.toLocaleString()} دج`}
          >
            <Banknote size={16} color="#b45309" />
            <span>تسديد أتعاب الأستاذ 💰</span>
          </button>

          {/* Optional Toggle to show/hide Financial KPIs (Hidden by default as requested) */}
          <button
            type="button"
            onClick={() => {
              if (showFinancialStats) {
                setShowFinancialStats(false);
              } else {
                setIsPinModalOpen(true);
              }
            }}
            className="m3-btn m3-btn-outlined m3-btn-sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: showFinancialStats ? 'var(--md-sys-color-primary-container)' : undefined,
              color: showFinancialStats ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
              borderColor: showFinancialStats ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)'
            }}
            title={showFinancialStats ? 'إخفاء شريط الإحصائيات المالية' : 'إظهار شريط الإحصائيات المالية (يتطلب الرمز 1234)'}
          >
            {showFinancialStats ? <EyeOff size={15} /> : <Eye size={15} />}
            <span>{showFinancialStats ? 'إخفاء الإحصائيات المالية' : 'إظهار الإحصائيات المالية'}</span>
          </button>
        </div>
      </div>

      {/* Group Financial & Attendance KPIs Bar (Hidden by default as requested) */}
      {showFinancialStats && (
        <div
          className="m3-card"
          style={{
            padding: '16px 20px',
            backgroundColor: 'var(--md-sys-color-surface-container-lowest)',
            animation: 'fadeIn 0.2s ease-in-out',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          {/* Sub-Header: Mode Selector between Cumulative and Hourly */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
              paddingBottom: '10px',
              borderBottom: '1px solid var(--md-sys-color-outline-variant)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setStatsDisplayMode('cumulative')}
                className={`m3-btn m3-btn-sm ${statsDisplayMode === 'cumulative' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                style={{ fontSize: '0.76rem', padding: '4px 12px', borderRadius: 'var(--md-shape-full)' }}
              >
                📊 المجموع التراكمي للفوج (كامل الموسم)
              </button>

              <button
                type="button"
                onClick={() => setStatsDisplayMode('hourly')}
                className={`m3-btn m3-btn-sm ${statsDisplayMode === 'hourly' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                style={{
                  fontSize: '0.76rem',
                  padding: '4px 12px',
                  borderRadius: 'var(--md-shape-full)',
                  backgroundColor: statsDisplayMode === 'hourly' ? '#059669' : undefined,
                  color: statsDisplayMode === 'hourly' ? '#ffffff' : undefined,
                  borderColor: '#059669'
                }}
              >
                🕒 تصفية اليوم حسب الساعات (فلتر زمني حي)
              </button>
            </div>

            {statsDisplayMode === 'hourly' && (
              <button
                type="button"
                onClick={() => setIsHourlyModalOpen(true)}
                className="m3-btn-text"
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 800,
                  color: '#059669',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <span>فتح كشف التفاصيل والطباعة</span>
                <span>👈</span>
              </button>
            )}
          </div>

          {/* Quick Hourly Controls Bar when in Hourly Mode */}
          {statsDisplayMode === 'hourly' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '10px',
                padding: '8px 12px',
                backgroundColor: '#ecfdf5',
                borderRadius: '8px',
                border: '1px solid #a7f3d0'
              }}
            >
              {/* Presets Chips */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#065f46' }}>
                  فترات سريعة:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setInlinePreset('1to3pm');
                    setInlineFromTime('13:00');
                    setInlineToTime('15:00');
                  }}
                  className={`m3-btn-sm ${inlinePreset === '1to3pm' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                  style={{
                    fontSize: '0.72rem',
                    padding: '2px 8px',
                    borderRadius: 'var(--md-shape-full)',
                    backgroundColor: inlinePreset === '1to3pm' ? '#047857' : '#fff',
                    color: inlinePreset === '1to3pm' ? '#fff' : '#047857'
                  }}
                >
                  ⭐ 13:00 - 15:00 (1 PM - 3 PM)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInlinePreset('last2h');
                    const curH = new Date().getHours();
                    setInlineFromTime(`${String(Math.max(0, curH - 2)).padStart(2, '0')}:00`);
                    setInlineToTime(`${String(curH + 1).padStart(2, '0')}:00`);
                  }}
                  className={`m3-btn-sm ${inlinePreset === 'last2h' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                  style={{
                    fontSize: '0.72rem',
                    padding: '2px 8px',
                    borderRadius: 'var(--md-shape-full)',
                    backgroundColor: inlinePreset === 'last2h' ? '#047857' : '#fff',
                    color: inlinePreset === 'last2h' ? '#fff' : '#047857'
                  }}
                >
                  آخر ساعتين ⏳
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInlinePreset('allDay');
                    setInlineFromTime('00:00');
                    setInlineToTime('23:59');
                  }}
                  className={`m3-btn-sm ${inlinePreset === 'allDay' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                  style={{
                    fontSize: '0.72rem',
                    padding: '2px 8px',
                    borderRadius: 'var(--md-shape-full)',
                    backgroundColor: inlinePreset === 'allDay' ? '#047857' : '#fff',
                    color: inlinePreset === 'allDay' ? '#fff' : '#047857'
                  }}
                >
                  كامل اليوم
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInlinePreset('morning');
                    setInlineFromTime('08:00');
                    setInlineToTime('12:00');
                  }}
                  className={`m3-btn-sm ${inlinePreset === 'morning' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                  style={{
                    fontSize: '0.72rem',
                    padding: '2px 8px',
                    borderRadius: 'var(--md-shape-full)',
                    backgroundColor: inlinePreset === 'morning' ? '#047857' : '#fff',
                    color: inlinePreset === 'morning' ? '#fff' : '#047857'
                  }}
                >
                  الصباح (08-12)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInlinePreset('evening');
                    setInlineFromTime('16:00');
                    setInlineToTime('20:00');
                  }}
                  className={`m3-btn-sm ${inlinePreset === 'evening' ? 'm3-btn-filled' : 'm3-btn-outlined'}`}
                  style={{
                    fontSize: '0.72rem',
                    padding: '2px 8px',
                    borderRadius: 'var(--md-shape-full)',
                    backgroundColor: inlinePreset === 'evening' ? '#047857' : '#fff',
                    color: inlinePreset === 'evening' ? '#fff' : '#047857'
                  }}
                >
                  المساء (16-20)
                </button>
              </div>

              {/* Exact Time Pickers */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#065f46' }}>من:</span>
                <input
                  type="time"
                  value={inlineFromTime}
                  onChange={(e) => {
                    setInlineFromTime(e.target.value);
                    setInlinePreset('custom');
                  }}
                  className="m3-input"
                  style={{ padding: '2px 6px', fontSize: '0.76rem', fontWeight: 700, width: '85px', height: '26px' }}
                />
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#065f46' }}>إلى:</span>
                <input
                  type="time"
                  value={inlineToTime}
                  onChange={(e) => {
                    setInlineToTime(e.target.value);
                    setInlinePreset('custom');
                  }}
                  className="m3-input"
                  style={{ padding: '2px 6px', fontSize: '0.76rem', fontWeight: 700, width: '85px', height: '26px' }}
                />
              </div>
            </div>
          )}

          {/* KPIs Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: '12px',
              textAlign: 'center'
            }}
          >
            {statsDisplayMode === 'cumulative' ? (
              <>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-on-surface-variant)' }}>عدد التلاميذ</span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>{groupStats.studentCount} تلميذ</div>
                  {groupStats.dormantCount > 0 && (
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--md-sys-color-outline)' }}>
                      + {groupStats.dormantCount} لم يبدؤوا (غير محتسبين)
                    </div>
                  )}
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-on-surface-variant)' }}>المطلوب (المجموع)</span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>
                    {groupStats.totalExpected.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--status-present)' }}>مجموع المحصل</span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--status-present)' }}>
                    {groupStats.totalReceived.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--status-absent)' }}>إجمالي الديون</span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--status-absent)' }}>
                    {groupStats.totalDebt.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-secondary)' }}>مستحق الأستاذ</span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--md-sys-color-secondary)' }}>
                    {groupStats.totalTeacherPay.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-primary)' }}>حصة المركز الصافية</span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--md-sys-color-primary)' }}>
                    {groupStats.totalSchoolEarn.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                    عدد التلاميذ المسددين (في هذه الساعات)
                  </span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#047857' }}>
                    {inlineHourlySummary.uniqueStudentsCount} تلميذ
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--status-present)' }}>
                    مجموع المحصل في هذه الفترة
                  </span>
                  <div style={{ fontSize: '1.35rem', fontWeight: 900, color: 'var(--status-present)' }}>
                    {inlineHourlySummary.totalAmount.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                    عدد عمليات الدفع
                  </span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>
                    {inlineHourlySummary.paymentsCount} عملية
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-secondary)' }}>
                    مستحق الأستاذ (في هذه الفترة)
                  </span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--md-sys-color-secondary)' }}>
                    {inlineHourlySummary.teacherTotal.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-primary)' }}>
                    حصة المركز الصافية (في هذه الفترة)
                  </span>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--md-sys-color-primary)' }}>
                    {inlineHourlySummary.schoolEarnTotal.toLocaleString()} <span style={{ fontSize: '0.75rem' }}>دج</span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setIsHourlyModalOpen(true)}
                    className="m3-btn m3-btn-sm"
                    style={{
                      fontSize: '0.75rem',
                      fontWeight: 800,
                      backgroundColor: '#ecfdf5',
                      color: '#065f46',
                      border: '1px solid #6ee7b7',
                      padding: '8px 12px',
                      borderRadius: '8px'
                    }}
                  >
                    عرض قائمة المسددين ({inlineHourlySummary.paymentsCount}) 👈
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Filter and Date Settings Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        {/* Search & Debt Filter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: '310px' }}>
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery ?? ''}
              onFocus={(e) => e.target.select()}
              onClick={(e) => (e.target as HTMLInputElement).select()}
              onChange={(e) => {
                const cleanVal = normalizeScannedBarcode(e.target.value);
                setSearchQuery(cleanVal);
                if (/^(?:STU[-_]?\d+|(?:BAC|BACV)[-_]?\d+[-_]?\d*)$/i.test(cleanVal)) {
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
              placeholder="ابحث باسم التلميذ، المعرّف (ID) أو الهاتف..."
              className="m3-input"
              style={{
                paddingInlineStart: '36px',
                paddingInlineEnd: searchQuery ? '32px' : '10px',
                paddingBlock: '8px',
                fontSize: '0.85rem',
                direction: /^[a-zA-Z0-9\-_]/.test(searchQuery) ? 'ltr' : 'rtl',
                textAlign: /^[a-zA-Z0-9\-_]/.test(searchQuery) ? 'left' : 'right'
              }}
            />
            <Search
              size={16}
              style={{
                position: 'absolute',
                insetInlineStart: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--md-sys-color-outline)',
                pointerEvents: 'none'
              }}
            />
            {Boolean(searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                style={{
                  position: 'absolute',
                  insetInlineEnd: '6px',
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
                <X size={15} />
              </button>
            )}
          </div>

          <div
            style={{
              display: 'flex',
              backgroundColor: 'var(--md-sys-color-surface-container)',
              borderRadius: 'var(--md-shape-full)',
              padding: '3px'
            }}
          >
            {[
              { id: 'all', label: 'الجميع' },
              { id: 'debt', label: 'عليهم دين ⚠️' },
              { id: 'paid', label: 'مسدد بالكامل ✓' },
              { id: 'exempt', label: 'معفى' },
              { id: 'dormant', label: `لم يبدؤوا 💤${groupStats.dormantCount > 0 ? ` (${groupStats.dormantCount})` : ''}` }
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilterDebt(tab.id as any)}
                style={{
                  padding: '5px 12px',
                  borderRadius: 'var(--md-shape-full)',
                  border: 'none',
                  backgroundColor: filterDebt === tab.id ? 'var(--md-sys-color-primary)' : 'transparent',
                  color: filterDebt === tab.id ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface-variant)',
                  fontWeight: 600,
                  fontSize: '0.8rem',
                  cursor: 'pointer'
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {neverStartedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const ok = window.confirm(
                  `انتهى الفوج ${group.groupId}.\nسيتم نقل ${neverStartedCount} تلميذ لم يحضر أي حصة (ولم يدفع) إلى سلة المحذوفات.\nهل تريد المتابعة؟`
                );
                if (ok) removeNeverStartedStudents(group.groupId);
              }}
              className="m3-btn m3-btn-sm"
              title="إزالة التلاميذ الذين لم يحضروا أي حصة حتى نهاية الفوج (يتم ذلك تلقائياً بعد يوم من آخر حصة)"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 14px',
                borderRadius: 'var(--md-shape-full)',
                backgroundColor: '#fef2f2',
                color: '#b91c1c',
                border: '1px solid #fecaca',
                fontWeight: 700,
                fontSize: '0.8rem'
              }}
            >
              <UserX size={15} />
              إزالة من لم يحضر ({neverStartedCount})
            </button>
          )}

          {/* Print All Group Badges Button (Matching user screenshot red rectangle) */}
          <button
            type="button"
            onClick={() => setIsGroupBadgesModalOpen(true)}
            className="m3-btn m3-btn-sm"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: 'var(--md-shape-full)',
              backgroundColor: '#fff7ed',
              color: '#ea580c',
              border: '1px solid #fdba74',
              fontWeight: 700,
              fontSize: '0.8rem',
              cursor: 'pointer',
              boxShadow: '0 1px 3px rgba(234, 88, 12, 0.12)'
            }}
            title="طباعة بطاقات وشارات جميع تلاميذ الفوج دفعة واحدة"
          >
            <IdCard size={16} color="#ea580c" />
            <span>طباعة بطاقات الفوج ({realStudents.length})</span>
          </button>

          {/* Check Who Paid & Put Amount Per Session Button (User Requested Position) */}
          <button
            type="button"
            onClick={() => setIsSessionPaymentsModalOpen(true)}
            className="m3-btn m3-btn-sm"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: 'var(--md-shape-full)',
              backgroundColor: '#ecfdf5',
              color: '#065f46',
              border: '1px solid #6ee7b7',
              fontWeight: 700,
              fontSize: '0.8rem',
              cursor: 'pointer',
              boxShadow: '0 1px 3px rgba(5, 150, 105, 0.12)'
            }}
            title="تدقيق ومتابعة دفعات التلاميذ وتسجيل المبالغ المسددة لكل حصة"
          >
            <Coins size={16} color="#059669" />
            <span>دفعات الحصص 💰</span>
          </button>
        </div>

        {/* Edit Dates Toggle */}
        <div>
          <button
            onClick={() => setIsEditingDates(!isEditingDates)}
            className="m3-btn m3-btn-outlined m3-btn-sm"
          >
            {isEditingDates ? 'إغلاق تعديل الحصص' : `تعديل تواريخ الحصص (${group.sessionDates.length} حصة)`}
          </button>
        </div>
      </div>

      {/* Editable Dates Tray (if open) */}
      {isEditingDates && (
        <div
          className="m3-card"
          style={{
            padding: '16px',
            backgroundColor: 'var(--md-sys-color-surface-container)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>
                تعديل تواريخ الحصص لهذا الفوج ({editableDates.length} حصص) — بالترتيب YYYY/MM/DD:
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-on-surface-variant)', marginTop: '2px' }}>
                صيغة التاريخ: سنة/شهر/يوم (مثال: 2026/08/22)
              </div>
              <div style={{ marginTop: '6px' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', color: 'var(--md-sys-color-primary)' }}>
                  <input
                    type="checkbox"
                    checked={autoCascadeDates}
                    onChange={(e) => setAutoCascadeDates(e.target.checked)}
                    style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                  />
                  <span>تحديث تلقائي للحصص التالية حسب أيام الدراسة ({group.day1 || 'السبت'}{group.day2 ? ` و ${group.day2}` : ''}) ⚡</span>
                </label>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleAutoGenerateDates}
                className="m3-btn m3-btn-filled m3-btn-sm"
                style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--md-sys-color-primary)' }}
                title="توليد تواريخ أسبوعية تلقائية لهذا الفوج استناداً لتاريخ الحصة الأولى"
              >
                <Sparkles size={14} />
                <span>توليد تلقائي YYYY/MM/DD ⚡</span>
              </button>
              <button
                type="button"
                onClick={handleGenerateNewUpcomingDates}
                className="m3-btn m3-btn-outlined m3-btn-sm"
                style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#059669', borderColor: '#10b981', backgroundColor: '#ecfdf5' }}
                title="توليد تواريخ جديدة تبدأ من أقرب موعد قادم للفوج (تواريخ جديدة)"
              >
                <RotateCw size={14} />
                <span>تواريخ جديدة قادمة 📅</span>
              </button>
              <button
                type="button"
                onClick={handleAddSession}
                className="m3-btn m3-btn-tonal m3-btn-sm"
                style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                title="إضافة حصة إضافية لهذا الفوج"
              >
                <span>+ إضافة حصة</span>
              </button>
              {editableDates.length > 1 && (
                <button
                  type="button"
                  onClick={handleRemoveSession}
                  className="m3-btn m3-btn-outlined m3-btn-sm"
                  style={{ color: 'var(--md-sys-color-error)', borderColor: 'var(--md-sys-color-error)' }}
                  title="حذف آخر حصة من الفوج"
                >
                  <span>- حذف آخر حصة</span>
                </button>
              )}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))', gap: '8px' }}>
            {editableDates.map((date, idx) => (
              <div key={idx}>
                <label style={{ fontSize: '0.75rem', color: 'var(--md-sys-color-on-surface-variant)', display: 'block', marginBottom: '3px' }}>
                  حصة {idx + 1}
                </label>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <input
                    type="text"
                    placeholder="YYYY/MM/DD"
                    value={date ?? ''}
                    onChange={(e) => handleDateChange(idx, e.target.value, false)}
                    onBlur={(e) => {
                      if (e.target.value) {
                        handleDateChange(idx, e.target.value, true);
                      }
                    }}
                    className="m3-input"
                    style={{
                      padding: '6px 8px',
                      fontSize: '0.8rem',
                      direction: 'ltr',
                      textAlign: 'center',
                      fontFamily: 'monospace',
                      flex: 1
                    }}
                  />
                  <input
                    type="date"
                    value={date && /^\d{4}\/\d{2}\/\d{2}$/.test(date) ? date.replace(/\//g, '-') : ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        handleDateChange(idx, e.target.value, true);
                      }
                    }}
                    title="اختيار التاريخ من التقويم"
                    style={{
                      width: '28px',
                      padding: '2px',
                      cursor: 'pointer',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      borderRadius: '4px'
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
            <button onClick={handleSaveDates} className="m3-btn m3-btn-primary m3-btn-sm">
              حفظ التواريخ (YYYY/MM/DD)
            </button>
          </div>
        </div>
      )}

      {/* Quick Legend Guide */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          fontSize: '0.8rem',
          color: 'var(--md-sys-color-on-surface-variant)',
          flexWrap: 'wrap'
        }}
      >
        <span style={{ fontWeight: 700 }}>دليل الحضور:</span>
        <span className="m3-chip m3-chip-p">P حاضر</span>
        <span className="m3-chip m3-chip-a">A غائب</span>
        <span className="m3-chip m3-chip-ch">CH تغيير فوج</span>

        {todaySessionIndex !== -1 && (
          <button
            type="button"
            onClick={() => {
              const isAllPresentToday =
                filteredStudents.length > 0 &&
                filteredStudents.every((s) => s.attendance[todaySessionIndex] === 'P');
              setConfirmMarkAllSession({
                sessionIndex: todaySessionIndex,
                sessionDate: group.sessionDates[todaySessionIndex] || `حصة ${todaySessionIndex + 1}`,
                isAllPresent: isAllPresentToday,
                studentCount: filteredStudents.length
              });
            }}
            className="m3-btn m3-btn-filled m3-btn-sm"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 12px',
              fontSize: '0.78rem',
              fontWeight: 700,
              backgroundColor: 'var(--md-sys-color-primary)',
              borderRadius: 'var(--md-shape-full)',
              cursor: 'pointer'
            }}
            title={`تسجيل حضور جميع التلاميذ لحصة اليوم (حصة ${todaySessionIndex + 1})`}
          >
            <CheckCheck size={14} />
            <span>تحضير الكل لحصة اليوم (ح{todaySessionIndex + 1})</span>
          </button>
        )}

        {/* Live Total Attendance for Selected Session with Session Switcher */}
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: 'var(--md-sys-color-surface-container-high)',
            border: '1.5px solid var(--md-sys-color-outline-variant)',
            padding: '3px 10px',
            borderRadius: 'var(--md-shape-full)',
            flexWrap: 'wrap'
          }}
        >
          {/* Interactive Session Switcher */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <span style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--md-sys-color-on-surface)' }}>
              إحصائيات الحصة:
            </span>
            <select
              value={selectedSessionStatsIndex}
              onChange={(e) => setSelectedSessionStatsIndex(Number(e.target.value))}
              style={{
                padding: '2px 8px',
                fontSize: '0.75rem',
                fontWeight: 800,
                borderRadius: '6px',
                border: '1px solid var(--md-sys-color-outline)',
                backgroundColor: 'var(--md-sys-color-surface)',
                color: 'var(--md-sys-color-on-surface)',
                cursor: 'pointer',
                outline: 'none'
              }}
              title="اختر أي حصة لعرض إجمالي الحضور والغياب الخاص بها فوراً"
            >
              {group.sessionDates.map((d, sIdx) => {
                const formattedDate = formatToYYYYMMDD(d);
                const isToday = isSessionDateToday(formattedDate || d);
                return (
                  <option key={sIdx} value={sIdx}>
                    الحصة {sIdx + 1} {isToday ? '★ (اليوم)' : ''} ({formattedDate || d || `ح${sIdx + 1}`})
                  </option>
                );
              })}
            </select>
          </div>

          {/* Present Total Badge */}
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '2px 8px',
              borderRadius: 'var(--md-shape-full)',
              backgroundColor: '#dcfce7',
              color: '#15803d',
              border: '1px solid #86efac',
              fontWeight: 800,
              fontSize: '0.76rem',
              whiteSpace: 'nowrap'
            }}
            title={`عدد الحاضرين في الحصة ${selectedSessionStatsIndex + 1}: ${sessionAttendanceStats.present} من أصل ${sessionAttendanceStats.total} (${sessionAttendanceStats.rate}%)`}
          >
            <span>حاضر:</span>
            <strong style={{ fontSize: '0.84rem' }}>{sessionAttendanceStats.present}</strong>
            <span style={{ fontSize: '0.68rem', opacity: 0.85 }}>/ {sessionAttendanceStats.total}</span>
          </span>

          {/* Absent Total Badge */}
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '2px 8px',
              borderRadius: 'var(--md-shape-full)',
              backgroundColor: '#fee2e2',
              color: '#b91c1c',
              border: '1px solid #fca5a5',
              fontWeight: 800,
              fontSize: '0.76rem',
              whiteSpace: 'nowrap'
            }}
            title={`عدد الغائبين في الحصة ${selectedSessionStatsIndex + 1}: ${sessionAttendanceStats.absent}`}
          >
            <span>غائب:</span>
            <strong style={{ fontSize: '0.84rem' }}>{sessionAttendanceStats.absent}</strong>
          </span>

          {/* Makeup Badge (if any) */}
          {sessionAttendanceStats.makeup > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '2px 8px',
                borderRadius: 'var(--md-shape-full)',
                backgroundColor: '#fef3c7',
                color: '#b45309',
                border: '1px solid #fde68a',
                fontWeight: 800,
                fontSize: '0.76rem',
                whiteSpace: 'nowrap'
              }}
              title={`عدد تلاميذ التعويض في الحصة ${selectedSessionStatsIndex + 1}: ${sessionAttendanceStats.makeup}`}
            >
              <span>تعويض:</span>
              <strong style={{ fontSize: '0.84rem' }}>{sessionAttendanceStats.makeup}</strong>
            </span>
          )}

          {/* Unmarked Badge (if any) */}
          {sessionAttendanceStats.unmarked > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '2px 8px',
                borderRadius: 'var(--md-shape-full)',
                backgroundColor: 'var(--md-sys-color-surface-container)',
                color: 'var(--md-sys-color-on-surface-variant)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                fontWeight: 700,
                fontSize: '0.76rem',
                whiteSpace: 'nowrap'
              }}
              title={`تلاميذ لم تُسجل حالتهم بعد في الحصة ${selectedSessionStatsIndex + 1}: ${sessionAttendanceStats.unmarked}`}
            >
              <span>لم يمسح:</span>
              <strong style={{ fontSize: '0.84rem' }}>{sessionAttendanceStats.unmarked}</strong>
            </span>
          )}
        </div>

        <span style={{ marginInlineStart: 'auto', fontStyle: 'italic' }}>
          عرض {filteredStudents.length} من أصل {realStudents.length} تلميذ
        </span>
      </div>

      {/* Attendance & Financial Table */}
      <div className="m3-table-container">
        <table className="m3-table">
          <thead>
            <tr>
              <th style={{ width: '40px', textAlign: 'center' }}>#</th>
              <th style={{ minWidth: '170px' }}>الاسم واللقب</th>
              <th style={{ minWidth: '110px' }}>الهاتف</th>
              {/* Session Columns */}
              {group.sessionDates.map((d, i) => {
                const formattedDate = formatToYYYYMMDD(d);
                const isToday = isSessionDateToday(formattedDate || d);
                const targetStudents = filteredStudents.length > 0 ? filteredStudents : realStudents;
                const isAllPresent = targetStudents.length > 0 && targetStudents.every((s) => s.attendance[i] === 'P' || s.attendance[i] === 'C' || s.attendance[i] === 'ح');
                const presentCount = targetStudents.filter((s) => s.attendance[i] === 'P' || s.attendance[i] === 'C' || s.attendance[i] === 'ح').length;
                const isSelected = selectedSessionStatsIndex === i;

                return (
                  <th
                    key={i}
                    onClick={() => setSelectedSessionStatsIndex(i)}
                    style={{
                      textAlign: 'center',
                      minWidth: '86px',
                      padding: '8px 4px',
                      cursor: 'pointer',
                      backgroundColor: isToday
                        ? 'var(--md-sys-color-primary-container)'
                        : isSelected
                        ? 'var(--md-sys-color-surface-container-highest)'
                        : 'var(--md-sys-color-surface-container-high)',
                      outline: isSelected
                        ? '2.5px solid var(--md-sys-color-primary)'
                        : isToday
                        ? '2px dashed var(--md-sys-color-primary)'
                        : undefined,
                      outlineOffset: '-2px',
                      transition: 'all 0.15s ease'
                    }}
                    title={`انقر لاختيار الحصة ${i + 1} وعرض إجمالي حضورها`}
                  >
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: isToday ? 'var(--md-sys-color-on-primary-container)' : undefined }}>
                      ح {i + 1} {isToday ? '★' : ''} {isSelected && !isToday ? '●' : ''}
                    </div>
                    <div
                      style={{
                        fontSize: '0.68rem',
                        color: isToday ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline)',
                        fontWeight: isToday || isSelected ? 700 : 500,
                        direction: 'ltr',
                        unicodeBidi: 'plaintext',
                        fontFamily: 'monospace',
                        letterSpacing: '0.3px',
                        display: 'block'
                      }}
                      title={formattedDate || d}
                    >
                      {formattedDate || d || `حصة ${i + 1}`}
                    </div>
                    {isToday && (
                      <div style={{ fontSize: '0.6rem', color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
                        (اليوم)
                      </div>
                    )}
                    <div
                      style={{
                        fontSize: '0.66rem',
                        fontWeight: 800,
                        color: presentCount > 0 ? '#15803d' : 'var(--md-sys-color-outline)',
                        marginTop: '2px'
                      }}
                      title={`حاضر: ${presentCount} من ${targetStudents.length}`}
                    >
                      {presentCount}/{targetStudents.length} حاضر
                    </div>
                    {/* Mark All Present and End Session Buttons */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '6px' }}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmMarkAllSession({
                            sessionIndex: i,
                            sessionDate: group.sessionDates[i] || `حصة ${i + 1}`,
                            isAllPresent,
                            studentCount: filteredStudents.length
                          });
                        }}
                        style={{
                          padding: '3px 4px',
                          fontSize: '0.66rem',
                          fontWeight: 700,
                          borderRadius: 'var(--md-shape-full)',
                          border: isAllPresent
                            ? '1px solid #10b981'
                            : isToday
                            ? '1px solid var(--md-sys-color-primary)'
                            : '1px solid var(--md-sys-color-outline-variant)',
                          backgroundColor: isAllPresent
                            ? '#d1fae5'
                            : isToday
                            ? 'var(--md-sys-color-primary)'
                            : 'var(--md-sys-color-surface-container-highest)',
                          color: isAllPresent
                            ? '#065f46'
                            : isToday
                            ? 'var(--md-sys-color-on-primary)'
                            : 'var(--md-sys-color-on-surface)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '2px',
                          width: '100%',
                          maxWidth: '82px',
                          margin: '0 auto',
                          boxShadow: isToday && !isAllPresent ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
                          transition: 'all 0.15s ease'
                        }}
                        title={
                          isAllPresent
                            ? `جميع التلاميذ حاضرون (${presentCount}/${targetStudents.length}) — اضغط لإلغاء التحديد`
                            : `تسجيل حضور الجميع للحصة ${i + 1} (${presentCount}/${targetStudents.length})`
                        }
                      >
                        <CheckCheck size={11} />
                        <span>الكل حاضر</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleEndSession(i);
                        }}
                        style={{
                          padding: '2px 4px',
                          fontSize: '0.62rem',
                          fontWeight: 700,
                          borderRadius: 'var(--md-shape-full)',
                          border: '1px solid #ef4444',
                          backgroundColor: '#fef2f2',
                          color: '#b91c1c',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '2px',
                          width: '100%',
                          maxWidth: '82px',
                          margin: '0 auto',
                          transition: 'all 0.15s ease'
                        }}
                        title={`إنهاء الحصة ${i + 1} وتثبيت الغياب التلقائي (A) لمن لم يمسح بطاقته`}
                      >
                        <UserX size={10} />
                        <span>إنهاء الحصة</span>
                      </button>
                    </div>
                  </th>
                );
              })}
              <th style={{ textAlign: 'center' }}>التخفيض</th>
              <th style={{ textAlign: 'center' }}>المجموع</th>
              <th style={{ textAlign: 'center' }}>المسدد</th>
              <th style={{ textAlign: 'center' }}>الدين</th>
              <th style={{ textAlign: 'center' }}>حضور</th>
              <th style={{ textAlign: 'center', width: '90px' }}>إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filteredStudents.length === 0 ? (
              <tr>
                <td colSpan={group.sessionDates.length + 8} style={{ textAlign: 'center', padding: '36px', color: 'var(--md-sys-color-outline)' }}>
                  لا توجد نتائج مطابقة للبحث أو التصفية الحالية.
                </td>
              </tr>
            ) : (
              filteredStudents.map((student, sIdx) => {
                const cycleSessions = group.sessionCount || 4;
                const groupEnded = isGroupEnded(group, undefined, data.pricingTiers);
                const sessionInfo = getStudentSessionInfo(student.attendance, cycleSessions, student.totalReceived, groupEnded, student.startSessionIndex);
                const studentCountedSessions = sessionInfo.countedSessions;
                const dormant = isDormantStudent(student);
                const displayFee = dormant ? 0 : student.fee;
                const displayDebt = dormant ? 0 : student.debt;

                return (
                  <tr key={student.rowId} style={dormant ? { backgroundColor: 'var(--md-sys-color-surface-container-low, #f8fafc)' } : undefined}>
                    <td style={{ textAlign: 'center', color: 'var(--md-sys-color-outline)', fontWeight: 600 }}>
                      {sIdx + 1}
                    </td>

                    {/* Student Name */}
                    <td style={{ fontWeight: 700, color: dormant ? 'var(--md-sys-color-outline)' : 'var(--md-sys-color-on-surface)' }}>
                      {student.name}
                      {dormant && (
                        <span
                          title="لم يحضر أي حصة بعد — غير محتسب في المبالغ ولا في عدد تلاميذ الفوج حتى يتم تفعيله أو تسجيل حضوره"
                          style={{
                            marginRight: '6px',
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            backgroundColor: '#e2e8f0',
                            color: '#475569'
                          }}
                        >
                          لم يبدأ 💤
                        </span>
                      )}
                      {!dormant && typeof student.startSessionIndex === 'number' && student.totalAttendance === 0 && (
                        <span
                          title="تم تفعيل التلميذ — يُحتسب ابتداءً من هذه الحصة"
                          style={{
                            marginRight: '6px',
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            backgroundColor: '#dcfce7',
                            color: '#166534'
                          }}
                        >
                          يبدأ من الحصة {student.startSessionIndex + 1}
                        </span>
                      )}
                    </td>

                    {/* Phone */}
                    <td style={{ fontSize: '0.85rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {student.phone || '—'}
                    </td>

                    {/* Dynamic Attendance Session Cells */}
                    {Array.from({ length: group.sessionDates.length }).map((_, sessionIdx) => {
                      const status = student.attendance[sessionIdx] || '';
                      const isCounted = sessionInfo.isSessionCounted(sessionIdx);
                      let chipClass = '';
                      if (status === 'P') chipClass = 'm3-chip-p';
                      else if (status === 'A') chipClass = 'm3-chip-a';
                      else if (status === 'CH') chipClass = 'm3-chip-ch';
                      else if (status === 'S') chipClass = 'm3-chip-s';
                      else if (status === 'M') chipClass = 'm3-chip-m';
                      else if (status === 'C') chipClass = 'm3-chip-c';
                      else if (status === 'N') chipClass = 'm3-chip-n';

                      let cellTitle = 'اضغط لتغيير حالة الحضور (P / A / CH)';
                      if (status === 'CH') {
                        cellTitle = 'تغيير فوج (CH) — انتقل التلميذ إلى فوج آخر (غير محتسبة)';
                      } else if (status === 'A') {
                        cellTitle = 'غائب (A) — غير محتسبة بعد انتهاء الفوج ولا للأستاذ';
                      } else if (status === '') {
                        if (!isCounted) {
                          cellTitle = 'حصة غير محتسبة — لم ينضم التلميذ بعد للفوج (اضغط لتسجيل الحضور)';
                        } else {
                          cellTitle = 'حصة محتسبة — التلميذ مسجل رسمياً في الفوج (اضغط لتغيير الحالة)';
                        }
                      }

                      return (
                        <td
                          key={sessionIdx}
                          onClick={() => cycleAttendance(group.groupId, student.rowId, sessionIdx)}
                          style={{
                            textAlign: 'center',
                            cursor: 'pointer',
                            padding: '4px',
                            userSelect: 'none'
                          }}
                          title={cellTitle}
                        >
                          <div
                            style={{
                              width: '34px',
                              height: '34px',
                              margin: '0 auto',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: 'var(--md-shape-sm)',
                              fontWeight: 800,
                              fontSize: '0.9rem',
                              transition: 'var(--transition-standard)',
                              opacity: status === '' && !isCounted ? 0.45 : 1,
                              color: status === '' && !isCounted ? 'var(--md-sys-color-outline)' : undefined
                            }}
                            className={chipClass || undefined}
                          >
                            {status || '—'}
                          </div>
                        </td>
                      );
                    })}

                    {/* Discount Badge */}
                    <td style={{ textAlign: 'center' }}>
                      <span
                        onClick={() => setActiveStudentForPayment(student)}
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: '3px 8px',
                          borderRadius: 'var(--md-shape-sm)',
                          backgroundColor:
                            student.discount === '0'
                              ? 'var(--status-exempt-container)'
                              : student.discount === '0.8'
                              ? 'var(--status-makeup-container)'
                              : 'var(--md-sys-color-surface-container)',
                          color:
                            student.discount === '0'
                              ? 'var(--status-exempt)'
                              : student.discount === '0.8'
                              ? 'var(--status-makeup)'
                              : 'var(--md-sys-color-on-surface)'
                        }}
                      >
                        {student.discount === '0'
                          ? 'معفى'
                          : student.discount === '0.8'
                          ? '20%-'
                          : student.discount === 'تعويض'
                          ? 'تعويض'
                          : 'عادي'}
                      </span>
                    </td>

                    {/* Total Fee */}
                    <td style={{ textAlign: 'center', fontWeight: 700, color: dormant ? 'var(--md-sys-color-outline)' : undefined }}>
                      {displayFee.toLocaleString()}
                    </td>

                    {/* Total Received (Clickable to open payment modal) */}
                    <td style={{ textAlign: 'center' }}>
                      <button
                        onClick={() => setActiveStudentForPayment(student)}
                        className="m3-btn m3-btn-sm"
                        style={{
                          padding: '3px 8px',
                          fontWeight: 700,
                          fontSize: '0.85rem',
                          backgroundColor: 'var(--status-present-container)',
                          color: 'var(--status-present)',
                          borderRadius: 'var(--md-shape-sm)'
                        }}
                        title="إدارة الدفعات والوصل"
                      >
                        {student.totalReceived.toLocaleString()} دج
                      </button>
                    </td>

                    {/* Debt */}
                    <td style={{ textAlign: 'center' }}>
                      <span
                        style={{
                          fontWeight: 800,
                          fontSize: '0.9rem',
                          color:
                            displayDebt > 0
                              ? 'var(--status-absent)'
                              : dormant || (displayFee === 0 && student.totalReceived === 0)
                              ? 'var(--md-sys-color-outline)'
                              : 'var(--status-present)'
                        }}
                      >
                        {displayDebt > 0
                          ? `${displayDebt.toLocaleString()} دج`
                          : dormant
                          ? 'لم يبدأ'
                          : displayFee === 0 && student.totalReceived === 0
                          ? '—'
                          : 'مسدد ✓'}
                      </span>
                    </td>

                    {/* Total Attendance */}
                    <td
                      dir="ltr"
                      style={{ textAlign: 'center', fontWeight: 800 }}
                      title={`${student.totalAttendance} حضور من أصل ${studentCountedSessions} حصص محتسبة لهذا التلميذ`}
                    >
                      {student.totalAttendance} / {studentCountedSessions}
                    </td>

                    {/* Actions */}
                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                        {dormant && (
                          <button
                            onClick={() => {
                              setActivationTarget(student);
                              setActivationStartIdx(defaultActivationIdx);
                            }}
                            className="m3-btn-text"
                            title="تفعيل التلميذ — يبدأ الحضور من حصة محددة (يُحتسب المبلغ للحصص المتبقية فقط)"
                            style={{ padding: '6px', color: '#16a34a' }}
                          >
                            <PlayCircle size={17} />
                          </button>
                        )}
                        <button
                          onClick={() => setActiveStudentForPayment(student)}
                          className="m3-btn-text"
                          title="تسجيل دفعة وطباعة وصل"
                          style={{ padding: '6px', color: 'var(--md-sys-color-primary)' }}
                        >
                          <CreditCard size={17} />
                        </button>
                        <button
                          onClick={() => setStudentForGroupChange(student)}
                          className="m3-btn-text"
                          title="تغيير فوج التلميذ (Group Change)"
                          style={{ padding: '6px', color: '#4f46e5' }}
                        >
                          <ArrowLeftRight size={17} />
                        </button>
                        <button
                          onClick={() => setActionStudentTarget(student)}
                          className="m3-btn-text"
                          title={student.totalReceived > 0 ? 'حذف المبلغ المسدد أو حذف التلميذ' : 'حذف التلميذ'}
                          style={{ padding: '6px', color: 'var(--md-sys-color-error)' }}
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Dormant student activation modal */}
      {activationTarget && activationPreview && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 260,
            backdropFilter: 'blur(3px)'
          }}
          onClick={() => setActivationTarget(null)}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#166534', marginBottom: '12px' }}>
              <PlayCircle size={22} />
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>تفعيل التلميذ: {activationTarget.name}</h3>
            </div>
            <p style={{ fontSize: '0.85rem', color: '#475569', marginTop: 0 }}>
              هذا التلميذ لم يحضر أي حصة بعد ولا يُحتسب عليه أي مبلغ. اختر الحصة التي سيبدأ منها الحضور،
              وسيُحتسب المبلغ للحصص المتبقية فقط.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px' }}>
              {Array.from({ length: activationCycleSessions }).map((_, idx) => {
                const dateStr = group.sessionDates?.[idx] ? formatToYYYYMMDD(group.sessionDates[idx]) : '';
                const isSel = idx === activationStartIdx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActivationStartIdx(idx)}
                    style={{
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: isSel ? '2px solid #16a34a' : '1px solid #e2e8f0',
                      backgroundColor: isSel ? '#f0fdf4' : '#fff',
                      color: isSel ? '#166534' : '#1e293b',
                      fontWeight: 800,
                      fontSize: '0.8rem',
                      cursor: 'pointer'
                    }}
                  >
                    الحصة {idx + 1}
                    {dateStr && <div style={{ fontSize: '0.68rem', fontWeight: 600, color: '#64748b' }}>{dateStr}</div>}
                  </button>
                );
              })}
            </div>
            <div
              style={{
                backgroundColor: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '10px 12px',
                fontSize: '0.85rem',
                marginBottom: '16px'
              }}
            >
              <div>
                الحصص المحتسبة: <strong>{Math.max(0, activationCycleSessions - activationStartIdx)}</strong> من {activationCycleSessions}
              </div>
              <div>
                المبلغ المطلوب: <strong style={{ color: '#b91c1c' }}>{activationPreview.fee.toLocaleString()} دج</strong>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button type="button" className="m3-btn-text" onClick={() => setActivationTarget(null)}>
                إلغاء
              </button>
              <button
                type="button"
                className="m3-btn m3-btn-sm"
                style={{ backgroundColor: '#16a34a', color: '#fff', fontWeight: 800 }}
                onClick={() => {
                  activateDormantStudent(group.groupId, activationTarget.rowId, activationStartIdx);
                  setActivationTarget(null);
                }}
              >
                تفعيل ابتداءً من الحصة {activationStartIdx + 1}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment & Installment Modal */}
      {activeStudentForPayment && (
        <StudentPaymentModal
          groupId={group.groupId}
          student={activeStudentForPayment}
          onClose={() => setActiveStudentForPayment(null)}
        />
      )}

      {/* Confirmation Modal for Student Removal / Payment Removal */}
      {actionStudentTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 260,
            backdropFilter: 'blur(3px)'
          }}
          onClick={() => setActionStudentTarget(null)}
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
            {actionStudentTarget.totalReceived > 0 ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#b45309', marginBottom: '14px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '50%',
                      backgroundColor: '#fef3c7',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <AlertTriangle size={20} color="#d97706" />
                  </div>
                  <div>
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0 }}>
                      تأكيد إجراءات التلميذ
                    </h3>
                    <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                      {actionStudentTarget.name} | فوج {group.groupId}
                    </span>
                  </div>
                </div>

                <p style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.6, marginBottom: '14px' }}>
                  التلميذ مسدد حالياً مبلغ <strong style={{ color: '#166534' }}>{actionStudentTarget.totalReceived.toLocaleString()} دج</strong> (مسدد ✓). ما الإجراء الذي ترغب في تطبيقه؟
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '18px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      resetStudentPayment(group.groupId, actionStudentTarget.rowId);
                      setActionStudentTarget(null);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '12px 14px',
                      backgroundColor: '#fef2f2',
                      border: '1.5px solid #fca5a5',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      textAlign: 'right',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <RotateCcw size={20} color="#dc2626" style={{ flexShrink: 0 }} />
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#991b1b' }}>
                        حذف المبلغ المسدد وإعادة التلميذ كـ "غير مسدد"
                      </div>
                      <div style={{ fontSize: '0.76rem', color: '#7f1d1d', marginTop: '2px' }}>
                        تصفير المبلغ المسدد (0 دج) وإبقاء التلميذ في الفوج مع تسجيل دين قدره {actionStudentTarget.fee.toLocaleString()} دج.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      deleteStudent(group.groupId, actionStudentTarget.rowId);
                      setActionStudentTarget(null);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '10px 14px',
                      backgroundColor: '#f8fafc',
                      border: '1px solid #cbd5e1',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      textAlign: 'right'
                    }}
                  >
                    <Trash2 size={18} color="#64748b" style={{ flexShrink: 0 }} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#334155' }}>
                        حذف التلميذ نهائياً من هذا الفوج
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                        إزالة التلميذ وسجل حضوره بالكامل من الفوج.
                      </div>
                    </div>
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => setActionStudentTarget(null)}
                    className="m3-btn m3-btn-text"
                    style={{ fontWeight: 700 }}
                  >
                    إلغاء
                  </button>
                </div>
              </>
            ) : (
              <>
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
                      تأكيد حذف التلميذ
                    </h3>
                    <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                      إزالة التلميذ من الفوج
                    </span>
                  </div>
                </div>

                <p style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.6, marginBottom: '20px' }}>
                  هل أنت متأكد من رغبتك في حذف التلميذ <strong style={{ color: '#0f172a' }}>"{actionStudentTarget.name}"</strong> نهائياً من هذا الفوج؟
                </p>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setActionStudentTarget(null)}
                    className="m3-btn m3-btn-text"
                    style={{ fontWeight: 700 }}
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      deleteStudent(group.groupId, actionStudentTarget.rowId);
                      setActionStudentTarget(null);
                    }}
                    className="m3-btn m3-btn-primary"
                    style={{ backgroundColor: '#dc2626', borderColor: '#dc2626', fontWeight: 800 }}
                  >
                    تأكيد الحذف
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add Student Modal */}
      {isAddStudentOpen && (
        <AddStudentModal groupId={group.groupId} onClose={() => setIsAddStudentOpen(false)} />
      )}

      {/* Thermal Receipts 80mm Modal */}
      {isThermalModalOpen && (
        <ThermalReceiptsModal group={group} onClose={() => setIsThermalModalOpen(false)} />
      )}

      {/* Edit Group Modal */}
      {isEditFinancesOpen && (
        <EditGroupModal groupId={group.groupId} onClose={() => setIsEditFinancesOpen(false)} />
      )}

      {/* Renew Group / Rollover Modal */}
      {isRenewModalOpen && (
        <RenewGroupModal
          sourceGroupId={group.groupId}
          onClose={() => setIsRenewModalOpen(false)}
        />
      )}

      {/* Batch Print All Student Badges of Current Group */}
      {isGroupBadgesModalOpen && (
        <GroupBadgesModal
          groupId={group.groupId}
          students={realStudents}
          onClose={() => setIsGroupBadgesModalOpen(false)}
        />
      )}

      {/* Security PIN Modal to unlock financial statistics */}
      <SecurityPinModal
        isOpen={isPinModalOpen}
        onClose={() => setIsPinModalOpen(false)}
        onSuccess={() => setShowFinancialStats(true)}
        title="تأكيد إظهار الإحصائيات المالية"
        description="يرجى إدخال رمز الأمان (1234) لعرض المداخيل ومستحقات الفوج"
        expectedPin="1234"
      />

      {/* Hourly and Daily Payments Filter Modal */}
      {isHourlyModalOpen && (
        <HourlyPaymentFilterModal
          isOpen={isHourlyModalOpen}
          onClose={() => setIsHourlyModalOpen(false)}
          initialGroupId={group.groupId}
        />
      )}

      {/* Session Payments Check & Batch Entry Modal */}
      {isSessionPaymentsModalOpen && (
        <GroupSessionPaymentsModal
          group={group}
          initialSessionIdx={selectedSessionStatsIndex}
          onClose={() => setIsSessionPaymentsModalOpen(false)}
        />
      )}

      {/* Teacher Payment Modal for this group only */}
      {isGroupTeacherPayModalOpen && currentGroupTeacher && (
        <TeacherPaymentModal
          teacher={currentGroupTeacher}
          stats={groupTeacherStats}
          specificGroupId={group.groupId}
          onClose={() => setIsGroupTeacherPayModalOpen(false)}
        />
      )}

      {/* Change Student Group Modal */}
      {studentForGroupChange && (
        <ChangeStudentGroupModal
          student={studentForGroupChange}
          currentGroupId={group.groupId}
          onClose={() => setStudentForGroupChange(null)}
        />
      )}

      {/* Confirmation Modal for "All Present" action (الكل حاضر) */}
      {confirmMarkAllSession && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1200,
            padding: '16px'
          }}
          onClick={() => setConfirmMarkAllSession(null)}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '20px',
              maxWidth: '460px',
              width: '100%',
              padding: '24px',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              direction: 'rtl',
              animation: 'fadeIn 0.15s ease-out'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  width: '46px',
                  height: '46px',
                  borderRadius: '50%',
                  backgroundColor: confirmMarkAllSession.isAllPresent ? '#fef3c7' : '#ecfdf5',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                {confirmMarkAllSession.isAllPresent ? (
                  <AlertTriangle size={24} color="#d97706" />
                ) : (
                  <CheckCheck size={26} color="#059669" />
                )}
              </div>
              <div>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0, color: 'var(--md-sys-color-on-surface)' }}>
                  {confirmMarkAllSession.isAllPresent
                    ? 'تأكيد إلغاء تحديد حضور الجميع'
                    : 'تأكيد تسجيل حضور جميع التلاميذ'}
                </h3>
                <span style={{ fontSize: '0.8rem', color: 'var(--md-sys-color-on-surface-variant)' }}>
                  فوج {group.groupId} • {confirmMarkAllSession.sessionDate}
                </span>
              </div>
            </div>

            {/* Modal Body / Information */}
            <div
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-low)',
                padding: '14px 16px',
                borderRadius: '12px',
                border: '1px solid var(--md-sys-color-outline-variant)',
                fontSize: '0.88rem',
                lineHeight: 1.6,
                color: 'var(--md-sys-color-on-surface)'
              }}
            >
              {confirmMarkAllSession.isAllPresent ? (
                <div>
                  جميع التلاميذ حاضرون حالياً في <strong>الحصة {confirmMarkAllSession.sessionIndex + 1}</strong> ({confirmMarkAllSession.sessionDate}).
                  <br />
                  هل أنت متأكد من <strong>إلغاء تحديد الحضور</strong> لجميع التلاميذ ({confirmMarkAllSession.studentCount} تلميذ) في هذه الحصة؟
                </div>
              ) : (
                <div>
                  هل أنت متأكد من تسجيل حضور <strong>جميع تلاميذ الفوج ({confirmMarkAllSession.studentCount} تلميذ)</strong> في <strong>الحصة {confirmMarkAllSession.sessionIndex + 1}</strong> ({confirmMarkAllSession.sessionDate})؟
                  <br />
                  <span style={{ fontSize: '0.78rem', color: '#059669', fontWeight: 700, display: 'inline-block', marginTop: '6px' }}>
                    ✓ سيتم تعيين حالة الحضور إلى (P حاضر) لجميع التلاميذ واحتساب مستحقاتهم المالية فوراً.
                  </span>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => setConfirmMarkAllSession(null)}
                className="m3-btn m3-btn-outlined"
                style={{
                  padding: '8px 18px',
                  fontWeight: 700,
                  borderRadius: 'var(--md-shape-full)'
                }}
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  const sIdx = confirmMarkAllSession.sessionIndex;
                  markAllPresent(group.groupId, sIdx, filteredStudents.map((s) => s.rowId));
                  setConfirmMarkAllSession(null);
                }}
                className="m3-btn m3-btn-primary"
                style={{
                  padding: '8px 20px',
                  fontWeight: 800,
                  borderRadius: 'var(--md-shape-full)',
                  backgroundColor: confirmMarkAllSession.isAllPresent ? '#d97706' : '#059669',
                  borderColor: confirmMarkAllSession.isAllPresent ? '#d97706' : '#059669',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <CheckCheck size={16} />
                <span>
                  {confirmMarkAllSession.isAllPresent
                    ? 'نعم، قم بإلغاء التحديد'
                    : 'نعم، تسجيل حضور الجميع'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

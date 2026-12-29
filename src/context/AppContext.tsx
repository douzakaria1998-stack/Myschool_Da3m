'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import initialSeedData from '../data/initialData.json';
import { supabase } from '../lib/supabaseClient';
import {
  CenterData,
  StudentRecord,
  GroupSheet,
  AttendanceStatus,
  DiscountType,
  DiscountDuration,
  Teacher,
  TeacherPaymentRecord,
  GroupMeta,
  PricingTier,
  QueuedReceipt,
  CenterStatsFilter,
  CenterStatsResult,
  DeletedStudentArchiveItem
} from '../types';
import {
  isSummaryRow,
  formatToYYYYMMDD,
  generateSessionDates,
  updateGroupScheduleDates,
  isVipGroupId,
  isValidGroupId,
  getNextGroupId,
  getGroupLevelFromId,
  EducationalLevel,
  getStudentSessionInfo,
  generateUniqueStudentBarcode,
  isGroupActive,
  isGroupEnded,
  getNextSessionDateAfter,
  getUpcomingSessionDate,
  sortGroupsActiveFirstOldToNew,
  getDefaultSessionIndex,
  resolvePaymentSessionIndex,
  getSeriesPrefix,
  getNextSeriesPrefix,
  buildGgid,
  isDormantStudent,
  isNeverStartedAtCourseEnd
} from '../utils/sessionUtils';
import { normalizeArabicName } from '../utils/barcodeUtils';
import { recordPaymentTransaction, removePaymentTransactionsForStudent } from '../utils/paymentLogger';

interface AppContextType {
  data: CenterData;
  isLoading: boolean;
  selectedGroup: string;
  setSelectedGroup: (id: string) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  lang: 'ar' | 'en';
  toggleLang: () => void;
  // Cloud Sync
  cloudSyncStatus: 'synced' | 'syncing' | 'offline' | 'error';
  lastSyncedAt: Date | null;
  syncNow: () => Promise<void>;
  // Barcode Scanner, Cover & Print Queue Actions
  printQueue: QueuedReceipt[];
  addToPrintQueue: (receipt: QueuedReceipt) => void;
  removeFromPrintQueue: (id: string) => void;
  clearPrintQueue: () => void;
  markReceiptsPrinted: (
    entries: { groupId: string; rowId?: number; studentName?: string; barcode?: string; paidAmount?: number }[],
    printed?: boolean
  ) => void;
  endSessionAndMarkAbsent: (groupId: string, sessionIndex: number) => { presentCount: number; makeupCount: number; absentCount: number };
  recordCoverAttendance: (
    activeGroupId: string,
    originalGroupId: string,
    studentRowId: number,
    sessionIndex: number,
    paymentAmount?: number,
    targetOriginalSessionIdx?: number,
    studentIdentifier?: { name?: string; barcode?: string }
  ) => void;
  // Student Actions
  cycleAttendance: (groupId: string, rowId: number, sessionIndex: number) => AttendanceStatus;
  updateAttendance: (groupId: string, rowId: number, sessionIndex: number, status: AttendanceStatus) => void;
  recordAttendanceAndPayment: (
    groupId: string,
    rowId: number,
    sessionIndex: number,
    status: AttendanceStatus,
    paymentAmount?: number
  ) => void;
  markAllPresent: (groupId: string, sessionIndex: number, studentRowIds?: number[]) => void;
  updatePayment: (groupId: string, rowId: number, paymentIndex: number, amount: number | string) => void;
  updateStudentFullFinances: (
    groupId: string,
    rowId: number,
    payments: (number | string)[],
    discount?: DiscountType,
    customDiscountFee?: number,
    discountDuration?: DiscountDuration
  ) => void;
  resetStudentPayment: (groupId: string, rowId: number) => void;
  batchUpdateSessionPayments: (groupId: string, sessionIndex: number, studentPayments: { rowId: number; amount: number | string }[]) => void;
  batchUpdateAllSessionsPayments: (groupId: string, updates: { rowId: number; payments: (number | string)[] }[]) => void;
  updateDiscount: (groupId: string, rowId: number, discount: DiscountType) => void;
  applyStudentDiscount: (
    studentIdentifier: { name: string; barcode?: string },
    targetGroupIds: string[],
    discount: DiscountType,
    customDiscountFee?: number,
    discountDuration?: DiscountDuration
  ) => void;
  addStudent: (
    groupId: string,
    student: { name: string; phone: string; discount?: DiscountType; customDiscountFee?: number; discountDuration?: DiscountDuration; barcode?: string }
  ) => StudentRecord | null;
  enrollStudentMultiGroups: (
    studentInfo: { name: string; phone: string; discount?: DiscountType; customDiscountFee?: number; discountDuration?: DiscountDuration; barcode?: string },
    enrollments: { groupId: string; paymentAmount: number | string }[]
  ) => { groupId: string; rowId: number; fee: number; paid: number; debt: number }[];
  recordMultiGroupPayment: (
    studentIdentifier: { name: string; barcode?: string; phone?: string; discount?: DiscountType },
    payments: { groupId: string; paymentAmount: number | string }[]
  ) => { groupId: string; rowId: number; fee: number; paidNow: number; totalReceived: number; debt: number; sessionIndex?: number }[];
  deleteStudent: (groupId: string, rowId: number) => void;
  deleteStudentGlobally: (params: { name: string; barcode?: string; phone?: string; groupIds?: string[] }) => void;
  restoreStudent: (archiveId: string) => boolean;
  clearRecycleBin: () => void;
  transferStudent: (
    fromGroupId: string,
    toGroupId: string,
    studentRowId: number,
    targetStartSessionIdx?: number,
    studentIdentifier?: { name?: string; barcode?: string }
  ) => boolean;
  applyStudentCredit: (studentName: string, barcode: string | undefined, targetGroupId: string, amountToApply: number) => boolean;
  updateStudent: (groupId: string, rowId: number, fields: Partial<StudentRecord>) => void;
  activateDormantStudent: (groupId: string, rowId: number, startSessionIndex: number) => StudentRecord | null;
  removeNeverStartedStudents: (groupId: string) => number;
  // Group & Teacher Actions
  addGroup: (group: GroupMeta) => void;
  renewGroupWithStudents: (
    sourceGroupId: string,
    newGroupId: string,
    selectedStudentRowIds: number[],
    customGroupFields?: Partial<GroupMeta>
  ) => void;
  updateGroup: (groupId: string, fields: Partial<GroupMeta> & { startScheduleFromSession?: number }) => void;
  renameGroup: (oldId: string, newId: string) => boolean;
  deleteGroup: (groupId: string) => void;
  updateGroupFinances: (groupId: string, finances: { studentFee: number; teacherPayPerStudent: number; schoolSharePerStudent: number }) => void;
  addTeacher: (teacher: Teacher) => void;
  updateTeacher: (id: string, fields: Partial<Teacher>) => void;
  payTeacher: (teacherId: string, amount: number, paymentMethod?: string, notes?: string, groupId?: string) => TeacherPaymentRecord | null;
  deleteTeacherPayment: (teacherId: string, paymentId: string) => void;
  updatePricingTier: (id: string, fields: Partial<PricingTier>) => void;
  // Center Actions
  updateSessionDates: (groupId: string, dates: string[]) => void;
  updateGroupSessionCount: (groupId: string, newCount: number) => void;
  resetToDefault: () => void;
  exportDataJson: () => void;
  importDataJson: (jsonData: string) => boolean;
  getGroupStats: (groupId: string) => {
    studentCount: number;
    dormantCount: number;
    totalExpected: number;
    totalReceived: number;
    totalTeacherPay: number;
    totalSchoolEarn: number;
    totalDebt: number;
    attendanceRate: number;
  };
  getCenterStats: (filter?: CenterStatsFilter) => CenterStatsResult;
  updateCenterSettings: (settings: Partial<{ centerName: string; cycle: string; academicYear: string }>) => void;
}

const STORAGE_KEY = 'da3m_center_management_data_v1';
const THEME_KEY = 'da3m_theme';
const LANG_KEY = 'da3m_lang';
const UNSYNCED_CHANGES_KEY = 'da3m_has_unsynced_changes_v1';
const LAST_LOCAL_EDIT_KEY = 'da3m_last_local_edit_time_v1';
export const SELECTED_GROUP_KEY = 'da3m_selected_group_v1';

// Deduct surplus payment from a student's payments array (from the latest non-zero entries backwards)
const deductSurplusFromPayments = (
  payments: (number | string)[] | undefined,
  amountToDeduct: number,
  sessionCount: number
): (number | string)[] => {
  const result: (number | string)[] = [...(payments || [])];
  while (result.length < sessionCount) result.push('');
  let remaining = amountToDeduct;
  for (let i = result.length - 1; i >= 0 && remaining > 0; i--) {
    const val = typeof result[i] === 'number' ? (result[i] as number) : parseFloat(String(result[i]));
    if (!isNaN(val) && val > 0) {
      const take = Math.min(val, remaining);
      const left = val - take;
      result[i] = left > 0 ? left : '';
      remaining -= take;
    }
  }
  return result;
};

// Pure helper to recompute student finances according to pricing tier or group custom finances
export const calcStudentFinancesPure = (
  student: StudentRecord,
  groupType: string,
  pricingTiers: PricingTier[],
  groupFinances?: {
    studentFee?: number;
    teacherPayPerStudent?: number;
    schoolSharePerStudent?: number;
    sessionCount?: number;
    isVip?: boolean;
    groupId?: string;
    status?: 'active' | 'inactive';
    sessionDates?: string[];
    students?: StudentRecord[];
  }
): StudentRecord => {
  const isVipGroup =
    Boolean(groupFinances?.isVip) ||
    Boolean(groupFinances?.groupId && (groupFinances.groupId.toUpperCase().startsWith('BACV') || groupFinances.groupId.toUpperCase().includes('VIP'))) ||
    Boolean(groupType && groupType.includes('10000'));

  const effectiveGroupType = groupType || (isVipGroup ? '4-10000' : '4-2500');

  const tier = pricingTiers?.find((t) => t.id === effectiveGroupType) || {
    price: isVipGroup ? 10000 : 2500,
    teacherRate: isVipGroup ? 7500 : 1500,
    schoolRate: isVipGroup ? 2500 : 1000,
    sessions: 4
  };

  const cycleSessions = groupFinances?.sessionCount || tier.sessions || 4;

  const basePrice = typeof groupFinances?.studentFee === 'number' && groupFinances.studentFee > 0
    ? groupFinances.studentFee
    : tier.price;
  const baseTeacherRate = typeof groupFinances?.teacherPayPerStudent === 'number'
    ? groupFinances.teacherPayPerStudent
    : tier.teacherRate;

  const perSessionPrice = Math.round(basePrice / cycleSessions);
  const perSessionTeacherRate = Math.round(baseTeacherRate / cycleSessions);

  // Sum up payments
  const totalReceived = (student.payments || []).reduce<number>((sum, p) => {
    const val = typeof p === 'number' ? p : parseFloat(String(p));
    return sum + (isNaN(val) ? 0 : val);
  }, 0);

  // Attendance counts - ONLY 'P' ('ح') counts as completed attendance for student & teacher!
  // Empty '', 'A', 'CH', 'S' DO NOT count!
  const cycleAttendance = (student.attendance || []).slice(0, cycleSessions);
  const attendedCount = cycleAttendance.filter((a) => a === 'P' || a === 'ح').length;
  const makeupCount = 0;
  const countablePSessions = attendedCount;
  const totalAttendance = countablePSessions;

  // Check if group has ended all sessions in its cycle
  const groupEnded = Boolean(
    isGroupEnded(groupFinances, undefined, pricingTiers) ||
    (
      Array.isArray(student.attendance) &&
      student.attendance.length >= cycleSessions &&
      ['P', 'A', 'M', 'S', 'C', 'CH', 'N', 'ح', 'غ', 'م'].includes(String(student.attendance[cycleSessions - 1] || '').trim().toUpperCase())
    )
  );

  const isOneSessionUnpaid = groupEnded && totalAttendance === 1 && totalReceived === 0 && student.discount !== 'تعويض';

  // DORMANT rule: a student who never attended, never paid and was not explicitly activated
  // is financially invisible (no fee, no debt, no teacher/school share).
  if (isDormantStudent({ ...student, payments: student.payments || [] })) {
    return {
      ...student,
      fee: 0,
      totalReceived,
      teacherPay: 0,
      schoolEarn: 0,
      debt: 0,
      credit: 0,
      totalAttendance,
      isDormant: true
    };
  }

  if (isOneSessionUnpaid) {
    return {
      ...student,
      fee: 0,
      totalReceived: 0,
      teacherPay: 0,
      schoolEarn: 0,
      debt: 0,
      credit: 0,
      totalAttendance,
      isDormant: false
    };
  }

  // Calculate session info (honours explicit admin activation start session)
  const sessionInfo = getStudentSessionInfo(
    student.attendance,
    cycleSessions,
    totalReceived,
    groupEnded,
    student.startSessionIndex
  );
  const hasOnlyNonCountedMarks =
    sessionInfo.countedSessions === 0 &&
    cycleAttendance.some((a) => {
      const c = String(a || '').trim().toUpperCase();
      return c === 'CH' || c === 'S' || c === 'A' || c === 'غ';
    });
  const hasEndedZeroAttendance =
    sessionInfo.countedSessions === 0 && groupEnded;
  const countedSessions =
    hasOnlyNonCountedMarks || hasEndedZeroAttendance
      ? 0
      : sessionInfo.countedSessions > 0
        ? sessionInfo.countedSessions
        : cycleSessions;

  // Fee calculation based on discount and counted sessions
  let fee = 0;
  const hasCustomFee =
    student.discount === 'custom' &&
    typeof student.customDiscountFee === 'number' &&
    !isNaN(student.customDiscountFee) &&
    student.customDiscountFee >= 0;

  const discountFactor =
    student.discount === '0'
      ? 0
      : student.discount === '0.8'
        ? 0.8
        : hasCustomFee
          ? basePrice > 0
            ? Math.max(0, (student.customDiscountFee as number) / basePrice)
            : 0
          : 1;

  if (student.discount === '0') {
    fee = 0;
  } else if (hasCustomFee) {
    fee = Math.round((countedSessions / cycleSessions) * (student.customDiscountFee as number));
  } else if (student.discount === '0.8') {
    fee = Math.round(countedSessions * perSessionPrice * 0.8);
  } else if (student.discount === 'تعويض') {
    const count = makeupCount > 0 ? makeupCount : (attendedCount > 0 ? attendedCount : 1);
    fee = count * perSessionPrice;
  } else {
    fee = countedSessions * perSessionPrice;
  }

  // Student Money Account:
  // Excess payment does NOT inflate fee! Any unused amount remains as credit/balance for the student.
  const credit = Math.max(0, totalReceived - fee);
  const debt = Math.max(0, fee - totalReceived);

  // Teacher Payment Rule:
  // Teacher payment is strictly based on eligible delivered countable sessions ('P').
  // An absent session ('A'), suspended ('S'), or transferred session ('CH') NEVER generates teacher payout!
  const teacherPay =
    student.discount === '0'
      ? 0
      : Math.round(countablePSessions * perSessionTeacherRate * discountFactor);

  // School Revenue Rule:
  // School revenue is strictly based on eligible delivered countable sessions.
  const completedSessionRevenue = Math.round(countablePSessions * perSessionPrice * discountFactor);
  const schoolEarn = Math.max(0, completedSessionRevenue - teacherPay);

  return {
    ...student,
    fee,
    totalReceived,
    teacherPay,
    schoolEarn,
    debt,
    credit,
    totalAttendance,
    isDormant: false
  };
};

const AppContext = createContext<AppContextType | undefined>(undefined);

// Non-destructive Two-Way Union Merge:
// Strictly respects deletedGroups and deletedStudents tombstones so deleted groups, students,
// payments, and attendance modifications are NEVER resurrected by a stale remote snapshot.
function mergeAttendanceSafely(remote: CenterData, local: CenterData): CenterData {
  if (!remote || !remote.groupData) return local || remote;
  if (!local || !local.groupData) return remote;

  // Determine timestamp authority first so newer recreated/renewed groups are never killed by stale tombstones
  const remoteTime = (remote as any)._last_modified_at || (remote as any)._saved_at || 0;
  const localTime = (local as any)._last_modified_at || 0;
  const isLocalNewer = localTime > remoteTime;
  const primaryForTombstones = isLocalNewer ? local : remote;
  const primaryDeletedSet = new Set(
    (primaryForTombstones.deletedGroups || []).map((g) => g.trim().toUpperCase())
  );

  // 1. Authoritative Deleted Groups Tombstones (never tombstone BEM13/BEM14 or a group alive in primary snapshot)
  const mergedDeletedGroups = Array.from(
    new Set([
      ...(remote.deletedGroups || []).map((g) => g.trim().toUpperCase()),
      ...(local.deletedGroups || []).map((g) => g.trim().toUpperCase())
    ])
  ).filter((gid) => {
    if (gid === 'BEM13' || gid === 'BEM14') return false;
    const isAliveInPrimary = Boolean(primaryForTombstones.groupData?.[gid]) && !primaryDeletedSet.has(gid);
    return !isAliveInPrimary;
  });
  const isGroupDeleted = (gid: string) => mergedDeletedGroups.includes((gid || '').trim().toUpperCase());

  // 2. Authoritative Deleted Students Tombstones
  const existingDelIds = new Set<string>();
  const mergedDeletedStudents: any[] = [];
  [...(remote.deletedStudents || []), ...(local.deletedStudents || [])].forEach((item) => {
    if (!item || !item.groupId) return;
    if (isGroupDeleted(item.groupId)) return;
    const dId = item.id || `${item.groupId}_${item.student?.name}_${item.deletedAt}`;
    if (!existingDelIds.has(dId)) {
      existingDelIds.add(dId);
      mergedDeletedStudents.push(item);
    }
  });

  // Designate primary (authoritative newer snapshot) and secondary
  const primary = isLocalNewer ? local : remote;
  const secondary = isLocalNewer ? remote : local;

  const merged: CenterData = {
    ...primary,
    deletedGroups: mergedDeletedGroups,
    deletedStudents: mergedDeletedStudents,
    groups: [],
    groupData: {}
  };

  // Add groups from primary that are NOT deleted
  const addedGroupIds = new Set<string>();
  for (const g of primary.groups || []) {
    const cleanId = (g.id || '').trim().toUpperCase();
    if (!cleanId || isGroupDeleted(cleanId) || addedGroupIds.has(cleanId)) continue;
    addedGroupIds.add(cleanId);
    merged.groups.push({ ...g, id: cleanId });
    const sheet = primary.groupData?.[cleanId] || primary.groupData?.[g.id];
    if (sheet) {
      merged.groupData[cleanId] = { ...sheet, groupId: cleanId };
    }
  }

  // Also include primary groupData if not in groups array
  for (const [gid, gSheet] of Object.entries(primary.groupData || {})) {
    const cleanId = gid.trim().toUpperCase();
    if (!cleanId || isGroupDeleted(cleanId) || merged.groupData[cleanId]) continue;
    merged.groupData[cleanId] = { ...gSheet, groupId: cleanId };
    if (!addedGroupIds.has(cleanId)) {
      addedGroupIds.add(cleanId);
      merged.groups.push({
        id: cleanId,
        teacherId: '',
        teacherName: gSheet.teacherName || '',
        subject: gSheet.subject || '',
        day1: gSheet.day1 || '',
        time1: gSheet.time1 || '',
        type: gSheet.type || '4-2500',
        isVip: Boolean(gSheet.isVip)
      });
    }
  }

  // Preserve any genuinely new group from secondary that is NOT deleted and NOT in primary
  for (const g of secondary.groups || []) {
    const cleanId = (g.id || '').trim().toUpperCase();
    if (!cleanId || isGroupDeleted(cleanId) || addedGroupIds.has(cleanId)) continue;
    addedGroupIds.add(cleanId);
    merged.groups.push({ ...g, id: cleanId });
    const sSheet = secondary.groupData?.[cleanId] || secondary.groupData?.[g.id];
    if (sSheet) {
      merged.groupData[cleanId] = { ...sSheet, groupId: cleanId };
    }
  }

  // Now, merge students per group
  for (const [gid, targetGroup] of Object.entries(merged.groupData)) {
    if (!targetGroup) continue;

    // Tombstone index for this group
    const groupDelItems = mergedDeletedStudents.filter((d) => (d.groupId || '').trim().toUpperCase() === gid);
    const delBarcodes = new Set<string>(
      groupDelItems.map((d) => (d.student?.barcode || '').trim().toUpperCase()).filter(Boolean)
    );
    const delNames = new Set<string>(
      groupDelItems.map((d) => normalizeArabicName(d.student?.name || '')).filter(Boolean)
    );

    const isStudentDeleted = (s: StudentRecord) => {
      if (!s) return false;
      const bc = (s.barcode || '').trim().toUpperCase();
      const nm = normalizeArabicName(s.name || '');
      if (bc && delBarcodes.has(bc)) return true;
      if (nm && delNames.has(nm)) return true;
      return false;
    };

    // Filter out any tombstoned students from primary's group
    let currentStudents = (targetGroup.students || []).filter((s) => !isStudentDeleted(s));

    // Check secondary group for any genuinely new students that don't exist in primary
    // SAFETY GUARD: Never merge students if the two groups belong to different GGID series or different subjects!
    const secondaryGroup = secondary.groupData?.[gid];
    const targetSeries = getSeriesPrefix(targetGroup.ggid);
    const secondarySeries = getSeriesPrefix(secondaryGroup?.ggid);
    const isSameGroupIdentity =
      Boolean(secondaryGroup) &&
      (!targetSeries || !secondarySeries || targetSeries === secondarySeries) &&
      (!targetGroup.subject ||
        !secondaryGroup?.subject ||
        normalizeArabicName(targetGroup.subject) === normalizeArabicName(secondaryGroup.subject));

    if (isSameGroupIdentity && secondaryGroup && Array.isArray(secondaryGroup.students)) {
      const existingBarcodes = new Set(
        currentStudents.map((s) => (s.barcode || '').trim().toUpperCase()).filter(Boolean)
      );
      const existingNames = new Set(
        currentStudents.map((s) => normalizeArabicName(s.name || '')).filter(Boolean)
      );

      let maxRowId = currentStudents.reduce((max, s) => Math.max(max, s.rowId || 0), 0);

      secondaryGroup.students.forEach((s) => {
        if (!s || !s.name || isSummaryRow(s, gid) || isStudentDeleted(s)) return;
        const bc = (s.barcode || '').trim().toUpperCase();
        const nm = normalizeArabicName(s.name || '');
        const alreadyExists = (bc && existingBarcodes.has(bc)) || (nm && existingNames.has(nm));
        if (!alreadyExists) {
          maxRowId++;
          const newStudent = { ...s, rowId: s.rowId > maxRowId ? s.rowId : maxRowId };
          currentStudents.push(newStudent);
          if (bc) existingBarcodes.add(bc);
          if (nm) existingNames.add(nm);
        }
      });
    }

    targetGroup.students = currentStudents;
  }

  // 4. Union paymentTransactions, strictly excluding transactions belonging to tombstoned/deleted students or deleted groups
  const existingTxIds = new Set<string>();
  const mergedTransactions: any[] = [];
  [...(primary.paymentTransactions || []), ...(secondary.paymentTransactions || [])].forEach((tx) => {
    if (!tx || !tx.groupId) return;
    if (isGroupDeleted(tx.groupId)) return;

    // Check if this tx belongs to a student who was tombstoned/deleted in this group
    const isDeleted = mergedDeletedStudents.some((d) => {
      if ((d.groupId || '').trim().toUpperCase() !== tx.groupId.trim().toUpperCase()) return false;
      const dBarcode = (d.student?.barcode || '').trim().toUpperCase();
      const txBarcode = (tx.studentBarcode || '').trim().toUpperCase();
      if (dBarcode && txBarcode && dBarcode === txBarcode) return true;
      const dNorm = normalizeArabicName(d.student?.name || '');
      const txNorm = normalizeArabicName(tx.studentName || '');
      if (dNorm && txNorm && dNorm === txNorm) return true;
      return false;
    });
    if (isDeleted) return;

    const txId = tx.id || `${tx.groupId}_${tx.studentRowId}_${tx.sessionIndex}_${tx.amount}_${tx.timestamp}`;
    if (!existingTxIds.has(txId)) {
      existingTxIds.add(txId);
      mergedTransactions.push(tx);
    }
  });
  merged.paymentTransactions = mergedTransactions;

  // 5. Merge printedReceipts by keeping the entry with the newest updatedAt timestamp per key
  const mergedPrintedReceipts: Record<string, any> = {};
  const allReceiptKeys = new Set([
    ...Object.keys(primary.printedReceipts || {}),
    ...Object.keys(secondary.printedReceipts || {})
  ]);
  allReceiptKeys.forEach((key) => {
    const gidPart = key.split('_')[0] || '';
    if (gidPart && isGroupDeleted(gidPart)) return;
    const pEntry = primary.printedReceipts?.[key];
    const sEntry = secondary.printedReceipts?.[key];
    if (pEntry && sEntry) {
      mergedPrintedReceipts[key] = (pEntry.updatedAt || 0) >= (sEntry.updatedAt || 0) ? pEntry : sEntry;
    } else if (pEntry || sEntry) {
      mergedPrintedReceipts[key] = (pEntry || sEntry)!;
    }
  });
  merged.printedReceipts = mergedPrintedReceipts;

  return merged;
}

// Resolve how a student's discount carries over on group renewal
const getNextRenewalDiscount = (
  s: StudentRecord
): { discount: DiscountType; customDiscountFee?: number; discountDuration?: DiscountDuration } => {
  const dur = s.discountDuration;
  if (dur === 'only_this_id') {
    return { discount: '1', customDiscountFee: undefined, discountDuration: undefined };
  }
  if (dur === 'always') {
    return { discount: s.discount || '1', customDiscountFee: s.customDiscountFee, discountDuration: 'always' };
  }
  if (typeof dur === 'number') {
    const nextDur = dur - 1;
    if (nextDur <= 1) {
      return { discount: s.discount || '1', customDiscountFee: s.customDiscountFee, discountDuration: 'only_this_id' };
    }
    return { discount: s.discount || '1', customDiscountFee: s.customDiscountFee, discountDuration: nextDur };
  }
  return { discount: s.discount || '1', customDiscountFee: s.customDiscountFee, discountDuration: undefined };
};

// Returns true once a group's course is definitively over for "never-started" cleanup:
// the group is ended AND its last session date is strictly in the past (so a student who
// shows up late on the final session day is never removed by mistake). Groups without
// dates fall back to an endedAt timestamp older than 24h.
const isCourseFinishedForCleanup = (
  sheet: GroupSheet,
  meta: GroupMeta | undefined,
  pricingTiers?: PricingTier[]
): boolean => {
  if (!isGroupEnded(sheet, meta, pricingTiers)) return false;
  const dates = (sheet.sessionDates || meta?.sessionDates || []).filter((d) => Boolean(d && String(d).trim()));
  const lastDate = dates.length > 0 ? formatToYYYYMMDD(dates[dates.length - 1]) : '';
  if (lastDate && /^\d{4}\/\d{2}\/\d{2}$/.test(lastDate)) {
    return formatToYYYYMMDD(new Date()) > lastDate;
  }
  const endedAt = sheet.endedAt ?? meta?.endedAt;
  return typeof endedAt === 'number' && Date.now() - endedAt >= 24 * 60 * 60 * 1000;
};

// Course-end cleanup: removes students who never attended a single session (and never paid)
// from groups whose course has finished. Removed rows are archived to the recycle bin so they
// can be restored. Pass onlyGroupId + force to run on demand for a single group.
export const purgeNeverStartedStudents = (
  centerData: CenterData,
  options?: { onlyGroupId?: string; force?: boolean }
): { updated: CenterData; removed: number } => {
  const groupData = centerData.groupData || {};
  let removed = 0;
  let workingGroupData: Record<string, GroupSheet> | null = null;
  const existingDeleted = centerData.deletedStudents || [];
  const existingIds = new Set(existingDeleted.map((d) => d.id));
  const newArchive: DeletedStudentArchiveItem[] = [];

  for (const [gid, sheet] of Object.entries(groupData)) {
    if (options?.onlyGroupId && gid !== options.onlyGroupId) continue;
    if (!sheet || !Array.isArray(sheet.students) || sheet.students.length === 0) continue;
    const meta = (centerData.groups || []).find((g) => g.id === gid);
    const finished = options?.force
      ? isGroupEnded(sheet, meta, centerData.pricingTiers)
      : isCourseFinishedForCleanup(sheet, meta, centerData.pricingTiers);
    if (!finished) continue;

    const toRemove = sheet.students.filter(
      (s) => !isSummaryRow(s, gid) && s.name && s.name.trim() && isNeverStartedAtCourseEnd(s)
    );
    if (toRemove.length === 0) continue;

    const removeIds = new Set(toRemove.map((s) => s.rowId));
    if (!workingGroupData) workingGroupData = { ...groupData };
    workingGroupData[gid] = { ...sheet, students: sheet.students.filter((s) => !removeIds.has(s.rowId)) };
    removed += toRemove.length;

    const now = Date.now();
    toRemove.forEach((s) => {
      const archiveId = `nostart-${gid}-${s.rowId}-${(s.barcode || s.name || '').trim()}`;
      if (existingIds.has(archiveId)) return;
      existingIds.add(archiveId);
      newArchive.push({
        id: archiveId,
        deletedAt: now,
        deletedAtStr: new Date(now).toLocaleString('ar-DZ'),
        groupId: gid,
        groupSubject: sheet.subject,
        teacherName: sheet.teacherName,
        student: { ...s },
        reason: 'حذف تلقائي: لم يحضر أي حصة حتى نهاية الفوج'
      });
    });
  }

  if (!workingGroupData || removed === 0) return { updated: centerData, removed: 0 };
  return {
    updated: {
      ...centerData,
      groupData: workingGroupData,
      deletedStudents: [...newArchive, ...existingDeleted]
    },
    removed
  };
};

// Auto-renew ended tail groups in each GGID series, carrying over the exact student list
const autoRenewEndedGroups = (centerData: CenterData): { updated: CenterData; changed: boolean } => {
  const groups = centerData.groups || [];
  const groupData = centerData.groupData || {};
  if (groups.length === 0) return { updated: centerData, changed: false };

  const bySeries = new Map<string, GroupMeta[]>();
  for (const g of groups) {
    const sheet = groupData[g.id];
    const prefix = getSeriesPrefix(g.ggid || sheet?.ggid);
    if (!prefix) continue;
    if (!bySeries.has(prefix)) bySeries.set(prefix, []);
    bySeries.get(prefix)!.push(g);
  }

  let workingGroups = [...groups];
  const workingGroupData = { ...groupData };
  const renewedIds = new Set<string>();
  let changed = false;

  const sortedSeriesEntries = Array.from(bySeries.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  for (const [seriesPrefix, seriesGroups] of sortedSeriesEntries) {
    // If ANY group in this series is still active (not ended), never auto-spawn another one.
    const hasActiveInSeries = seriesGroups.some((g) => {
      const sh = workingGroupData[g.id];
      return sh && !isGroupEnded(sh, g, centerData.pricingTiers);
    });
    if (hasActiveInSeries) continue;

    // Find the latest group in this series: sort by formatted start date, with numeric group ID tiebreaker
    // (groups missing a start date are treated as newest if their ID is higher, not sorted before dated groups).
    const sorted = [...seriesGroups].sort((a, b) => {
      const da = formatToYYYYMMDD(workingGroupData[a.id]?.sessionDates?.[0] || a.sessionDates?.[0] || '');
      const db = formatToYYYYMMDD(workingGroupData[b.id]?.sessionDates?.[0] || b.sessionDates?.[0] || '');
      if (da && db && da !== db) return da.localeCompare(db);
      return a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' });
    });
    const tailMeta = sorted[sorted.length - 1];
    const tailSheet = workingGroupData[tailMeta.id];
    if (!tailSheet) continue;

    // Never renew a group that already spawned a next cycle
    if (tailMeta.renewedToGroupId || tailSheet.renewedToGroupId) continue;

    // Respect group autoRenew setting (if disabled, never auto-create new ID)
    if (tailMeta.autoRenew === false || tailSheet.autoRenew === false) continue;

    if (!isGroupEnded(tailSheet, tailMeta, centerData.pricingTiers)) continue;

    const genuineStudents = (tailSheet.students || []).filter(
      (s) => !isSummaryRow(s, tailMeta.id) && s.name && s.name.trim() && !isNeverStartedAtCourseEnd(s)
    );
    if (genuineStudents.length === 0) continue;

    // Enforce 48-hour waiting period after the group ends AND after the last session date
    const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const sourceDatesCheck = (tailSheet.sessionDates || []).filter((d) => Boolean(d && typeof d === 'string' && d.trim()));
    const lastDateForCheck = sourceDatesCheck.length > 0 ? formatToYYYYMMDD(sourceDatesCheck[sourceDatesCheck.length - 1]) : '';
    if (lastDateForCheck && /^\d{4}\/\d{2}\/\d{2}$/.test(lastDateForCheck)) {
      const [yy, mm, dd] = lastDateForCheck.split('/').map(Number);
      const lastSessionNoonMs = new Date(yy, mm - 1, dd, 12, 0, 0).getTime();
      if (nowMs - lastSessionNoonMs < FORTY_EIGHT_HOURS_MS) {
        continue;
      }
    }
    const recordedEndedAt = tailSheet.endedAt ?? tailMeta.endedAt;
    if (!recordedEndedAt) {
      workingGroupData[tailMeta.id] = { ...tailSheet, endedAt: nowMs };
      workingGroups = workingGroups.map((g) => (g.id === tailMeta.id ? { ...g, endedAt: nowMs } : g));
      changed = true;
      continue;
    }
    if (nowMs - recordedEndedAt < FORTY_EIGHT_HOURS_MS) {
      continue;
    }

    const isVipGroup = Boolean(tailMeta.isVip ?? tailSheet.isVip ?? isVipGroupId(tailMeta.id));
    const groupLevel = tailMeta.level || tailSheet.level || getGroupLevelFromId(tailMeta.id);
    const newId = getNextGroupId(isVipGroup, workingGroups, groupLevel);
    if (workingGroupData[newId]) continue;

    const sessionCount = tailSheet.sessionCount || tailMeta.sessionCount || 4;
    const effectiveDay1 = tailSheet.day1 || tailMeta.day1 || 'السبت';
    const effectiveDay2 = tailSheet.day2 || tailMeta.day2;
    const sourceDates = (tailSheet.sessionDates || []).filter((d) => Boolean(d && typeof d === 'string' && d.trim()));
    const lastSessionDateStr = sourceDates.length > 0 ? sourceDates[sourceDates.length - 1] : null;
    const nextDate = getNextSessionDateAfter(lastSessionDateStr, effectiveDay1, effectiveDay2);
    const startStr = formatToYYYYMMDD(nextDate);
    const sessionDates = generateSessionDates(effectiveDay1, sessionCount, startStr, effectiveDay2);

    const groupType = tailSheet.type || tailMeta.type || (isVipGroup ? '4-10000' : '4-2500');
    const studentFee = tailSheet.studentFee ?? tailMeta.studentFee;
    const teacherPay = tailSheet.teacherPayPerStudent ?? tailMeta.teacherPayPerStudent;
    const schoolShare = tailSheet.schoolSharePerStudent ?? tailMeta.schoolSharePerStudent;

    const newStudents: StudentRecord[] = genuineStudents.map((s, idx) => {
      const nextDisc = getNextRenewalDiscount(s);
      return calcStudentFinancesPure(
        {
          rowId: idx + 1,
          name: s.name,
          phone: s.phone || '',
          barcode: s.barcode || '',
          discount: nextDisc.discount,
          customDiscountFee: nextDisc.customDiscountFee,
          discountDuration: nextDisc.discountDuration,
          attendance: Array(sessionCount).fill(''),
          payments: Array(sessionCount).fill(''),
          fee: 0,
          totalReceived: 0,
          teacherPay: 0,
          schoolEarn: 0,
          debt: 0,
          totalAttendance: 0
        },
        groupType,
        centerData.pricingTiers,
        { studentFee, teacherPayPerStudent: teacherPay, schoolSharePerStudent: schoolShare, sessionCount, isVip: isVipGroup, groupId: newId }
      );
    });

    const newGgid = buildGgid(seriesPrefix, newId);
    const newMeta: GroupMeta = {
      id: newId,
      ggid: newGgid,
      level: groupLevel,
      teacherId: tailMeta.teacherId || '',
      teacherName: tailSheet.teacherName || tailMeta.teacherName || '',
      subject: tailSheet.subject || tailMeta.subject || '',
      day1: effectiveDay1,
      time1: tailSheet.time1 || tailMeta.time1 || '',
      day2: effectiveDay2,
      time2: tailSheet.time2 || tailMeta.time2,
      type: groupType,
      isVip: isVipGroup,
      sessionCount,
      sessionDates,
      studentFee,
      teacherPayPerStudent: teacherPay,
      schoolSharePerStudent: schoolShare
    };
    const newSheet: GroupSheet = {
      groupId: newId,
      ggid: newGgid,
      level: groupLevel,
      teacherName: newMeta.teacherName,
      subject: newMeta.subject,
      day1: effectiveDay1,
      time1: newMeta.time1,
      day2: effectiveDay2,
      time2: newMeta.time2,
      sessionDates,
      sessionCount,
      isVip: isVipGroup,
      type: groupType,
      studentFee,
      teacherPayPerStudent: teacherPay,
      schoolSharePerStudent: schoolShare,
      students: newStudents
    };

    workingGroups = [
      ...workingGroups.map((g) => (g.id === tailMeta.id ? { ...g, renewedToGroupId: newId } : g)),
      newMeta
    ];
    workingGroupData[tailMeta.id] = { ...tailSheet, renewedToGroupId: newId };
    workingGroupData[newId] = newSheet;
    renewedIds.add(newId.trim().toUpperCase());
    changed = true;
  }

  if (!changed) return { updated: centerData, changed: false };
  const cleanedDeletedAfterRenew = (centerData.deletedGroups || []).filter(
    (g) => !renewedIds.has(g.trim().toUpperCase())
  );
  return {
    updated: {
      ...centerData,
      deletedGroups: cleanedDeletedAfterRenew,
      groups: workingGroups,
      groupData: workingGroupData
    },
    changed: true
  };
};

const sanitizeData = (centerData: CenterData): { cleaned: CenterData; changed: boolean } => {
  let changed = false;
  const newGroupData: Record<string, GroupSheet> = {};
  const idMap: Record<string, string> = {};
  const deletedGroupSet = new Set(
    (centerData.deletedGroups || [])
      .map((g) => g.trim().toUpperCase())
      .filter((g) => g !== 'BEM13' && g !== 'BEM14')
  );
  if ((centerData.deletedGroups || []).some((g) => g.trim().toUpperCase() === 'BEM13' || g.trim().toUpperCase() === 'BEM14')) {
    changed = true;
  }

  // Build global 1-to-1 bijection of student names to unique barcodes
  const existingBarcodeByNameMap = new Map<string, string>();
  const existingNameByBarcodeMap = new Map<string, string>();
  const existingBarcodeSet = new Set<string>();

  for (const sheet of Object.values(centerData.groupData || {})) {
    for (const s of sheet.students || []) {
      if (s.barcode?.trim()) {
        let b = s.barcode.trim();
        if (b.startsWith('STU-627')) {
          b = 'STU-27' + b.slice(7);
          s.barcode = b;
          changed = true;
        } else if (b.startsWith('STU-626')) {
          b = 'STU-26' + b.slice(7);
          s.barcode = b;
          changed = true;
        } else if (b.startsWith('STU-26')) {
          b = 'STU-27' + b.slice(6);
          s.barcode = b;
          changed = true;
        }
        const upperB = b.toUpperCase();
        existingBarcodeSet.add(upperB);
        if (s.name?.trim()) {
          const norm = s.name.trim().toLowerCase().replace(/\s+/g, ' ');
          if (!existingBarcodeByNameMap.has(norm)) {
            // Check if this barcode is already claimed by a DIFFERENT student
            if (!existingNameByBarcodeMap.has(upperB)) {
              existingBarcodeByNameMap.set(norm, b);
              existingNameByBarcodeMap.set(upperB, norm);
            } else if (existingNameByBarcodeMap.get(upperB) !== norm) {
              // Collision detected! Generate a fresh, guaranteed-unique barcode for this student
              const newB = generateUniqueStudentBarcode(Array.from(existingBarcodeSet), 'STU');
              existingBarcodeSet.add(newB.toUpperCase());
              existingBarcodeByNameMap.set(norm, newB);
              existingNameByBarcodeMap.set(newB.toUpperCase(), norm);
              s.barcode = newB;
              changed = true;
            }
          }
        }
      }
    }
  }

  for (const [gid, gSheet] of Object.entries(centerData.groupData || {})) {
    const originalStudents = gSheet.students || [];
    const cleanStudents = originalStudents.filter((s) => !isSummaryRow(s, gid));
    if (cleanStudents.length !== originalStudents.length) {
      changed = true;
    }

    // In-group student deduplication: guarantee no student name or barcode appears more than once in the group
    const deduplicatedStudents: StudentRecord[] = [];
    const seenIndicesByName = new Map<string, number>();
    const seenIndicesByBarcode = new Map<string, number>();

    cleanStudents.forEach((st) => {
      if (!st || !st.name || !st.name.trim()) return;
      const normName = normalizeArabicName(st.name);
      const cleanBarcode = (st.barcode || '').trim().toUpperCase();

      let targetIdx = -1;
      if (cleanBarcode && seenIndicesByBarcode.has(cleanBarcode)) {
        targetIdx = seenIndicesByBarcode.get(cleanBarcode)!;
      } else if (normName && seenIndicesByName.has(normName)) {
        targetIdx = seenIndicesByName.get(normName)!;
      }

      if (targetIdx >= 0) {
        changed = true;
        const target = deduplicatedStudents[targetIdx];

        // 1. Merge attendance
        const curAtt = target.attendance || [];
        const newAtt = st.attendance || [];
        const maxAttLen = Math.max(curAtt.length, newAtt.length, 4);
        const mergedAtt: AttendanceStatus[] = [];
        for (let i = 0; i < maxAttLen; i++) {
          const a1 = (curAtt[i] || '').trim().toUpperCase();
          const a2 = (newAtt[i] || '').trim().toUpperCase();
          if (a1 && a1 !== '') {
            mergedAtt.push(a1 as AttendanceStatus);
          } else if (a2 && a2 !== '') {
            mergedAtt.push(a2 as AttendanceStatus);
          } else {
            mergedAtt.push('' as AttendanceStatus);
          }
        }
        target.attendance = mergedAtt;

        // 2. Merge payments: keep highest payment per session, or consolidate if per-session 625 was used
        const curPay = target.payments || [];
        const newPay = st.payments || [];
        const cTot = curPay.reduce<number>((sum, x) => sum + (Number(x) || 0), 0);
        const nTot = newPay.reduce<number>((sum, x) => sum + (Number(x) || 0), 0);
        const has625 = curPay.some((x) => Number(x) === 625) || newPay.some((x) => Number(x) === 625);

        if (has625) {
          const bestTot = Math.max(cTot, nTot);
          target.payments = [bestTot > 0 ? bestTot : '', '', '', ''];
        } else {
          const maxPayLen = Math.max(curPay.length, newPay.length, 4);
          const mergedPay: (number | string)[] = [];
          for (let i = 0; i < maxPayLen; i++) {
            const p1 = Number(curPay[i]) || 0;
            const p2 = Number(newPay[i]) || 0;
            if (p2 > p1) {
              mergedPay.push(p2);
            } else if (p1 > 0) {
              mergedPay.push(p1);
            } else if (curPay[i] !== '' && curPay[i] !== undefined && curPay[i] !== null) {
              mergedPay.push(curPay[i]);
            } else {
              mergedPay.push(newPay[i] ?? '');
            }
          }
          target.payments = mergedPay;
        }

        // 3. Keep barcode if target didn't have one
        if ((!target.barcode || !target.barcode.trim()) && cleanBarcode) {
          target.barcode = cleanBarcode;
          seenIndicesByBarcode.set(cleanBarcode, targetIdx);
        }

        // 4. Keep phone if target didn't have one
        if ((!target.phone || !target.phone.trim()) && st.phone?.trim()) {
          target.phone = st.phone.trim();
        }

        // 5. Keep custom discount
        if ((!target.discount || target.discount === '1') && st.discount && st.discount !== '1') {
          target.discount = st.discount;
        }
      } else {
        const newIdx = deduplicatedStudents.length;
        const copy = { ...st };
        deduplicatedStudents.push(copy);
        if (normName) seenIndicesByName.set(normName, newIdx);
        if (cleanBarcode) seenIndicesByBarcode.set(cleanBarcode, newIdx);
      }
    });

    if (deduplicatedStudents.length !== cleanStudents.length) {
      changed = true;
    }

    // Ensure group ID follows strict format without hyphens or suffixes like BAC01-2, SEC01, BEM01
    let finalGid = gid.trim().toUpperCase();
    if (finalGid.includes('-') || finalGid.includes('_') || !isValidGroupId(finalGid).isValid) {
      const isVip = gSheet.isVip || isVipGroupId(finalGid);
      const level = (gSheet as any).level || getGroupLevelFromId(finalGid);
      const existingIds = [...Object.keys(newGroupData), ...(centerData.groups || []).map((g) => g.id)];
      finalGid = getNextGroupId(isVip, existingIds, level);
      idMap[gid] = finalGid;
      changed = true;
    }

    // Enforce 4 sessions for all groups as requested
    const sessionCount = 4;
    if (gSheet.sessionCount !== 4) {
      changed = true;
    }

    // Normalize sessionDates to YYYY/MM/DD and strictly cap to 4 sessions
    let currentDates = (gSheet.sessionDates || []).slice(0, 4);
    if ((gSheet.sessionDates || []).length !== 4) {
      changed = true;
    }

    const hasPlaceholders =
      currentDates.length === 0 ||
      currentDates.some((d) => !d || /^\d{1,2}$/.test(d.trim()) || d.includes('حصة') || !d.trim());

    let normalizedDates: string[];
    if (hasPlaceholders) {
      const allPlaceholders =
        currentDates.length === 0 ||
        currentDates.every((d) => !d || /^\d{1,2}$/.test(d.trim()) || d.includes('حصة') || !d.trim());

      if (allPlaceholders) {
        normalizedDates = generateSessionDates(gSheet.day1 || 'السبت', 4);
      } else {
        const firstValid = currentDates.find(
          (d) => /^\d{4}[./\-]\d{1,2}[./\-]\d{1,2}/.test(d) || /^\d{1,2}[./\-]\d{1,2}[./\-]\d{4}/.test(d)
        );
        normalizedDates = generateSessionDates(
          gSheet.day1 || 'السبت',
          4,
          firstValid ? formatToYYYYMMDD(firstValid) : undefined
        );
      }
      changed = true;
    } else {
      normalizedDates = currentDates.map((d) => {
        const formatted = formatToYYYYMMDD(d);
        if (formatted !== d) changed = true;
        return formatted;
      });
    }

    if (normalizedDates.length > 4) {
      normalizedDates = normalizedDates.slice(0, 4);
      changed = true;
    } else if (normalizedDates.length < 4) {
      normalizedDates = generateSessionDates(
        gSheet.day1 || 'السبت',
        4,
        normalizedDates[0] ? formatToYYYYMMDD(normalizedDates[0]) : undefined
      );
      changed = true;
    }

    const isVipGroup =
      finalGid.startsWith('BACV') ||
      finalGid.includes('VIP') ||
      Boolean(gSheet.isVip) ||
      Boolean(gSheet.type?.includes('10000'));
    const targetType = isVipGroup ? '4-10000' : (gSheet.type || '4-2500');
    if (gSheet.isVip !== isVipGroup || gSheet.type !== targetType) {
      changed = true;
    }

    // Enforce 4 sessions for all students, convert 'N' -> 'P' and 'M'/'C' -> '', ensure barcode exists, and recalculate finances
    let finalStudents: StudentRecord[] = deduplicatedStudents.map((s) => {
      let att = (s.attendance || []).slice(0, 4).map((a) => {
        const clean = String(a || '').trim().toUpperCase();
        if (clean === 'N') {
          changed = true;
          return 'P' as AttendanceStatus;
        }
        if (clean === 'M' || clean === 'م' || clean === 'C') {
          changed = true;
          return '' as AttendanceStatus;
        }
        return a;
      });
      while (att.length < 4) att.push('');
      let payments = (s.payments || []).slice(0, 4);
      while (payments.length < 4) payments.push('');
      if ((s.attendance || []).length !== 4) changed = true;

      // Consolidate legacy per-session 625 fragmentation across multiple slots (never move a single payment from session 2/3/4 to session 1)
      const pNum = payments.map((x) => (x === '' || isNaN(Number(x)) ? 0 : Number(x)));
      const nonZero = pNum.filter((x) => x > 0);
      if (nonZero.length > 1 && pNum.every((x) => x === 0 || x === 625)) {
        const groupFee = gSheet.studentFee || (targetType.includes('10000') ? 10000 : 2500);
        const total = pNum.reduce<number>((a, b) => a + b, 0);
        const latestSlot = pNum.reduce<number>((lastIdx, val, idx) => (val > 0 ? idx : lastIdx), 0);
        const consolidated: (number | string)[] = ['', '', '', ''];
        consolidated[latestSlot] = total >= groupFee ? groupFee : total;
        payments = consolidated;
        changed = true;
      }

      let barcode = s.barcode?.trim();
      if (barcode && barcode.startsWith('STU-627')) {
        barcode = 'STU-27' + barcode.slice(7);
        changed = true;
      } else if (barcode && barcode.startsWith('STU-626')) {
        barcode = 'STU-26' + barcode.slice(7);
        changed = true;
      } else if (barcode && barcode.startsWith('STU-26')) {
        barcode = 'STU-27' + barcode.slice(6);
        changed = true;
      }
      const normName = s.name?.trim().toLowerCase().replace(/\s+/g, ' ');
      if (normName && existingBarcodeByNameMap.has(normName)) {
        const canonicalBarcode = existingBarcodeByNameMap.get(normName)!;
        if (barcode !== canonicalBarcode) {
          barcode = canonicalBarcode;
          changed = true;
        }
      } else if (normName && !isSummaryRow(s, finalGid)) {
        barcode = generateUniqueStudentBarcode(Array.from(existingBarcodeSet), 'STU');
        existingBarcodeSet.add(barcode.toUpperCase());
        existingBarcodeByNameMap.set(normName, barcode);
        existingNameByBarcodeMap.set(barcode.toUpperCase(), normName);
        changed = true;
      }

      const calculated = calcStudentFinancesPure(
        {
          ...s,
          barcode,
          attendance: att,
          payments: payments
        },
        targetType,
        centerData.pricingTiers || (initialSeedData as unknown as CenterData).pricingTiers,
        {
          ...gSheet,
          groupId: finalGid,
          isVip: isVipGroup,
          sessionCount: gSheet.sessionCount || 4,
          students: deduplicatedStudents
        }
      );

      if (
        calculated.fee !== s.fee ||
        calculated.debt !== s.debt ||
        calculated.teacherPay !== s.teacherPay ||
        calculated.schoolEarn !== s.schoolEarn
      ) {
        changed = true;
      }

      return calculated;
    });

    // Clean up any legacy manual status: 'active' so groups default to dynamic session-based status ('auto')
    let finalStatus = gSheet.status;
    if (finalStatus === 'active') {
      finalStatus = undefined;
      changed = true;
    }

    if (deletedGroupSet.has(finalGid)) {
      changed = true;
      continue;
    }

    newGroupData[finalGid] = {
      ...gSheet,
      groupId: finalGid,
      sessionCount: 4,
      sessionDates: normalizedDates,
      status: finalStatus,
      isVip: isVipGroup,
      type: targetType,
      students: finalStudents
    };
  }

  // Reconcile already-transferred students: move any leftover surplus in 'CH' groups to their 'N' destination group
  const tiersForReconcile = centerData.pricingTiers || (initialSeedData as unknown as CenterData).pricingTiers;
  for (const [fromGid, fromSheet] of Object.entries(newGroupData)) {
    for (let sIdx = 0; sIdx < fromSheet.students.length; sIdx++) {
      const oldStu = fromSheet.students[sIdx];
      if (isSummaryRow(oldStu, fromGid)) continue;
      const hasCH = (oldStu.attendance || []).some((a) => String(a || '').trim().toUpperCase() === 'CH');
      if (!hasCH) continue;

      const surplus = Math.max(0, (oldStu.totalReceived || 0) - (oldStu.fee || 0));
      if (surplus <= 0) continue;

      const stuBarcode = (oldStu.barcode || '').trim().toUpperCase();
      const stuNormName = normalizeArabicName(oldStu.name || '');
      const fromNormSubj = normalizeArabicName(fromSheet.subject || '');

      // Find matching destination group where student has 'N' (no 'CH') and unpaid debt > 0
      const candidates: { toGid: string; toSheet: GroupSheet; toIdx: number; toStu: StudentRecord; sameSubject: boolean }[] = [];
      for (const [toGid, toSheet] of Object.entries(newGroupData)) {
        if (toGid === fromGid || toSheet.status === 'inactive') continue;
        const toIdx = toSheet.students.findIndex(
          (t) =>
            !isSummaryRow(t, toGid) &&
            ((stuBarcode && t.barcode && t.barcode.trim().toUpperCase() === stuBarcode) ||
              (stuNormName && normalizeArabicName(t.name || '') === stuNormName))
        );
        if (toIdx === -1) continue;
        const toStu = toSheet.students[toIdx];
        const toAtt = toStu.attendance || [];
        const hasEntry = toAtt.some((a) => {
          const c = String(a || '').trim().toUpperCase();
          return c === 'P' || c === 'N';
        });
        const toHasCH = toAtt.some((a) => String(a || '').trim().toUpperCase() === 'CH');
        if (hasEntry && !toHasCH && (toStu.debt || 0) > 0) {
          candidates.push({
            toGid,
            toSheet,
            toIdx,
            toStu,
            sameSubject: Boolean(fromNormSubj && normalizeArabicName(toSheet.subject || '') === fromNormSubj)
          });
        }
      }

      if (candidates.length === 0) continue;
      const best = candidates.find((c) => c.sameSubject) || candidates[0];

      const fromSessionLen = fromSheet.sessionDates?.length || fromSheet.sessionCount || 4;
      const updatedOldPayments = deductSurplusFromPayments(oldStu.payments, surplus, fromSessionLen);
      fromSheet.students[sIdx] = calcStudentFinancesPure(
        { ...oldStu, payments: updatedOldPayments },
        fromSheet.type,
        tiersForReconcile,
        fromSheet
      );

      const toSessionLen = best.toSheet.sessionDates?.length || best.toSheet.sessionCount || 4;
      const nSessionIdx = Math.max(
        0,
        (best.toStu.attendance || []).findIndex((a) => {
          const c = String(a || '').trim().toUpperCase();
          return c === 'P' || c === 'N';
        })
      );
      const updatedToPayments: (number | string)[] = [...(best.toStu.payments || [])];
      while (updatedToPayments.length < toSessionLen) updatedToPayments.push('');
      const existingAtN =
        typeof updatedToPayments[nSessionIdx] === 'number'
          ? (updatedToPayments[nSessionIdx] as number)
          : parseFloat(String(updatedToPayments[nSessionIdx])) || 0;
      updatedToPayments[nSessionIdx] = existingAtN + surplus;

      best.toSheet.students[best.toIdx] = calcStudentFinancesPure(
        { ...best.toStu, payments: updatedToPayments },
        best.toSheet.type,
        tiersForReconcile,
        best.toSheet
      );

      changed = true;
    }
  }

  // Deduplicate and sanitize groups array
  // Rule: It's normal to have BAC01 and BACV01, but never two BAC01 or two BACV01!
  const seenIds = new Set<string>();
  const cleanGroups: GroupMeta[] = [];
  for (const g of centerData.groups || []) {
    let cleanId = (idMap[g.id] || g.id).trim().toUpperCase();
    if (deletedGroupSet.has(cleanId)) {
      changed = true;
      continue;
    }
    const groupLevel = (g as any).level || getGroupLevelFromId(cleanId);
    const isGroupVip = isVipGroupId(cleanId) || cleanId.includes('VIP') || Boolean(g.isVip);
    if (cleanId.includes('-') || cleanId.includes('_') || !isValidGroupId(cleanId).isValid) {
      cleanId = getNextGroupId(isGroupVip, cleanGroups, groupLevel);
      changed = true;
    }
    let cleanStatus = g.status;
    if (cleanStatus === 'active') {
      cleanStatus = undefined;
      changed = true;
    }

    const groupType = isGroupVip ? '4-10000' : (g.type || '4-2500');

    if (!seenIds.has(cleanId)) {
      seenIds.add(cleanId);
      const syncedDates = newGroupData[cleanId]?.sessionDates || g.sessionDates;
      cleanGroups.push({ ...g, id: cleanId, level: groupLevel, status: cleanStatus, sessionCount: 4, sessionDates: syncedDates, isVip: isGroupVip, type: groupType });
    } else {
      // Duplicate ID detected - assign next ascending ID!
      const uniqueId = getNextGroupId(isGroupVip, cleanGroups, groupLevel);
      seenIds.add(uniqueId);
      const syncedDates = newGroupData[uniqueId]?.sessionDates || g.sessionDates;
      cleanGroups.push({ ...g, id: uniqueId, level: groupLevel, status: cleanStatus, sessionCount: 4, sessionDates: syncedDates, isVip: isGroupVip, type: groupType });
      changed = true;
    }
  }

  for (const gid of Object.keys(newGroupData)) {
    if (!seenIds.has(gid)) {
      const sheet = newGroupData[gid];
      cleanGroups.push({
        id: gid,
        teacherId: '',
        teacherName: sheet.teacherName || '',
        subject: sheet.subject || '',
        day1: sheet.day1 || '',
        time1: sheet.time1 || '',
        type: sheet.type || '4-2500',
        isVip: sheet.isVip || false
      });
      seenIds.add(gid);
      changed = true;
    }
  }

  let finalAcademicYear = centerData.academicYear || '2026/2027';
  if (finalAcademicYear !== '2026/2027') {
    finalAcademicYear = '2026/2027';
    changed = true;
  }

  // Clean up cross-series collision students in BAC62 (from BAC40) and BAC63 (from BAC39) if they have no attendance or payments
  const collisionPairs: [string, string][] = [
    ['BAC62', 'BAC39'],
    ['BAC63', 'BAC40']
  ];
  for (const [targetId, parentId] of collisionPairs) {
    const targetSheet = newGroupData[targetId];
    const parentSheet = newGroupData[parentId];
    if (targetSheet && parentSheet && targetSheet.students.length > parentSheet.students.length + 10) {
      const parentBarcodes = new Set(
        (parentSheet.students || []).map((s) => (s.barcode || '').trim().toUpperCase()).filter(Boolean)
      );
      const parentNames = new Set(
        (parentSheet.students || []).map((s) => normalizeArabicName(s.name || '')).filter(Boolean)
      );
      const cleanedStudents = targetSheet.students.filter((s) => {
        if (isSummaryRow(s, targetId)) return true;
        const bc = (s.barcode || '').trim().toUpperCase();
        const nm = normalizeArabicName(s.name || '');
        if ((bc && parentBarcodes.has(bc)) || (nm && parentNames.has(nm))) return true;
        const hasActivity =
          (s.attendance || []).some((a) => String(a || '').trim() !== '') ||
          (s.payments || []).some((p) => Number(p) > 0);
        return hasActivity;
      });
      if (cleanedStudents.length !== targetSheet.students.length) {
        newGroupData[targetId] = { ...targetSheet, students: cleanedStudents };
        changed = true;
      }
    }
  }

  // Ensure BAC13 and BEM07 stay stopped (autoRenew: false) unless explicitly enabled
  for (const stoppedId of ['BAC13', 'BEM07']) {
    if (newGroupData[stoppedId] && newGroupData[stoppedId].autoRenew === undefined) {
      newGroupData[stoppedId] = { ...newGroupData[stoppedId], autoRenew: false };
      changed = true;
    }
  }
  const finalCleanGroups = cleanGroups.map((g) =>
    (g.id === 'BAC13' || g.id === 'BEM07') && g.autoRenew === undefined
      ? { ...g, autoRenew: false }
      : g
  );

  const preRenewed: CenterData = {
    ...centerData,
    academicYear: finalAcademicYear,
    groups: finalCleanGroups,
    groupData: newGroupData,
    deletedGroups: Array.from(deletedGroupSet),
    paymentTransactions: centerData.paymentTransactions || [],
    deletedStudents: centerData.deletedStudents || []
  };

  const { updated: purgedPreRenew, removed: purgedCount } = purgeNeverStartedStudents(preRenewed);
  if (purgedCount > 0) changed = true;

  const { updated: finalRenewed, changed: renewChanged } = autoRenewEndedGroups(purgedPreRenew);
  if (renewChanged) changed = true;

  return {
    cleaned: finalRenewed,
    changed
  };
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<CenterData>(() => {
    const { cleaned } = sanitizeData(initialSeedData as unknown as CenterData);
    return cleaned;
  });
  const [isLoading, setIsLoading] = useState(false);
  const [selectedGroup, setSelectedGroupState] = useState<string>(() => {
    const { cleaned } = sanitizeData(initialSeedData as unknown as CenterData);
    const sorted = sortGroupsActiveFirstOldToNew(cleaned.groups, cleaned.groupData, cleaned.pricingTiers);
    return sorted[0]?.id || 'BAC01';
  });

  const setSelectedGroup = useCallback((id: string) => {
    if (!id) return;
    const cleanId = id.trim().toUpperCase();
    setSelectedGroupState(cleanId);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(SELECTED_GROUP_KEY, cleanId);
        if (window.location.pathname === '/attendance' || window.location.pathname === '/print') {
          const url = new URL(window.location.href);
          if (url.searchParams.get('group') !== cleanId) {
            url.searchParams.set('group', cleanId);
            window.history.replaceState({}, '', url.toString());
          }
        }
      } catch (e) { }
    }
  }, []);

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [lang, setLang] = useState<'ar' | 'en'>('ar');

  // Print Queue for deferred thermal receipts
  const [printQueue, setPrintQueue] = useState<QueuedReceipt[]>([]);

  const addToPrintQueue = (receipt: QueuedReceipt) => {
    setPrintQueue((prev) => {
      const next = [receipt, ...prev];
      try {
        localStorage.setItem('da3m_print_queue_v1', JSON.stringify(next));
      } catch (e) { }
      return next;
    });
  };

  const removeFromPrintQueue = (id: string) => {
    setPrintQueue((prev) => {
      const next = prev.filter((r) => r.id !== id);
      try {
        localStorage.setItem('da3m_print_queue_v1', JSON.stringify(next));
      } catch (e) { }
      return next;
    });
  };

  const clearPrintQueue = () => {
    setPrintQueue([]);
    try {
      localStorage.removeItem('da3m_print_queue_v1');
    } catch (e) { }
  };

  // Mark one or more student-group receipts as Printed (or Not Printed) persistently in CenterData
  const markReceiptsPrinted = (
    entries: { groupId: string; rowId?: number; studentName?: string; barcode?: string; paidAmount?: number }[],
    printed: boolean = true
  ) => {
    if (!entries || entries.length === 0) return;
    const currentData = dataRef.current || data;
    const nextPrinted = { ...(currentData.printedReceipts || {}) };
    const now = Date.now();
    const nowStr = `${formatToYYYYMMDD(new Date())} ${new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })}`;
    const settledPairs: { groupId: string; rowId: number }[] = [];
    let hasChanges = false;

    entries.forEach((entry) => {
      const gid = (entry.groupId || '').trim().toUpperCase();
      if (!gid) return;
      const gSheet = currentData.groupData[gid];
      let resolvedRowId = entry.rowId && entry.rowId > 0 ? entry.rowId : 0;
      let matchedStudent: StudentRecord | undefined;

      if (gSheet && Array.isArray(gSheet.students)) {
        if (resolvedRowId > 0) {
          matchedStudent = gSheet.students.find((s) => s.rowId === resolvedRowId);
        }
        if (!matchedStudent && (entry.barcode || entry.studentName)) {
          const bcUpper = (entry.barcode || '').trim().toUpperCase();
          const normName = entry.studentName ? normalizeArabicName(entry.studentName) : '';
          matchedStudent = gSheet.students.find(
            (s) =>
              !isSummaryRow(s, gid) &&
              ((bcUpper && s.barcode && s.barcode.trim().toUpperCase() === bcUpper) ||
                (normName && normalizeArabicName(s.name) === normName))
          );
          if (matchedStudent) {
            resolvedRowId = matchedStudent.rowId;
          }
        }
      }

      if (resolvedRowId <= 0 && !entry.studentName) return;
      const paidAmt =
        typeof entry.paidAmount === 'number' && entry.paidAmount > 0
          ? entry.paidAmount
          : matchedStudent?.totalReceived || 0;

      const statusPayload = {
        printed,
        updatedAt: now,
        printedAtStr: printed ? nowStr : undefined,
        paidAmountAtPrint: printed ? paidAmt : undefined
      };

      if (resolvedRowId > 0) {
        nextPrinted[`${gid}_${resolvedRowId}`] = statusPayload;
      }
      const normStudentName = normalizeArabicName(matchedStudent?.name || entry.studentName || '');
      if (normStudentName) {
        nextPrinted[`${gid}_NAME_${normStudentName}`] = statusPayload;
      }
      hasChanges = true;
      if (printed && resolvedRowId > 0) {
        settledPairs.push({ groupId: gid, rowId: resolvedRowId });
      }
    });

    if (!hasChanges) return;

    if (settledPairs.length > 0) {
      setPrintQueue((prev) => {
        const filtered = prev.filter(
          (q) =>
            !settledPairs.some(
              (sp) => sp.groupId === (q.groupId || '').trim().toUpperCase() && sp.rowId === q.studentRowId
            )
        );
        if (filtered.length !== prev.length) {
          try {
            localStorage.setItem('da3m_print_queue_v1', JSON.stringify(filtered));
          } catch (e) { }
        }
        return filtered;
      });
    }

    persistData({
      ...currentData,
      printedReceipts: nextPrinted
    });
  };

  const [cloudSyncStatus, setCloudSyncStatus] = useState<'synced' | 'syncing' | 'offline' | 'error'>('synced');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const cloudSyncTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isSavingRef = useRef<boolean>(false);
  const dataRef = useRef<CenterData>(data);
  dataRef.current = data;

  const clientIdRef = useRef<string>(
    typeof window !== 'undefined'
      ? (window as any).__DA3M_CLIENT_ID__ || (
        (window as any).__DA3M_CLIENT_ID__ = 'client_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now()
      )
      : 'server'
  );
  const hasPendingChangesRef = useRef<boolean>(
    typeof window !== 'undefined' && localStorage.getItem(UNSYNCED_CHANGES_KEY) === 'true'
  );
  const lastLocalEditTimeRef = useRef<number>(
    typeof window !== 'undefined' ? Number(localStorage.getItem(LAST_LOCAL_EDIT_KEY)) || 0 : 0
  );
  const syncChannelRef = useRef<any>(null);
  const lastSavedTimeRef = useRef<number>(
    typeof window !== 'undefined' ? Number(localStorage.getItem('da3m_last_saved_time')) || 0 : 0
  );
  const relationalSyncTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isSyncingRelationalRef = useRef<boolean>(false);

  // Sync relational tables (groups, teachers, students) in background for Supabase Table Editor
  const syncRelationalTables = async (centerData: CenterData) => {
    if (isSyncingRelationalRef.current) return;
    try {
      isSyncingRelationalRef.current = true;
      // 1. Teachers
      const teachersToInsert = (centerData.teachers || []).map((t) => ({
        id: t.id,
        name: t.name,
        phone: t.phone || '',
        subject: t.subject || ''
      }));
      if (teachersToInsert.length > 0) {
        await supabase.from('teachers').upsert(teachersToInsert);
      }
      const teacherIds = new Set(teachersToInsert.map((t) => t.id));

      // 2. Groups
      const groupsToInsert = (centerData.groups || []).map((g) => {
        const sheet = centerData.groupData[g.id] || {};
        return {
          id: g.id,
          teacher_id: g.teacherId && teacherIds.has(g.teacherId) ? g.teacherId : null,
          subject: g.subject || sheet.subject || '',
          day1: g.day1 || sheet.day1 || '',
          time1: g.time1 || sheet.time1 || '',
          day2: g.day2 || sheet.day2 || null,
          time2: g.time2 || sheet.time2 || null,
          type: g.type || sheet.type || '4-2500',
          is_vip: g.isVip || false,
          session_count: sheet.sessionCount || 4,
          student_fee: sheet.studentFee || null,
          teacher_rate: sheet.teacherPayPerStudent || null,
          status: g.status || null,
          session_dates: sheet.sessionDates || []
        };
      });
      if (groupsToInsert.length > 0) {
        await supabase.from('groups').upsert(groupsToInsert);
      }

      // Purge deleted groups and their students from relational tables
      if (centerData.deletedGroups && centerData.deletedGroups.length > 0) {
        try {
          await supabase.from('groups').delete().in('id', centerData.deletedGroups);
          await supabase.from('students').delete().in('group_id', centerData.deletedGroups);
        } catch {
          // ignore if column or schema not yet updated
        }
      }

      // 3. Students (Consolidated by unique student with multiple groups & balance)
      const studentMap = new Map<string, {
        name: string;
        phone: string;
        groups: string[];
        totalFee: number;
        totalPaid: number;
        totalDebt: number;
        balance: number;
        enrollments: any[];
      }>();

      for (const [gid, sheet] of Object.entries(centerData.groupData || {})) {
        for (const s of sheet.students || []) {
          if (s.name && !isSummaryRow(s, gid)) {
            const cleanName = s.name.trim();
            const phone = s.phone ? s.phone.trim() : '';
            const key = cleanName.toLowerCase();

            if (!studentMap.has(key)) {
              studentMap.set(key, {
                name: cleanName,
                phone: phone,
                groups: [gid],
                totalFee: s.fee || 0,
                totalPaid: s.totalReceived || 0,
                totalDebt: s.debt || 0,
                balance: (s.totalReceived || 0) - (s.fee || 0),
                enrollments: [{
                  groupId: gid,
                  rowId: s.rowId,
                  subject: sheet.subject || '',
                  teacherName: sheet.teacherName || '',
                  fee: s.fee || 0,
                  totalReceived: s.totalReceived || 0,
                  debt: s.debt || 0,
                  discount: s.discount || '1',
                  attendance: s.attendance || [],
                  payments: s.payments || []
                }]
              });
            } else {
              const item = studentMap.get(key)!;
              if (phone && !item.phone) item.phone = phone;
              if (!item.groups.includes(gid)) item.groups.push(gid);
              item.totalFee += (s.fee || 0);
              item.totalPaid += (s.totalReceived || 0);
              item.totalDebt += (s.debt || 0);
              item.balance = item.totalPaid - item.totalFee;
              item.enrollments.push({
                groupId: gid,
                rowId: s.rowId,
                subject: sheet.subject || '',
                teacherName: sheet.teacherName || '',
                fee: s.fee || 0,
                totalReceived: s.totalReceived || 0,
                debt: s.debt || 0,
                discount: s.discount || '1',
                attendance: s.attendance || [],
                payments: s.payments || []
              });
            }
          }
        }
      }

      const consolidatedStudents = Array.from(studentMap.values()).map((s) => ({
        name: s.name,
        phone: s.phone,
        groups: s.groups,
        balance: s.balance,
        total_fee: s.totalFee,
        total_paid: s.totalPaid,
        total_debt: s.totalDebt,
        enrollments: s.enrollments
      }));

      // Check if students table supports the unified multi-group schema
      const testRes = await supabase.from('students').insert(consolidatedStudents.slice(0, 1));
      if (!testRes.error) {
        // Table supports multi-group schema!
        await supabase.from('students').delete().neq('id', 0);
        for (let i = 0; i < consolidatedStudents.length; i += 100) {
          await supabase.from('students').insert(consolidatedStudents.slice(i, i + 100));
        }
      } else {
        // Legacy fallback until user executes the updated SQL
        const flatStudents: any[] = [];
        for (const [gid, sheet] of Object.entries(centerData.groupData || {})) {
          for (const s of sheet.students || []) {
            if (s.name && !isSummaryRow(s, gid)) {
              flatStudents.push({
                group_id: gid,
                row_id: s.rowId || 1,
                name: s.name,
                phone: s.phone || '',
                discount: s.discount ? String(s.discount) : '1',
                attendance: s.attendance || [],
                payments: s.payments || [],
                fee: s.fee || 0,
                total_received: s.totalReceived || 0,
                debt: s.debt || 0,
                teacher_pay: s.teacherPay || 0,
                school_earn: s.schoolEarn || 0
              });
            }
          }
        }
        if (flatStudents.length > 0) {
          await supabase.from('students').delete().neq('id', 0);
          for (let i = 0; i < flatStudents.length; i += 100) {
            await supabase.from('students').insert(flatStudents.slice(i, i + 100));
          }
        }
      }
    } catch (err) {
      console.warn('Relational tables background sync warning:', err);
    }
  };

  const scheduleRelationalSync = useCallback((centerData: CenterData) => {
    if (relationalSyncTimerRef.current) clearTimeout(relationalSyncTimerRef.current);
    // Debounce relational tables sync by 5 minutes to prevent heavy egress/IOPS churn
    relationalSyncTimerRef.current = setTimeout(() => {
      syncRelationalTables(centerData).catch((e) => console.warn(e));
    }, 5 * 60 * 1000);
  }, []);

  // Cloud save to Supabase with serialization, deduplication, and low-egress broadcast
  const saveToCloud = useCallback(async (dataSnapshot?: CenterData) => {
    if (isSavingRef.current) {
      hasPendingChangesRef.current = true;
      if (typeof window !== 'undefined') {
        localStorage.setItem(UNSYNCED_CHANGES_KEY, 'true');
      }
      return;
    }

    const targetData = dataSnapshot || dataRef.current;
    const targetLastModified =
      (targetData as any)?._last_modified_at || (dataRef.current as any)?._last_modified_at || 0;

    // EGRESS GUARD: Avoid redundant cloud saves if this exact state was already saved
    if (!dataSnapshot && lastSavedTimeRef.current && targetLastModified <= lastSavedTimeRef.current) {
      hasPendingChangesRef.current = false;
      if (typeof window !== 'undefined') {
        localStorage.removeItem(UNSYNCED_CHANGES_KEY);
      }
      setCloudSyncStatus('synced');
      return;
    }

    try {
      setCloudSyncStatus('syncing');
      isSavingRef.current = true;

      const now = Date.now();
      const rawDeleted = targetData.deletedStudents || dataRef.current.deletedStudents || [];
      // Keep most recent 100 deleted items to prevent JSON bloat and save bandwidth
      const trimmedDeleted = rawDeleted.slice(0, 100);

      const dataToSave = {
        ...targetData,
        paymentTransactions: targetData.paymentTransactions || dataRef.current.paymentTransactions || [],
        deletedStudents: trimmedDeleted,
        deletedGroups: targetData.deletedGroups || dataRef.current.deletedGroups || [],
        _client_id: clientIdRef.current,
        _saved_at: now,
        _last_modified_at: targetLastModified || now
      };

      const { error } = await supabase
        .from('center_data')
        .upsert({
          id: 'main',
          data: dataToSave,
          updated_at: new Date().toISOString()
        });

      if (error) {
        const errorMsg = (error as any)?.message || JSON.stringify(error);
        console.error('Supabase cloud sync error:', errorMsg, error);
        setCloudSyncStatus('offline');
        hasPendingChangesRef.current = true;
        if (typeof window !== 'undefined') {
          localStorage.setItem(UNSYNCED_CHANGES_KEY, 'true');
        }
      } else {
        // SUCCESS! Clear pending flags and update saved state
        hasPendingChangesRef.current = false;
        lastSavedTimeRef.current = dataToSave._last_modified_at;
        if (typeof window !== 'undefined') {
          localStorage.removeItem(UNSYNCED_CHANGES_KEY);
          localStorage.setItem('da3m_last_saved_time', String(lastSavedTimeRef.current));
        }
        setCloudSyncStatus('synced');
        setLastSyncedAt(new Date());

        // Broadcast lightweight ping (~75 bytes) to other tabs/devices instead of streaming 750 KB!
        if (syncChannelRef.current) {
          syncChannelRef.current.send({
            type: 'broadcast',
            event: 'data_changed',
            payload: {
              clientId: clientIdRef.current,
              savedAt: now,
              lastModifiedAt: dataToSave._last_modified_at
            }
          });
        }

        // Gently schedule relational tables sync in the background
        scheduleRelationalSync(targetData);
      }
    } catch (err) {
      console.error('Failed to sync to Supabase (offline or network error):', err);
      setCloudSyncStatus('offline');
      hasPendingChangesRef.current = true;
      if (typeof window !== 'undefined') {
        localStorage.setItem(UNSYNCED_CHANGES_KEY, 'true');
      }
    } finally {
      isSavingRef.current = false;
      // If user made edits while the network request was in flight, schedule save of latest data
      if (hasPendingChangesRef.current) {
        if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = setTimeout(() => {
          saveToCloud();
        }, 1500);
      }
    }
  }, [scheduleRelationalSync]);

  // Load from localStorage immediately, then fetch latest from Supabase
  useEffect(() => {
    let isMounted = true;

    try {
      const savedData = localStorage.getItem(STORAGE_KEY);
      if (savedData) {
        const parsed = JSON.parse(savedData);
        if (parsed && parsed.groupData) {
          const { cleaned, changed } = sanitizeData(parsed);
          dataRef.current = cleaned;
          setData(cleaned);
          if (changed) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
          }
        }
      } else {
        const { cleaned } = sanitizeData(initialSeedData as unknown as CenterData);
        dataRef.current = cleaned;
        setData(cleaned);
      }
      const savedTheme = localStorage.getItem(THEME_KEY) as 'light' | 'dark';
      if (savedTheme) setTheme(savedTheme);

      const savedLang = localStorage.getItem(LANG_KEY) as 'ar' | 'en';
      if (savedLang) setLang(savedLang);

      const savedGroup = localStorage.getItem(SELECTED_GROUP_KEY);
      if (savedGroup && savedGroup.trim()) {
        setSelectedGroupState(savedGroup.trim().toUpperCase());
      }
      try {
        const params = new URLSearchParams(window.location.search);
        const qGroup = params.get('group') || params.get('groupId');
        if (qGroup && qGroup.trim()) {
          setSelectedGroupState(qGroup.trim().toUpperCase());
        }
      } catch (e) { }

      try {
        const savedQueue = localStorage.getItem('da3m_print_queue_v1');
        if (savedQueue) {
          const parsedQueue = JSON.parse(savedQueue);
          if (Array.isArray(parsedQueue)) {
            setPrintQueue(parsedQueue);
          }
        }
      } catch (e) { }
    } catch (e) {
      console.error('Failed to load stored data:', e);
    } finally {
      setIsLoading(false);
    }

    // 1. Smart cloud fetch: Check updated_at first to save ~750 KB on every page load
    const fetchCloudData = async (forceFullFetch = false) => {
      try {
        const hasLocalUnsynced =
          typeof window !== 'undefined' && localStorage.getItem(UNSYNCED_CHANGES_KEY) === 'true';

        // Check metadata first (~50 bytes egress)
        const { data: metaRow, error: metaError } = await supabase
          .from('center_data')
          .select('updated_at')
          .eq('id', 'main')
          .maybeSingle();

        if (!isMounted) return;

        if (metaError) {
          const detail = (metaError as any)?.message || JSON.stringify(metaError);
          console.warn('Supabase fetch error, running offline:', detail, metaError);
          setCloudSyncStatus('offline');
          return;
        }

        if (!metaRow) {
          // Supabase is empty, initialize it with current data
          const { cleaned } = sanitizeData(initialSeedData as unknown as CenterData);
          saveToCloud(cleaned);
          return;
        }

        const remoteUpdatedAt = metaRow.updated_at ? new Date(metaRow.updated_at).getTime() : 0;
        const localLastModified =
          (dataRef.current as any)?._last_modified_at ||
          lastLocalEditTimeRef.current ||
          0;

        // If local has unsynced changes or is newer than cloud, NEVER OVERWRITE!
        // Instead, push local data to the cloud so offline changes are saved!
        if (hasLocalUnsynced || hasPendingChangesRef.current || localLastModified > remoteUpdatedAt) {
          console.log('Preserving local offline data and syncing to Supabase cloud...');
          setCloudSyncStatus('syncing');
          saveToCloud(dataRef.current);
          return;
        }

        const hasValidLocalData =
          dataRef.current &&
          dataRef.current.groups &&
          dataRef.current.groups.length > 0;

        // If local data exists and is already up-to-date with cloud, SKIP DOWNLOADING 750 KB BLOB!
        if (!forceFullFetch && hasValidLocalData && localLastModified >= remoteUpdatedAt) {
          lastSavedTimeRef.current = remoteUpdatedAt;
          setLastSyncedAt(new Date(metaRow.updated_at));
          setCloudSyncStatus('synced');
          return;
        }

        // Full fetch only when cloud has newer data or forced
        const { data: remoteRow, error } = await supabase
          .from('center_data')
          .select('data, updated_at')
          .eq('id', 'main')
          .maybeSingle();

        if (!isMounted) return;

        if (error || !remoteRow || !remoteRow.data) {
          if (error) {
            const detail = (error as any)?.message || JSON.stringify(error);
            console.warn('Supabase fetch full data error:', detail, error);
          }
          return;
        }

        const remoteData = remoteRow.data as any;
        const mergedRemote = mergeAttendanceSafely(remoteData, dataRef.current);
        const { cleaned } = sanitizeData(mergedRemote);
        dataRef.current = cleaned;
        setData(cleaned);
        const finalModified = (cleaned as any)?._last_modified_at || remoteUpdatedAt;
        lastSavedTimeRef.current = finalModified;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
          localStorage.removeItem(UNSYNCED_CHANGES_KEY);
          localStorage.setItem('da3m_last_saved_time', String(finalModified));
        } catch (e) { }
        setLastSyncedAt(new Date(remoteRow.updated_at || Date.now()));
        setCloudSyncStatus('synced');
      } catch (err) {
        console.warn('Network error reaching Supabase:', err);
        if (isMounted) setCloudSyncStatus('offline');
      }
    };

    fetchCloudData();

    // 2. High-Efficiency Realtime Channel: Uses Broadcast instead of postgres_changes
    // Broadcast transmits only ~75 bytes per sync instead of full 750 KB row payloads!
    const syncChannel = supabase.channel('center_data_sync_v1', {
      config: {
        broadcast: { self: false }
      }
    });

    syncChannel
      .on('broadcast', { event: 'data_changed' }, async ({ payload }) => {
        if (!payload || payload.clientId === clientIdRef.current) {
          return; // Skip own updates and empty messages
        }

        const hasLocalUnsynced =
          typeof window !== 'undefined' && localStorage.getItem(UNSYNCED_CHANGES_KEY) === 'true';

        // Prevent race condition: do not overwrite if local has unsaved changes or recent edits
        if (
          isSavingRef.current ||
          hasPendingChangesRef.current ||
          hasLocalUnsynced ||
          Date.now() - lastLocalEditTimeRef.current < 5000
        ) {
          return;
        }

        const remoteTime = payload.lastModifiedAt || payload.savedAt || 0;
        const localTime = (dataRef.current as any)?._last_modified_at || 0;

        // Fetch cloud data only if remote change is actually newer than our local state
        if (remoteTime > localTime) {
          console.log('Remote change detected via lightweight broadcast. Syncing...');
          await fetchCloudData(true);
        }
      })
      .subscribe();

    syncChannelRef.current = syncChannel;

    // 3. Real-Time Multi-Device Database Subscription for 'groups' table (INSERT, UPDATE, DELETE)
    const handleRemoteGroupEvent = (
      eventType: 'INSERT' | 'UPDATE' | 'DELETE',
      newGroupRow: any,
      oldGroupRow?: any
    ) => {
      const gid = ((newGroupRow?.id || oldGroupRow?.id) || '').trim().toUpperCase();
      if (!gid) return;

      const current = dataRef.current;

      if (eventType === 'INSERT') {
        const exists = (current.groups || []).some((g) => g.id.trim().toUpperCase() === gid);
        if (exists && current.groupData?.[gid]) return;

        const level = newGroupRow.level || getGroupLevelFromId(gid);
        const sessionCount = newGroupRow.session_count || 4;
        const sessionDates = Array.isArray(newGroupRow.session_dates) && newGroupRow.session_dates.length > 0
          ? newGroupRow.session_dates
          : generateSessionDates(newGroupRow.day1 || 'السبت', sessionCount);

        const newMeta: GroupMeta = {
          id: gid,
          teacherId: newGroupRow.teacher_id || '',
          teacherName: newGroupRow.teacher_name || current.groupData?.[gid]?.teacherName || '',
          subject: newGroupRow.subject || '',
          day1: newGroupRow.day1 || 'السبت',
          time1: newGroupRow.time1 || '',
          day2: newGroupRow.day2 || undefined,
          time2: newGroupRow.time2 || undefined,
          type: newGroupRow.type || '4-2500',
          isVip: Boolean(newGroupRow.is_vip),
          sessionCount,
          sessionDates,
          studentFee: newGroupRow.student_fee || undefined,
          teacherPayPerStudent: newGroupRow.teacher_rate || undefined,
          status: newGroupRow.status || undefined
        };

        const newSheet: GroupSheet = {
          groupId: gid,
          level,
          teacherName: newMeta.teacherName,
          subject: newMeta.subject,
          day1: newMeta.day1,
          time1: newMeta.time1,
          day2: newMeta.day2,
          time2: newMeta.time2,
          sessionDates,
          sessionCount,
          isVip: newMeta.isVip,
          type: newMeta.type,
          studentFee: newMeta.studentFee,
          teacherPayPerStudent: newMeta.teacherPayPerStudent,
          status: newMeta.status,
          students: current.groupData?.[gid]?.students || []
        };

        const updatedDeleted = (current.deletedGroups || []).filter(
          (g) => g.trim().toUpperCase() !== gid
        );

        const updatedData: CenterData = {
          ...current,
          deletedGroups: updatedDeleted,
          groups: [...(current.groups || []).filter((g) => g.id.trim().toUpperCase() !== gid), newMeta],
          groupData: {
            ...current.groupData,
            [gid]: newSheet
          }
        };

        dataRef.current = updatedData;
        setData(updatedData);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedData));
        } catch (e) { }
      } else if (eventType === 'UPDATE') {
        const existingMeta = (current.groups || []).find((g) => g.id.trim().toUpperCase() === gid);
        const existingSheet = current.groupData?.[gid];
        if (!existingMeta && !existingSheet) return;

        const updatedMeta: GroupMeta = {
          ...(existingMeta || { id: gid }),
          teacherId: newGroupRow.teacher_id !== undefined ? newGroupRow.teacher_id : existingMeta?.teacherId,
          teacherName: newGroupRow.teacher_name || existingMeta?.teacherName || '',
          subject: newGroupRow.subject || existingMeta?.subject || '',
          day1: newGroupRow.day1 || existingMeta?.day1 || 'السبت',
          time1: newGroupRow.time1 || existingMeta?.time1 || '',
          day2: newGroupRow.day2 !== undefined ? newGroupRow.day2 : existingMeta?.day2,
          time2: newGroupRow.time2 !== undefined ? newGroupRow.time2 : existingMeta?.time2,
          type: newGroupRow.type || existingMeta?.type || '4-2500',
          isVip: newGroupRow.is_vip !== undefined ? Boolean(newGroupRow.is_vip) : Boolean(existingMeta?.isVip),
          sessionCount: newGroupRow.session_count || existingMeta?.sessionCount || 4,
          sessionDates: newGroupRow.session_dates || existingMeta?.sessionDates || [],
          studentFee: newGroupRow.student_fee !== undefined ? newGroupRow.student_fee : existingMeta?.studentFee,
          teacherPayPerStudent: newGroupRow.teacher_rate !== undefined ? newGroupRow.teacher_rate : existingMeta?.teacherPayPerStudent,
          status: newGroupRow.status !== undefined ? newGroupRow.status : existingMeta?.status
        };

        const updatedSheet: GroupSheet = {
          ...(existingSheet || { groupId: gid, students: [] }),
          teacherName: updatedMeta.teacherName,
          subject: updatedMeta.subject,
          day1: updatedMeta.day1,
          time1: updatedMeta.time1,
          day2: updatedMeta.day2,
          time2: updatedMeta.time2,
          type: updatedMeta.type,
          isVip: updatedMeta.isVip,
          sessionCount: updatedMeta.sessionCount,
          sessionDates: updatedMeta.sessionDates || [],
          studentFee: updatedMeta.studentFee,
          teacherPayPerStudent: updatedMeta.teacherPayPerStudent,
          status: updatedMeta.status
        };

        const updatedData: CenterData = {
          ...current,
          groups: (current.groups || []).map((g) => (g.id.trim().toUpperCase() === gid ? updatedMeta : g)),
          groupData: {
            ...current.groupData,
            [gid]: updatedSheet
          }
        };

        dataRef.current = updatedData;
        setData(updatedData);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedData));
        } catch (e) { }
      } else if (eventType === 'DELETE') {
        const updatedDeleted = Array.from(new Set([...(current.deletedGroups || []), gid]));
        const updatedGroups = (current.groups || []).filter((g) => g.id.trim().toUpperCase() !== gid);
        const updatedGroupData = { ...current.groupData };
        delete updatedGroupData[gid];

        const updatedData: CenterData = {
          ...current,
          deletedGroups: updatedDeleted,
          groups: updatedGroups,
          groupData: updatedGroupData
        };

        dataRef.current = updatedData;
        setData(updatedData);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedData));
        } catch (e) { }
      }
    };

    // Supabase Postgres Realtime Subscription for 'groups' table
    const groupsDbChannel = supabase
      .channel('public_groups_realtime_v1')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'groups' },
        (payload) => {
          handleRemoteGroupEvent('INSERT', payload.new);
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'groups' },
        (payload) => {
          handleRemoteGroupEvent('UPDATE', payload.new);
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'groups' },
        (payload) => {
          handleRemoteGroupEvent('DELETE', payload.new, payload.old);
        }
      )
      .subscribe();

    // Multi-Device SSE Realtime Stream (ensures instant sync across all laptops connected via local network)
    let sseSource: EventSource | null = null;
    try {
      if (typeof window !== 'undefined') {
        sseSource = new EventSource('/api/realtime/groups');
        sseSource.addEventListener('group_change', (e: MessageEvent) => {
          try {
            const data = JSON.parse(e.data);
            if (data && data.originClientId !== clientIdRef.current) {
              const row = data.groupMeta || { id: data.groupId };
              handleRemoteGroupEvent(data.eventType, row, { id: data.groupId });
            }
          } catch (err) {
            console.error('SSE group_change parse error:', err);
          }
        });
      }
    } catch (e) {
      console.warn('SSE connection could not be established:', e);
    }

    // 4. Online/Offline & Auto-Sync listeners
    const handleOnline = () => {
      console.log('Internet reconnected. Syncing pending data to Supabase...');
      setCloudSyncStatus('syncing');
      saveToCloud(dataRef.current);
    };

    const handleOffline = () => {
      console.log('Internet disconnected. Operating in offline mode with local persistence.');
      setCloudSyncStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // 5. Cross-tab synchronization via localStorage storage event (0 network egress!)
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && parsed.groupData) {
            const { cleaned } = sanitizeData(parsed);
            dataRef.current = cleaned;
            setData(cleaned);
          }
        } catch (err) {
          console.error('Failed to sync from storage event', err);
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // 6. Check for cloud changes when tab regains focus (micro-check ~50 bytes)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const hasLocalUnsynced =
          typeof window !== 'undefined' && localStorage.getItem(UNSYNCED_CHANGES_KEY) === 'true';
        if (!hasLocalUnsynced && !isSavingRef.current) {
          fetchCloudData(false);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // 7. Gentle periodic auto-sync (every 60s instead of 8s) ONLY when offline changes exist
    const heartbeatTimer = setInterval(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const hasUnsynced =
        (typeof window !== 'undefined' && localStorage.getItem(UNSYNCED_CHANGES_KEY) === 'true') ||
        hasPendingChangesRef.current;
      if (hasUnsynced && !isSavingRef.current) {
        saveToCloud(dataRef.current);
      }
    }, 60000);

    return () => {
      isMounted = false;
      if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
      if (relationalSyncTimerRef.current) clearTimeout(relationalSyncTimerRef.current);
      clearInterval(heartbeatTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('storage', handleStorageChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      supabase.removeChannel(syncChannel);
      supabase.removeChannel(groupsDbChannel);
      if (sseSource) sseSource.close();
      syncChannelRef.current = null;
    };
  }, [saveToCloud]);

  // Save changes locally and debounce sync to Supabase
  const persistData = (newData: CenterData) => {
    const now = Date.now();
    const { updated: purgedData } = purgeNeverStartedStudents(newData);
    const { updated: autoRenewedData } = autoRenewEndedGroups(purgedData);
    const stampedData: CenterData = {
      ...autoRenewedData,
      paymentTransactions: autoRenewedData.paymentTransactions || dataRef.current.paymentTransactions || [],
      printedReceipts: autoRenewedData.printedReceipts || dataRef.current.printedReceipts || {},
      deletedStudents: autoRenewedData.deletedStudents || dataRef.current.deletedStudents || [],
      deletedGroups: autoRenewedData.deletedGroups || dataRef.current.deletedGroups || [],
      _last_modified_at: now,
      _client_id: clientIdRef.current
    } as any;

    // 1. Synchronously update dataRef so subsequent operations read latest state immediately
    dataRef.current = stampedData;
    hasPendingChangesRef.current = true;
    lastLocalEditTimeRef.current = now;

    // 2. Update React state
    setData(stampedData);

    // 3. Save to localStorage immediately with persistent unsynced flag
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stampedData));
      localStorage.setItem(UNSYNCED_CHANGES_KEY, 'true');
      localStorage.setItem(LAST_LOCAL_EDIT_KEY, now.toString());
    } catch (e) {
      console.error('Failed to persist data:', e);
    }

    // 4. Debounced cloud sync (2500ms) - batches rapid typing and clicks into a single network save
    if (cloudSyncTimerRef.current) {
      clearTimeout(cloudSyncTimerRef.current);
    }
    setCloudSyncStatus('syncing');
    cloudSyncTimerRef.current = setTimeout(() => {
      saveToCloud(dataRef.current);
    }, 2500);
  };

  // Manual one-click sync
  const syncNow = async () => {
    if (cloudSyncTimerRef.current) {
      clearTimeout(cloudSyncTimerRef.current);
    }
    await saveToCloud(dataRef.current);
    // User explicitly clicked sync, update relational tables as well
    await syncRelationalTables(dataRef.current);
  };

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    localStorage.setItem(THEME_KEY, nextTheme);
  };

  const toggleLang = () => {
    const nextLang = lang === 'ar' ? 'en' : 'ar';
    setLang(nextLang);
    localStorage.setItem(LANG_KEY, nextLang);
  };

  // Helper to recompute student finances according to pricing tier or group custom finances
  const calculateStudentFinances = (
    student: StudentRecord,
    groupType: string,
    pricingTiers: PricingTier[],
    groupFinances?: {
      studentFee?: number;
      teacherPayPerStudent?: number;
      schoolSharePerStudent?: number;
      sessionCount?: number;
      isVip?: boolean;
      groupId?: string;
      status?: 'active' | 'inactive';
      sessionDates?: string[];
      students?: StudentRecord[];
    }
  ): StudentRecord => {
    return calcStudentFinancesPure(student, groupType, pricingTiers, groupFinances);
  };

  // Atomic cycle attendance ('' -> P -> A -> CH -> '') with synchronous state updating
  const cycleAttendance = (groupId: string, rowId: number, sessionIndex: number): AttendanceStatus => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return '';

    const student = group.students.find((s) => s.rowId === rowId);
    if (!student) return '';

    const currentVal = (student.attendance?.[sessionIndex] || '').trim().toUpperCase();
    let next: AttendanceStatus = 'P';
    if (currentVal === '' || currentVal === 'N' || currentVal === 'M' || currentVal === 'C' || currentVal === 'S') next = 'P';
    else if (currentVal === 'P' || currentVal === 'ح') next = 'A';
    else if (currentVal === 'A' || currentVal === 'غ') next = 'CH';
    else if (currentVal === 'CH') next = '';
    else next = 'P';

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((s) => {
      if (s.rowId !== rowId) return s;
      const newAttendance = [...(s.attendance || [])];
      while (newAttendance.length < sessionCount) newAttendance.push('');
      newAttendance[sessionIndex] = next;
      return calculateStudentFinances(
        { ...s, attendance: newAttendance },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };

    persistData(updatedData);
    return next;
  };

  // Update attendance
  const updateAttendance = (groupId: string, rowId: number, sessionIndex: number, status: AttendanceStatus) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((student) => {
      if (student.rowId !== rowId) return student;
      const newAttendance = [...(student.attendance || [])];
      while (newAttendance.length < sessionCount) newAttendance.push('');
      newAttendance[sessionIndex] = status;
      return calculateStudentFinances(
        { ...student, attendance: newAttendance },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
  };


  // Atomically update student attendance and optional payment in one shot
  const recordAttendanceAndPayment = (
    groupId: string,
    rowId: number,
    sessionIndex: number,
    status: AttendanceStatus,
    paymentAmount?: number
  ) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((student) => {
      if (student.rowId !== rowId) return student;

      const newAttendance = [...(student.attendance || [])];
      while (newAttendance.length < sessionCount) newAttendance.push('');
      newAttendance[sessionIndex] = status;

      let newPayments = [...(student.payments || [])];
      while (newPayments.length < sessionCount) newPayments.push('');
      if (paymentAmount !== undefined && paymentAmount > 0) {
        const currentP = Number(newPayments[sessionIndex]) || 0;
        newPayments[sessionIndex] = currentP + paymentAmount;
      }

      return calculateStudentFinances(
        { ...student, attendance: newAttendance, payments: newPayments },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);

    if (paymentAmount !== undefined && paymentAmount > 0) {
      const student = group.students.find((s) => s.rowId === rowId);
      if (student) {
        recordPaymentTransaction({
          groupId,
          groupSubject: group.subject,
          teacherName: group.teacherName,
          studentRowId: rowId,
          studentName: student.name,
          studentPhone: student.phone,
          studentBarcode: student.barcode,
          sessionIndex,
          amount: paymentAmount,
          source: 'scanner'
        });
      }
    }
  };

  // Mark all students present for a session in a single batch operation
  const markAllPresent = (groupId: string, sessionIndex: number, studentRowIds?: number[]) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const rowIdSet = studentRowIds && studentRowIds.length > 0 ? new Set(studentRowIds) : null;
    const targetStudents = group.students.filter(
      (s) => !isSummaryRow(s, groupId) && (!rowIdSet || rowIdSet.has(s.rowId))
    );

    // Check if all target students are already 'P'. If so, toggle to clear ('')
    const allAlreadyPresent =
      targetStudents.length > 0 && targetStudents.every((s) => s.attendance[sessionIndex] === 'P');
    const targetStatus: AttendanceStatus = allAlreadyPresent ? '' : 'P';

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((student) => {
      if (isSummaryRow(student, groupId)) return student;
      if (rowIdSet && !rowIdSet.has(student.rowId)) return student;

      const newAttendance = [...(student.attendance || [])];
      while (newAttendance.length < sessionCount) newAttendance.push('');
      newAttendance[sessionIndex] = targetStatus;

      return calculateStudentFinances(
        { ...student, attendance: newAttendance },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
  };


  // Automated Absence Tracking: End session and automatically mark all unscanned/unattended students as Absent ('A')
  const endSessionAndMarkAbsent = (groupId: string, sessionIndex: number) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return { presentCount: 0, makeupCount: 0, absentCount: 0 };

    let presentCount = 0;
    let makeupCount = 0;
    let absentCount = 0;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((student) => {
      if (isSummaryRow(student, groupId)) return student;

      const currentStatus = student.attendance?.[sessionIndex] || '';
      const newAttendance = [...(student.attendance || [])];
      while (newAttendance.length < sessionCount) newAttendance.push('');

      if (currentStatus === 'P') {
        presentCount++;
      } else if (currentStatus === 'M') {
        makeupCount++;
      } else {
        // Any student who never scanned their barcode or has no record for this session becomes Absent ('A')
        newAttendance[sessionIndex] = 'A';
        absentCount++;
      }

      return calculateStudentFinances(
        { ...student, attendance: newAttendance },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);

    return { presentCount, makeupCount, absentCount };
  };

  // Record Covering/Make-up Attendance when a student attends another group's session
  const recordCoverAttendance = (
    activeGroupId: string,
    originalGroupId: string,
    studentRowId: number,
    sessionIndex: number,
    paymentAmount?: number,
    targetOriginalSessionIdx?: number,
    studentIdentifier?: { name?: string; barcode?: string }
  ) => {
    const currentData = dataRef.current;
    const activeGroup = currentData.groupData[activeGroupId];
    if (!activeGroup) return;

    const originalGroup = currentData.groupData[originalGroupId];
    if (!originalGroup) return;

    // Resolve original student strictly:
    // 1. By clean barcode
    // 2. By normalized Arabic name
    // 3. Fallback to rowId (verified against studentIdentifier if name provided)
    const normTargetName = normalizeArabicName(studentIdentifier?.name || '');
    const cleanTargetBarcode = (studentIdentifier?.barcode || '').trim().toUpperCase();

    let originalStudent: StudentRecord | undefined;

    if (cleanTargetBarcode) {
      originalStudent = originalGroup.students.find(
        (s) => !isSummaryRow(s, originalGroupId) && s.barcode && s.barcode.trim().toUpperCase() === cleanTargetBarcode
      );
    }

    if (!originalStudent && normTargetName) {
      originalStudent = originalGroup.students.find(
        (s) => !isSummaryRow(s, originalGroupId) && normalizeArabicName(s.name) === normTargetName
      );
    }

    if (!originalStudent) {
      const candidateByRow = originalGroup.students.find((s) => s.rowId === studentRowId);
      if (candidateByRow && (!normTargetName || normalizeArabicName(candidateByRow.name) === normTargetName)) {
        originalStudent = candidateByRow;
      }
    }

    if (!originalStudent) {
      console.warn(`[recordCoverAttendance] Student not found in group ${originalGroupId}`, {
        studentRowId,
        studentIdentifier
      });
      return;
    }

    // 1. In ORIGINAL group (e.g. BAC05 / BACV09): mark the session as 'P' (Present / حاضر)
    // As per user specification: "Take his attendance in his group for that session as 'P'!"
    const origSessionCount = originalGroup.sessionDates?.length || originalGroup.sessionCount || 4;
    let origIdx = targetOriginalSessionIdx !== undefined ? targetOriginalSessionIdx : sessionIndex;
    if (origIdx >= origSessionCount) origIdx = origSessionCount - 1;

    const newOrigAttendance: AttendanceStatus[] = [...(originalStudent.attendance || [])];
    while (newOrigAttendance.length < origSessionCount) newOrigAttendance.push('');
    newOrigAttendance[origIdx] = 'P';

    // Handle payment if provided during cover
    let newOrigPayments = [...(originalStudent.payments || [])];
    while (newOrigPayments.length < origSessionCount) newOrigPayments.push('');
    if (paymentAmount && paymentAmount > 0) {
      const currentP = Number(newOrigPayments[origIdx]) || 0;
      newOrigPayments[origIdx] = currentP + paymentAmount;
    }

    const updatedOriginalStudent = calculateStudentFinances(
      { ...originalStudent, attendance: newOrigAttendance, payments: newOrigPayments },
      originalGroup.type,
      currentData.pricingTiers,
      originalGroup
    );

    const updatedOriginalGroup: GroupSheet = {
      ...originalGroup,
      students: originalGroup.students.map((s) => (s.rowId === originalStudent!.rowId ? updatedOriginalStudent : s))
    };

    // 2. In ACTIVE group (e.g. BAC06): DO NOT add student name to the covering group!
    // As per user specification: "When the student cover the session don't write his name on the group that he covers in"
    // Also purge any legacy/dummy placeholder covering records from the active group if present.
    const normName = normalizeArabicName(originalStudent.name);
    const updatedActiveStudents = (activeGroup.students || []).filter(
      (s) => !(s.discount === 'تعويض' && normalizeArabicName(s.name) === normName)
    );
    const updatedActiveGroup: GroupSheet = {
      ...activeGroup,
      students: updatedActiveStudents
    };

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [originalGroupId]: updatedOriginalGroup,
        [activeGroupId]: updatedActiveGroup
      }
    };
    persistData(updatedData);

    if (paymentAmount && paymentAmount > 0) {
      recordPaymentTransaction({
        groupId: originalGroupId,
        groupSubject: originalGroup.subject,
        teacherName: originalGroup.teacherName,
        studentRowId: originalStudent.rowId,
        studentName: originalStudent.name,
        studentPhone: originalStudent.phone,
        studentBarcode: originalStudent.barcode,
        sessionIndex: origIdx,
        amount: paymentAmount,
        totalFee: updatedOriginalStudent.fee,
        totalReceived: updatedOriginalStudent.totalReceived,
        remainingDebt: updatedOriginalStudent.debt,
        paymentMethod: 'نقداً',
        source: 'multi_group',
        notes: `تسديد عند تعويض حصة ${origIdx + 1} بحضور في فوج ${activeGroupId}`
      });
    }
  };

  // Update payment installment
  const updatePayment = (groupId: string, rowId: number, paymentIndex: number, amount: number | string) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const studentBefore = group.students.find((s) => s.rowId === rowId);
    const oldP = Number(studentBefore?.payments?.[paymentIndex]) || 0;
    const newP = amount === '' ? 0 : Number(amount) || 0;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((student) => {
      if (student.rowId !== rowId) return student;
      const newPayments = [...(student.payments || [])];
      while (newPayments.length < sessionCount) newPayments.push('');
      newPayments[paymentIndex] = amount === '' ? '' : Number(amount) || 0;
      return calculateStudentFinances(
        { ...student, payments: newPayments },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);

    // Only record transaction if payment actually increased!
    if (newP > oldP && studentBefore) {
      recordPaymentTransaction({
        groupId,
        groupSubject: group.subject,
        teacherName: group.teacherName,
        studentRowId: rowId,
        studentName: studentBefore.name,
        studentPhone: studentBefore.phone,
        studentBarcode: studentBefore.barcode,
        sessionIndex: paymentIndex,
        amount: newP - oldP,
        source: 'payment_modal'
      });
    }
  };

  // Atomically update student payments and discount
  const updateStudentFullFinances = (
    groupId: string,
    rowId: number,
    payments: (number | string)[],
    discount?: DiscountType,
    customDiscountFee?: number,
    discountDuration?: DiscountDuration
  ) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const newPayments = payments.map((p) => (p === '' ? '' : Number(p) || 0));
    while (newPayments.length < sessionCount) newPayments.push('');

    const updatedStudents = group.students.map((student) => {
      if (student.rowId !== rowId) return student;
      const updated = {
        ...student,
        payments: newPayments,
        ...(discount !== undefined
          ? {
            discount,
            customDiscountFee: discount === 'custom' ? customDiscountFee : undefined,
            discountDuration: discount === '1' ? undefined : discountDuration
          }
          : {})
      };
      return calculateStudentFinances(updated, group.type, currentData.pricingTiers, group);
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);

    const student = group.students.find((s) => s.rowId === rowId);
    if (student) {
      const oldTotal = (student.payments || []).reduce<number>((acc, p) => acc + (Number(p) || 0), 0);
      const newTotal = newPayments.reduce<number>((acc, p) => acc + (Number(p) || 0), 0);
      if (newTotal < oldTotal) {
        removePaymentTransactionsForStudent(groupId, {
          rowId: student.rowId,
          name: student.name,
          barcode: student.barcode
        });
        newPayments.forEach((p, idx) => {
          const amt = Number(p) || 0;
          if (amt > 0) {
            recordPaymentTransaction({
              groupId,
              groupSubject: group.subject,
              teacherName: group.teacherName,
              studentRowId: rowId,
              studentName: student.name,
              studentPhone: student.phone,
              studentBarcode: student.barcode,
              sessionIndex: idx,
              amount: amt,
              source: 'payment_modal'
            });
          }
        });
      } else {
        newPayments.forEach((p, idx) => {
          const oldP = Number(student.payments?.[idx]) || 0;
          const newP = Number(p) || 0;
          if (newP > oldP) {
            recordPaymentTransaction({
              groupId,
              groupSubject: group.subject,
              teacherName: group.teacherName,
              studentRowId: rowId,
              studentName: student.name,
              studentPhone: student.phone,
              studentBarcode: student.barcode,
              sessionIndex: idx,
              amount: newP - oldP,
              source: 'payment_modal'
            });
          }
        });
      }
    }
  };

  // Reset student payment completely to 0 and recalculate debt
  const resetStudentPayment = (groupId: string, rowId: number) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const student = group.students.find((s) => s.rowId === rowId);
    if (!student) return;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const emptyPayments = Array(sessionCount).fill('');

    removePaymentTransactionsForStudent(groupId, {
      rowId: student.rowId,
      name: student.name,
      barcode: student.barcode
    });

    const updatedStudents = group.students.map((s) => {
      if (s.rowId !== rowId) return s;
      const updated = {
        ...s,
        payments: emptyPayments
      };
      return calculateStudentFinances(updated, group.type, currentData.pricingTiers, group);
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
  };


  // Batch update payments for multiple students for a specific session/day
  const batchUpdateSessionPayments = (
    groupId: string,
    sessionIndex: number,
    studentPayments: { rowId: number; amount: number | string }[]
  ) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const paymentMap = new Map<number, number | string>();
    studentPayments.forEach((sp) => paymentMap.set(sp.rowId, sp.amount));

    // Determine actual incremental payments before applying update
    const increments: { rowId: number; studentName: string; phone?: string; barcode?: string; amount: number }[] = [];
    group.students.forEach((student) => {
      if (paymentMap.has(student.rowId)) {
        const val = paymentMap.get(student.rowId);
        const newAmt = val === '' ? 0 : Number(val) || 0;
        const oldAmt = Number(student.payments?.[sessionIndex]) || 0;
        if (newAmt > oldAmt) {
          increments.push({
            rowId: student.rowId,
            studentName: student.name,
            phone: student.phone,
            barcode: student.barcode,
            amount: newAmt - oldAmt
          });
        }
      }
    });

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updatedStudents = group.students.map((student) => {
      if (!paymentMap.has(student.rowId)) return student;
      const val = paymentMap.get(student.rowId);
      const newPayments = [...(student.payments || [])];
      while (newPayments.length < sessionCount) newPayments.push('');
      newPayments[sessionIndex] = val === '' ? '' : Number(val) || 0;
      return calculateStudentFinances(
        { ...student, payments: newPayments },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);

    // ONLY record transactions for genuine positive payment increments
    increments.forEach((inc) => {
      if (inc.amount > 0) {
        recordPaymentTransaction({
          groupId,
          groupSubject: group.subject,
          teacherName: group.teacherName,
          studentRowId: inc.rowId,
          studentName: inc.studentName,
          studentPhone: inc.phone,
          studentBarcode: inc.barcode,
          sessionIndex,
          amount: inc.amount,
          source: 'batch'
        });
      }
    });
  };

  // Batch update all session payments across multiple students/sessions
  const batchUpdateAllSessionsPayments = (
    groupId: string,
    updates: { rowId: number; payments: (number | string)[] }[]
  ) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
    const updateMap = new Map<number, (number | string)[]>();
    updates.forEach((u) => updateMap.set(u.rowId, u.payments));

    // Record positive incremental payment transactions
    group.students.forEach((student) => {
      if (updateMap.has(student.rowId)) {
        const newPayments = updateMap.get(student.rowId)!;
        newPayments.forEach((val, sessionIdx) => {
          const newAmt = val === '' ? 0 : Number(val) || 0;
          const oldAmt = Number(student.payments?.[sessionIdx]) || 0;
          if (newAmt > oldAmt) {
            recordPaymentTransaction({
              groupId,
              groupSubject: group.subject,
              teacherName: group.teacherName,
              studentRowId: student.rowId,
              studentName: student.name,
              studentPhone: student.phone,
              studentBarcode: student.barcode,
              sessionIndex: sessionIdx,
              amount: newAmt - oldAmt,
              source: 'batch'
            });
          }
        });
      }
    });

    const updatedStudents = group.students.map((student) => {
      if (!updateMap.has(student.rowId)) return student;
      const rawPayments = updateMap.get(student.rowId)!;
      const normalizedPayments = rawPayments.map((p) => (p === '' ? '' : Number(p) || 0));
      while (normalizedPayments.length < sessionCount) normalizedPayments.push('');

      return calculateStudentFinances(
        { ...student, payments: normalizedPayments },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };

    persistData(updatedData);
  };


  // Update discount
  const updateDiscount = (groupId: string, rowId: number, discount: DiscountType) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const updatedStudents = group.students.map((student) => {
      if (student.rowId !== rowId) return student;
      return calculateStudentFinances(
        { ...student, discount },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
  };


  // Apply custom or preset discount + duration across one or more groups for a student
  const applyStudentDiscount = (
    studentIdentifier: { name: string; barcode?: string },
    targetGroupIds: string[],
    discount: DiscountType,
    customDiscountFee?: number,
    discountDuration?: DiscountDuration
  ) => {
    const currentData = dataRef.current;
    const normName = normalizeArabicName(studentIdentifier.name || '');
    const barcodeUpper = (studentIdentifier.barcode || '').trim().toUpperCase();
    const targetSet = new Set(targetGroupIds.map((g) => g.trim().toUpperCase()));

    const nextGroupData = { ...currentData.groupData };
    let anyChanged = false;

    for (const [gid, group] of Object.entries(nextGroupData)) {
      if (!targetSet.has(gid.toUpperCase())) continue;
      let groupChanged = false;
      const updatedStudents = (group.students || []).map((s) => {
        if (isSummaryRow(s, gid)) return s;
        const match =
          (barcodeUpper && s.barcode && s.barcode.trim().toUpperCase() === barcodeUpper) ||
          (normName && normalizeArabicName(s.name) === normName);
        if (!match) return s;
        groupChanged = true;
        return calculateStudentFinances(
          {
            ...s,
            discount,
            customDiscountFee: discount === 'custom' ? customDiscountFee : undefined,
            discountDuration
          },
          group.type,
          currentData.pricingTiers,
          group
        );
      });
      if (groupChanged) {
        nextGroupData[gid] = { ...group, students: updatedStudents };
        anyChanged = true;
      }
    }

    if (anyChanged) {
      persistData({
        ...currentData,
        groupData: nextGroupData
      });
    }
  };

  // Add new student
  const addStudent = (
    groupId: string,
    studentInfo: {
      name: string;
      phone: string;
      discount?: DiscountType;
      customDiscountFee?: number;
      discountDuration?: DiscountDuration;
      barcode?: string;
    }
  ): StudentRecord | null => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return null;

    const sessionCount = group.sessionDates?.length || group.sessionCount || 4;

    // Ensure rowId is strictly unique and never collides with any current OR deleted student in this group
    const maxExistingRowId = group.students.reduce((max, s) => Math.max(max, s.rowId || 0), 0);
    const maxDeletedRowId = (currentData.deletedStudents || [])
      .filter((d) => d.groupId === groupId)
      .reduce((max, d) => Math.max(max, d.student?.rowId || 0), 0);
    const rowId = Math.max(maxExistingRowId, maxDeletedRowId) + 1;

    // Collect all existing barcodes across the center
    const allStudentsList: StudentRecord[] = [];
    Object.values(currentData.groupData).forEach((g) => allStudentsList.push(...g.students));

    // If student already has a barcode in another group, reuse it; otherwise generate a new unique one
    const existingSameName = allStudentsList.find(
      (s) => s.name.trim().toLowerCase() === studentInfo.name.trim().toLowerCase() && s.barcode
    );
    const barcode =
      studentInfo.barcode?.trim() ||
      existingSameName?.barcode ||
      generateUniqueStudentBarcode(allStudentsList, 'STU');

    const cleanBarcode = barcode.trim().toUpperCase();
    const cleanNormName = normalizeArabicName(studentInfo.name.trim());

    // Clear any previous tombstone in deletedStudents for this student in this group
    const updatedDeleted = (currentData.deletedStudents || []).filter((d) => {
      if (d.groupId !== groupId) return true;
      if (cleanBarcode && d.student?.barcode && d.student.barcode.trim().toUpperCase() === cleanBarcode) return false;
      if (cleanNormName && normalizeArabicName(d.student?.name || '') === cleanNormName) return false;
      return true;
    });

    const newStudentRaw: StudentRecord = {
      rowId,
      name: studentInfo.name.trim(),
      phone: studentInfo.phone ? studentInfo.phone.trim() : '',
      barcode,
      attendance: Array(sessionCount).fill(''),
      discount: studentInfo.discount || '1',
      customDiscountFee: studentInfo.customDiscountFee,
      discountDuration: studentInfo.discountDuration,
      fee: 0,
      payments: Array(sessionCount).fill(''),
      totalReceived: 0,
      teacherPay: 0,
      schoolEarn: 0,
      debt: 0,
      totalAttendance: 0
    };

    const calculatedStudent = calculateStudentFinances(newStudentRaw, group.type, currentData.pricingTiers, group);

    const updatedData: CenterData = {
      ...currentData,
      deletedStudents: updatedDeleted,
      groupData: {
        ...currentData.groupData,
        [groupId]: {
          ...group,
          students: [...group.students, calculatedStudent]
        }
      }
    };
    persistData(updatedData);
    return calculatedStudent;
  };

  // Enroll student in multiple groups with immediate payments
  const enrollStudentMultiGroups = (
    studentInfo: {
      name: string;
      phone: string;
      discount?: DiscountType;
      customDiscountFee?: number;
      discountDuration?: DiscountDuration;
      barcode?: string;
    },
    enrollments: { groupId: string; paymentAmount: number | string }[]
  ): { groupId: string; rowId: number; fee: number; paid: number; debt: number }[] => {
    const currentData = dataRef.current;
    const updatedGroupData = { ...currentData.groupData };
    const results: { groupId: string; rowId: number; fee: number; paid: number; debt: number }[] = [];

    // Collect existing barcodes across the center
    const allStudentsList: StudentRecord[] = [];
    Object.values(updatedGroupData).forEach((g) => allStudentsList.push(...g.students));

    const existingSameName = allStudentsList.find(
      (s) => s.name.trim().toLowerCase() === studentInfo.name.trim().toLowerCase() && s.barcode
    );
    const resolvedBarcode =
      studentInfo.barcode?.trim() ||
      existingSameName?.barcode ||
      generateUniqueStudentBarcode(allStudentsList, 'STU');

    const cleanBarcode = resolvedBarcode.trim().toUpperCase();
    const cleanNormName = normalizeArabicName(studentInfo.name.trim());
    const targetGroupIds = new Set(enrollments.map((e) => e.groupId));

    // Clear any previous tombstone in deletedStudents for this student in these groups
    const updatedDeleted = (currentData.deletedStudents || []).filter((d) => {
      if (!targetGroupIds.has(d.groupId)) return true;
      if (cleanBarcode && d.student?.barcode && d.student.barcode.trim().toUpperCase() === cleanBarcode) return false;
      if (cleanNormName && normalizeArabicName(d.student?.name || '') === cleanNormName) return false;
      return true;
    });

    enrollments.forEach(({ groupId, paymentAmount }) => {
      const group = updatedGroupData[groupId];
      if (!group) return;

      const sessionCount = group.sessionDates?.length || group.sessionCount || 4;
      const maxExistingRowId = group.students.reduce((max, s) => Math.max(max, s.rowId || 0), 0);
      const maxDeletedRowId = (currentData.deletedStudents || [])
        .filter((d) => d.groupId === groupId)
        .reduce((max, d) => Math.max(max, d.student?.rowId || 0), 0);
      const rowId = Math.max(maxExistingRowId, maxDeletedRowId) + 1;

      const targetSessionIdx = Math.min(
        sessionCount - 1,
        Math.max(0, resolvePaymentSessionIndex(group, undefined, new Date()))
      );
      const initialPayments: (number | string)[] = Array(sessionCount).fill('');
      const payNum = Number(paymentAmount) || 0;
      if (payNum > 0) {
        initialPayments[targetSessionIdx] = payNum;
      }

      const newStudentRaw: StudentRecord = {
        rowId,
        name: studentInfo.name.trim(),
        phone: studentInfo.phone ? studentInfo.phone.trim() : '',
        barcode: resolvedBarcode,
        attendance: Array(sessionCount).fill(''),
        discount: studentInfo.discount || '1',
        customDiscountFee: studentInfo.customDiscountFee,
        discountDuration: studentInfo.discountDuration,
        fee: 0,
        payments: initialPayments,
        totalReceived: payNum,
        teacherPay: 0,
        schoolEarn: 0,
        debt: 0,
        totalAttendance: 0
      };

      const calculatedStudent = calculateStudentFinances(newStudentRaw, group.type, currentData.pricingTiers, group);

      updatedGroupData[groupId] = {
        ...group,
        students: [...group.students, calculatedStudent]
      };

      results.push({
        groupId,
        rowId,
        fee: calculatedStudent.fee,
        paid: calculatedStudent.totalReceived,
        debt: calculatedStudent.debt
      });

      // Record transaction immediately for audit log & receipt history
      if (payNum > 0) {
        recordPaymentTransaction({
          groupId,
          groupSubject: group.subject,
          teacherName: group.teacherName,
          studentRowId: rowId,
          studentName: studentInfo.name.trim(),
          studentPhone: studentInfo.phone ? studentInfo.phone.trim() : '',
          studentBarcode: resolvedBarcode,
          sessionIndex: targetSessionIdx,
          amount: payNum,
          source: 'multi_group'
        });
      }
    });

    const updatedData: CenterData = {
      ...currentData,
      deletedStudents: updatedDeleted,
      groupData: updatedGroupData
    };
    persistData(updatedData);

    return results;
  };

  // Atomically record payments for a student across multiple groups (existing or new enrollments)
  const recordMultiGroupPayment = (
    studentIdentifier: { name: string; barcode?: string; phone?: string; discount?: DiscountType },
    payments: { groupId: string; paymentAmount: number | string }[]
  ): { groupId: string; rowId: number; fee: number; paidNow: number; totalReceived: number; debt: number; sessionIndex?: number }[] => {
    const currentData = dataRef.current;
    const updatedGroupData = { ...currentData.groupData };
    const results: { groupId: string; rowId: number; fee: number; paidNow: number; totalReceived: number; debt: number; sessionIndex: number }[] = [];
    const cleanName = studentIdentifier.name.trim();
    const cleanNormName = normalizeArabicName(cleanName);
    const barcodeUpper = studentIdentifier.barcode?.trim().toUpperCase();

    // Collect all existing barcodes across center if needed
    const allStudentsList: StudentRecord[] = [];
    Object.values(updatedGroupData).forEach((g) => allStudentsList.push(...g.students));
    const existingSame = allStudentsList.find(
      (s) =>
        (barcodeUpper && s.barcode && s.barcode.toUpperCase() === barcodeUpper) ||
        (cleanNormName && normalizeArabicName(s.name) === cleanNormName)
    );
    const resolvedBarcode =
      barcodeUpper ||
      existingSame?.barcode ||
      generateUniqueStudentBarcode(allStudentsList, 'STU');
    const resolvedPhone = studentIdentifier.phone?.trim() || existingSame?.phone || '';
    const resolvedDiscount = studentIdentifier.discount || existingSame?.discount || '1';

    const targetGroupIds = new Set(payments.map((p) => p.groupId));
    const updatedDeleted = (currentData.deletedStudents || []).filter((d) => {
      if (!targetGroupIds.has(d.groupId)) return true;
      if (resolvedBarcode && d.student?.barcode && d.student.barcode.trim().toUpperCase() === resolvedBarcode) return false;
      if (cleanNormName && normalizeArabicName(d.student?.name || '') === cleanNormName) return false;
      return true;
    });

    payments.forEach(({ groupId, paymentAmount }) => {
      const group = updatedGroupData[groupId];
      if (!group) return;

      const payNum = Number(paymentAmount) || 0;
      const sessionCount = group.sessionDates?.length || group.sessionCount || 4;

      // Check if student already exists in this group
      const existingStudentIdx = group.students.findIndex(
        (s) =>
          !isSummaryRow(s, groupId) &&
          ((resolvedBarcode && s.barcode && s.barcode.toUpperCase() === resolvedBarcode) ||
            normalizeArabicName(s.name) === cleanNormName)
      );

      if (existingStudentIdx !== -1) {
        // Update existing student in this group
        const currentStudent = group.students[existingStudentIdx];
        const newPayments = [...(currentStudent.payments || [])];
        while (newPayments.length < sessionCount) newPayments.push('');

        const targetIdx = Math.min(
          sessionCount - 1,
          Math.max(0, resolvePaymentSessionIndex(group, currentStudent, new Date()))
        );

        if (payNum > 0) {
          const existingReceived = (currentStudent.payments || []).reduce<number>((sum, p) => {
            const val = typeof p === 'number' ? p : parseFloat(String(p));
            return sum + (isNaN(val) ? 0 : val);
          }, 0);

          // If the student already has 0 debt and already paid at least this amount, avoid double charging
          if (currentStudent.debt === 0 && existingReceived >= payNum && existingReceived > 0) {
            // Already paid, do not duplicate
          } else {
            // Place payment into the synchronized session slot (today's session / latest studied session)
            const currentP = Number(newPayments[targetIdx]) || 0;
            newPayments[targetIdx] = currentP + payNum;
          }
        }

        const calculated = calculateStudentFinances(
          { ...currentStudent, payments: newPayments },
          group.type,
          currentData.pricingTiers,
          { ...group, groupId }
        );

        const newStudents = [...group.students];
        newStudents[existingStudentIdx] = calculated;
        updatedGroupData[groupId] = { ...group, students: newStudents };

        results.push({
          groupId,
          rowId: calculated.rowId,
          fee: calculated.fee,
          paidNow: payNum,
          totalReceived: calculated.totalReceived,
          debt: calculated.debt,
          sessionIndex: targetIdx
        });
      } else {
        // Enroll student in this group
        const maxExistingRowId = group.students.reduce((max, s) => Math.max(max, s.rowId || 0), 0);
        const maxDeletedRowId = (currentData.deletedStudents || [])
          .filter((d) => d.groupId === groupId)
          .reduce((max, d) => Math.max(max, d.student?.rowId || 0), 0);
        const rowId = Math.max(maxExistingRowId, maxDeletedRowId) + 1;

        const targetIdx = Math.min(
          sessionCount - 1,
          Math.max(0, resolvePaymentSessionIndex(group, undefined, new Date()))
        );
        const initialPayments: (number | string)[] = Array(sessionCount).fill('');
        if (payNum > 0) {
          initialPayments[targetIdx] = payNum;
        }

        const newStudentRaw: StudentRecord = {
          rowId,
          name: cleanName,
          phone: resolvedPhone,
          barcode: resolvedBarcode,
          attendance: Array(sessionCount).fill(''),
          discount: resolvedDiscount,
          fee: 0,
          payments: initialPayments,
          totalReceived: payNum,
          teacherPay: 0,
          schoolEarn: 0,
          debt: 0,
          totalAttendance: 0
        };

        const calculated = calculateStudentFinances(newStudentRaw, group.type, currentData.pricingTiers, { ...group, groupId });

        updatedGroupData[groupId] = {
          ...group,
          students: [...group.students, calculated]
        };

        results.push({
          groupId,
          rowId,
          fee: calculated.fee,
          paidNow: payNum,
          totalReceived: calculated.totalReceived,
          debt: calculated.debt,
          sessionIndex: targetIdx
        });
      }
    });

    const updatedData: CenterData = {
      ...currentData,
      deletedStudents: updatedDeleted,
      groupData: updatedGroupData
    };
    persistData(updatedData);

    results.forEach((r) => {
      if (r.paidNow > 0) {
        const grp = updatedGroupData[r.groupId];
        recordPaymentTransaction({
          groupId: r.groupId,
          groupSubject: grp?.subject,
          teacherName: grp?.teacherName,
          studentRowId: r.rowId,
          studentName: cleanName,
          studentPhone: resolvedPhone,
          studentBarcode: resolvedBarcode,
          sessionIndex: r.sessionIndex,
          amount: r.paidNow,
          source: 'multi_group'
        });
      }
    });

    return results;
  };

  // Delete student with soft-delete archiving to recycle bin and payment purge
  const deleteStudent = (groupId: string, rowId: number) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const studentToDelete = group.students.find((s) => s.rowId === rowId);
    if (!studentToDelete) return;

    const updatedStudents = group.students.filter((s) => s.rowId !== rowId);

    const archiveItem = {
      id: `del-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      deletedAt: Date.now(),
      deletedAtStr: new Date().toLocaleString('ar-DZ'),
      groupId,
      groupSubject: group.subject,
      teacherName: group.teacherName,
      student: { ...studentToDelete },
      reason: 'حذف يدوي من القائمة'
    };

    const existingDeleted = currentData.deletedStudents || [];
    const updatedDeleted = [archiveItem, ...existingDeleted];

    // Purge payment transactions for this student in this group
    const normDelName = normalizeArabicName(studentToDelete.name || '');
    const updatedTransactions = (currentData.paymentTransactions || []).filter((tx) => {
      if (tx.groupId !== groupId) return true;
      if (tx.studentRowId && tx.studentRowId === rowId) return false;
      if (studentToDelete.barcode && tx.studentBarcode && tx.studentBarcode === studentToDelete.barcode) return false;
      if (normDelName && tx.studentName && normalizeArabicName(tx.studentName) === normDelName) return false;
      return true;
    });

    // Also remove from localStorage transactions
    removePaymentTransactionsForStudent(groupId, {
      rowId,
      name: studentToDelete.name,
      barcode: studentToDelete.barcode
    });

    const updatedData: CenterData = {
      ...currentData,
      deletedStudents: updatedDeleted,
      paymentTransactions: updatedTransactions,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
  };


  // Delete student globally across all groups or specified groups
  const deleteStudentGlobally = (params: {
    name: string;
    barcode?: string;
    phone?: string;
    groupIds?: string[];
  }) => {
    const currentData = dataRef.current;
    const normName = normalizeArabicName(params.name || '');
    const barcode = (params.barcode || '').trim();

    const targetGroupIds = params.groupIds && params.groupIds.length > 0
      ? params.groupIds
      : Object.keys(currentData.groupData);

    let hasChanges = false;
    const newGroupData = { ...currentData.groupData };
    const newDeleted = [...(currentData.deletedStudents || [])];
    let newTransactions = [...(currentData.paymentTransactions || [])];

    targetGroupIds.forEach((gid) => {
      const group = newGroupData[gid];
      if (!group || !group.students) return;

      const studentToDelete = group.students.find((s) => {
        if (!s || !s.name) return false;
        if (normName && normalizeArabicName(s.name) === normName) return true;
        if (barcode && s.barcode && s.barcode.trim() === barcode) return true;
        return false;
      });

      if (!studentToDelete) return;

      hasChanges = true;
      const updatedStudents = group.students.filter((s) => s !== studentToDelete);
      newGroupData[gid] = { ...group, students: updatedStudents };

      newDeleted.unshift({
        id: `del-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        deletedAt: Date.now(),
        deletedAtStr: new Date().toLocaleString('ar-DZ'),
        groupId: gid,
        groupSubject: group.subject,
        teacherName: group.teacherName,
        student: { ...studentToDelete },
        reason: 'حذف شامل من سجل الطلبة'
      });

      newTransactions = newTransactions.filter((tx) => {
        if (tx.groupId !== gid) return true;
        if (studentToDelete.rowId && tx.studentRowId === studentToDelete.rowId) return false;
        if (studentToDelete.barcode && tx.studentBarcode === studentToDelete.barcode) return false;
        if (normName && tx.studentName && normalizeArabicName(tx.studentName) === normName) return false;
        return true;
      });

      removePaymentTransactionsForStudent(gid, {
        rowId: studentToDelete.rowId,
        name: studentToDelete.name,
        barcode: studentToDelete.barcode
      });
    });

    if (hasChanges) {
      const updatedData: CenterData = {
        ...currentData,
        deletedStudents: newDeleted,
        paymentTransactions: newTransactions,
        groupData: newGroupData
      };
      persistData(updatedData);
    }
  };

  // Restore deleted student from recycle bin
  const restoreStudent = (archiveId: string): boolean => {
    const currentData = dataRef.current;
    const archive = currentData.deletedStudents || [];
    const item = archive.find((a) => a.id === archiveId);
    if (!item) return false;

    const group = currentData.groupData[item.groupId];
    if (!group) return false;

    // Check if student already exists in group by name
    const existing = group.students.find(
      (s) => normalizeArabicName(s.name) === normalizeArabicName(item.student.name)
    );
    if (existing) {
      const updatedDeleted = archive.filter((a) => a.id !== archiveId);
      const updatedData: CenterData = { ...currentData, deletedStudents: updatedDeleted };
      persistData(updatedData);
      return true;
    }

    const maxRowId = group.students.reduce((max, s) => Math.max(max, s.rowId || 0), 0);
    const newRowId = Math.max(maxRowId + 1, item.student.rowId || 1);
    const restoredStudent = calcStudentFinancesPure(
      { ...item.student, rowId: newRowId },
      group.type,
      currentData.pricingTiers,
      group
    );

    const updatedStudents = [...group.students, restoredStudent];
    const updatedDeleted = archive.filter((a) => a.id !== archiveId);

    const updatedData: CenterData = {
      ...currentData,
      deletedStudents: updatedDeleted,
      groupData: {
        ...currentData.groupData,
        [item.groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
    return true;
  };

  // Clear recycle bin
  const clearRecycleBin = () => {
    const currentData = dataRef.current;
    const updatedData: CenterData = { ...currentData, deletedStudents: [] };
    persistData(updatedData);
  };


  // Transfer student from one group to another permanently
  // Golden Rule: Preserves historical group and payment data, marks remaining uncompleted sessions as 'CH',
  // and marks the first applicable session in the new group as 'N', transferring surplus payment.
  const transferStudent = (
    fromGroupId: string,
    toGroupId: string,
    studentRowId: number,
    targetStartSessionIdx?: number,
    studentIdentifier?: { name?: string; barcode?: string }
  ): boolean => {
    const currentData = dataRef.current;
    const fromGroup = currentData.groupData[fromGroupId];
    const toGroup = currentData.groupData[toGroupId];
    if (!fromGroup || !toGroup) return false;

    // Resolve original student strictly:
    // 1. By clean barcode
    // 2. By normalized Arabic name
    // 3. Fallback to rowId (verified against studentIdentifier if name provided)
    const normTargetName = normalizeArabicName(studentIdentifier?.name || '');
    const cleanTargetBarcode = (studentIdentifier?.barcode || '').trim().toUpperCase();

    let originalStudent: StudentRecord | undefined;

    if (cleanTargetBarcode) {
      originalStudent = fromGroup.students.find(
        (s) => !isSummaryRow(s, fromGroupId) && s.barcode && s.barcode.trim().toUpperCase() === cleanTargetBarcode
      );
    }

    if (!originalStudent && normTargetName) {
      originalStudent = fromGroup.students.find(
        (s) => !isSummaryRow(s, fromGroupId) && normalizeArabicName(s.name) === normTargetName
      );
    }

    if (!originalStudent) {
      const candidateByRow = fromGroup.students.find((s) => s.rowId === studentRowId);
      if (candidateByRow && (!normTargetName || normalizeArabicName(candidateByRow.name) === normTargetName)) {
        originalStudent = candidateByRow;
      }
    }

    if (!originalStudent) return false;

    // 1. Process OLD GROUP (fromGroupId)
    const fromSessionCount = fromGroup.sessionDates?.length || fromGroup.sessionCount || 4;
    const fromIsVip = Boolean(fromGroup.isVip) || fromGroupId.toUpperCase().startsWith('BACV');
    const fromEffectiveType = fromGroup.type || (fromIsVip ? '4-10000' : '4-2500');
    const fromTier = currentData.pricingTiers?.find((t) => t.id === fromEffectiveType) || {
      price: fromIsVip ? 10000 : 2500,
      teacherRate: fromIsVip ? 7500 : 1500,
      schoolRate: fromIsVip ? 2500 : 1000,
      sessions: 4
    };
    const fromBasePrice =
      typeof fromGroup.studentFee === 'number' && fromGroup.studentFee > 0
        ? fromGroup.studentFee
        : fromTier.price;
    const fromPerSessionPrice = Math.round(fromBasePrice / fromSessionCount);

    // Identify completed sessions prior to transfer
    const oldAttendance: AttendanceStatus[] = [...(originalStudent.attendance || [])];
    while (oldAttendance.length < fromSessionCount) oldAttendance.push('');

    // Mark remaining uncompleted sessions as 'CH' (Change)
    const newOldAttendance: AttendanceStatus[] = oldAttendance.map((st) => {
      const clean = (st || '').trim().toUpperCase();
      if (['P', 'A', 'M', 'C', 'ح', 'غ', 'م'].includes(clean)) {
        return st;
      }
      return 'CH';
    });

    // Compute fee owed in old group for completed sessions and surplus to transfer
    const preTransferOldCalc = calculateStudentFinances(
      {
        ...originalStudent,
        attendance: newOldAttendance
      },
      fromGroup.type,
      currentData.pricingTiers,
      fromGroup
    );
    const oldTotalReceived = preTransferOldCalc.totalReceived || 0;
    const oldFee = preTransferOldCalc.fee || 0;
    const surplusToTransfer = Math.max(0, oldTotalReceived - oldFee);

    const newOldPayments: (number | string)[] =
      surplusToTransfer > 0
        ? deductSurplusFromPayments(originalStudent.payments, surplusToTransfer, fromSessionCount)
        : [...(originalStudent.payments || [])];
    while (newOldPayments.length < fromSessionCount) newOldPayments.push('');

    const updatedOldStudent = calculateStudentFinances(
      {
        ...originalStudent,
        attendance: newOldAttendance,
        payments: newOldPayments
      },
      fromGroup.type,
      currentData.pricingTiers,
      fromGroup
    );

    const updatedFromGroup: GroupSheet = {
      ...fromGroup,
      students: fromGroup.students.map((s) => (s.rowId === originalStudent!.rowId ? updatedOldStudent : s))
    };

    // 2. Process NEW GROUP (toGroupId)
    const toSessionCount = toGroup.sessionDates?.length || toGroup.sessionCount || 4;
    const startSessionIdx =
      typeof targetStartSessionIdx === 'number' && targetStartSessionIdx >= 0 && targetStartSessionIdx < toSessionCount
        ? targetStartSessionIdx
        : Math.min(toSessionCount - 1, Math.max(0, getDefaultSessionIndex(toGroup, new Date())));

    // Check if student already exists in toGroup
    const studentBarcode = (originalStudent.barcode || '').trim().toUpperCase();
    const studentNormName = normalizeArabicName(originalStudent.name);
    const existingInTo = toGroup.students.find(
      (s) =>
        !isSummaryRow(s, toGroupId) &&
        ((studentBarcode && s.barcode && s.barcode.trim().toUpperCase() === studentBarcode) ||
          normalizeArabicName(s.name) === studentNormName)
    );

    let updatedToGroup: GroupSheet = { ...toGroup };

    if (existingInTo) {
      const newAttendance = [...(existingInTo.attendance || [])];
      while (newAttendance.length < toSessionCount) newAttendance.push('');
      newAttendance[startSessionIdx] = 'P';

      const newPayments = [...(existingInTo.payments || [])];
      while (newPayments.length < toSessionCount) newPayments.push('');
      if (surplusToTransfer > 0) {
        const existingAtStart =
          typeof newPayments[startSessionIdx] === 'number'
            ? (newPayments[startSessionIdx] as number)
            : parseFloat(String(newPayments[startSessionIdx])) || 0;
        newPayments[startSessionIdx] = existingAtStart + surplusToTransfer;
      }

      const updatedStudent = calculateStudentFinances(
        { ...existingInTo, attendance: newAttendance, payments: newPayments },
        toGroup.type,
        currentData.pricingTiers,
        toGroup
      );

      updatedToGroup.students = toGroup.students.map((s) =>
        s.rowId === existingInTo.rowId ? updatedStudent : s
      );
    } else {
      const maxExistingRowId = toGroup.students.reduce((max, s) => Math.max(max, s.rowId || 0), 0);
      const maxDeletedRowId = (currentData.deletedStudents || [])
        .filter((d) => d.groupId === toGroupId)
        .reduce((max, d) => Math.max(max, d.student?.rowId || 0), 0);
      const newRowId = Math.max(maxExistingRowId, maxDeletedRowId) + 1;

      const initialAttendance: AttendanceStatus[] = Array(toSessionCount).fill('');
      initialAttendance[startSessionIdx] = 'P';

      const initialPayments: (number | string)[] = Array(toSessionCount).fill('');
      if (surplusToTransfer > 0) {
        initialPayments[startSessionIdx] = surplusToTransfer;
      }

      const newStudent = calculateStudentFinances(
        {
          rowId: newRowId,
          name: originalStudent.name,
          phone: originalStudent.phone,
          barcode: originalStudent.barcode,
          discount: originalStudent.discount,
          attendance: initialAttendance,
          payments: initialPayments,
          fee: 0,
          totalReceived: 0,
          teacherPay: 0,
          schoolEarn: 0,
          debt: 0,
          totalAttendance: 1
        },
        toGroup.type,
        currentData.pricingTiers,
        toGroup
      );

      updatedToGroup.students = [...toGroup.students, newStudent];
    }

    // Clear any previous tombstone in deletedStudents for this student in toGroupId
    const cleanToBarcode = (originalStudent.barcode || '').trim().toUpperCase();
    const cleanToNormName = normalizeArabicName(originalStudent.name || '');
    const updatedDeleted = (currentData.deletedStudents || []).filter((d) => {
      if (d.groupId !== toGroupId) return true;
      if (cleanToBarcode && d.student?.barcode && d.student.barcode.trim().toUpperCase() === cleanToBarcode) return false;
      if (cleanToNormName && normalizeArabicName(d.student?.name || '') === cleanToNormName) return false;
      return true;
    });

    const updatedData: CenterData = {
      ...currentData,
      deletedStudents: updatedDeleted,
      groupData: {
        ...currentData.groupData,
        [fromGroupId]: updatedFromGroup,
        [toGroupId]: updatedToGroup
      }
    };

    persistData(updatedData);

    return true;
  };

  // Apply available student credit/balance - disabled for strict group payment isolation
  const applyStudentCredit = (
    _studentName: string,
    _barcode: string | undefined,
    _targetGroupId: string,
    _amountToApply: number
  ): boolean => {
    // Financial isolation: Group payments and balances never merge or transfer to other groups
    return false;
  };

  // Update student arbitrary fields
  const updateStudent = (groupId: string, rowId: number, fields: Partial<StudentRecord>) => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return;

    const updatedStudents = group.students.map((student) => {
      if (student.rowId !== rowId) return student;
      return calculateStudentFinances(
        { ...student, ...fields },
        group.type,
        currentData.pricingTiers,
        group
      );
    });

    const updatedData: CenterData = {
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    };
    persistData(updatedData);
  };

  // Explicit admin activation of a dormant (never-attended) student:
  // "this student will begin attending from session N" -> bill only the remaining sessions
  // (pro-rated from startSessionIndex to the end of the cycle) and mark them active.
  const activateDormantStudent = (groupId: string, rowId: number, startSessionIndex: number): StudentRecord | null => {
    const currentData = dataRef.current;
    const group = currentData.groupData[groupId];
    if (!group) return null;
    const target = group.students.find((s) => s.rowId === rowId);
    if (!target) return null;

    const cycleSessions = group.sessionCount || group.sessionDates?.length || 4;
    const safeStart = Math.min(Math.max(0, Math.floor(startSessionIndex)), cycleSessions - 1);

    let activated: StudentRecord | null = null;
    const updatedStudents = group.students.map((s) => {
      if (s.rowId !== rowId) return s;
      activated = calculateStudentFinances(
        { ...s, startSessionIndex: safeStart, activatedAt: new Date().toISOString() },
        group.type,
        currentData.pricingTiers,
        group
      );
      return activated;
    });

    persistData({
      ...currentData,
      groupData: {
        ...currentData.groupData,
        [groupId]: { ...group, students: updatedStudents }
      }
    });
    return activated;
  };

  // On-demand course-end cleanup for one group (removes never-attended students to the recycle bin)
  const removeNeverStartedStudents = (groupId: string): number => {
    const { updated, removed } = purgeNeverStartedStudents(dataRef.current, { onlyGroupId: groupId, force: true });
    if (removed > 0) persistData(updated);
    return removed;
  };


  // Add group
  const addGroup = (groupMeta: GroupMeta) => {
    let cleanId = groupMeta.id.trim().toUpperCase();
    const groupLevel = groupMeta.level || getGroupLevelFromId(cleanId);
    if (
      !cleanId ||
      cleanId.includes('-') ||
      !isValidGroupId(cleanId).isValid ||
      data.groupData[cleanId] ||
      data.groups.some((g) => g.id.toUpperCase() === cleanId)
    ) {
      cleanId = getNextGroupId(groupMeta.isVip, data.groups, groupLevel);
    }
    const sessionCount = groupMeta.sessionCount || 8;
    const effectiveDay1 = groupMeta.day1 || 'السبت';
    const effectiveDay2 = groupMeta.day2;
    const sessionDates =
      groupMeta.sessionDates && groupMeta.sessionDates.length === sessionCount
        ? groupMeta.sessionDates
        : generateSessionDates(effectiveDay1, sessionCount, groupMeta.customStart, effectiveDay2);

    const currentData = dataRef.current || data;
    const assignedSeries = getSeriesPrefix(groupMeta.ggid) || getNextSeriesPrefix(currentData.groups);
    const assignedGgid = groupMeta.ggid || buildGgid(assignedSeries, cleanId);

    const newGroupSheet: GroupSheet = {
      groupId: cleanId,
      ggid: assignedGgid,
      level: groupLevel,
      teacherName: groupMeta.teacherName,
      subject: groupMeta.subject,
      day1: groupMeta.day1,
      time1: groupMeta.time1,
      day2: groupMeta.day2,
      time2: groupMeta.time2,
      sessionDates,
      sessionCount,
      isVip: groupMeta.isVip,
      type: groupMeta.type,
      studentFee: groupMeta.studentFee,
      teacherPayPerStudent: groupMeta.teacherPayPerStudent,
      schoolSharePerStudent: groupMeta.schoolSharePerStudent,
      students: []
    };

    const updatedDeletedGroups = (currentData.deletedGroups || []).filter(
      (g) => g.trim().toUpperCase() !== cleanId
    );

    const finalGroupMeta: GroupMeta = { ...groupMeta, id: cleanId, ggid: assignedGgid, level: groupLevel, sessionCount, sessionDates };
    const updatedData: CenterData = {
      ...currentData,
      deletedGroups: updatedDeletedGroups,
      groups: [...currentData.groups, finalGroupMeta],
      groupData: {
        ...currentData.groupData,
        [cleanId]: newGroupSheet
      }
    };
    persistData(updatedData);

    // Multi-Device Real-Time Sync: Instantly broadcast INSERT event to all connected laptops & write to database
    try {
      fetch('/api/groups/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'INSERT',
          groupId: cleanId,
          group: finalGroupMeta,
          groupSheet: newGroupSheet,
          originClientId: clientIdRef.current
        })
      }).catch((e) => console.warn('Failed to broadcast group INSERT:', e));
    } catch { }
  };

  // Renew / Rollover finished group to a new cycle with new ID and carry over selected students
  const renewGroupWithStudents = (
    sourceGroupId: string,
    newGroupId: string,
    selectedStudentRowIds: number[],
    customGroupFields?: Partial<GroupMeta>
  ) => {
    const sourceGroup = data.groupData[sourceGroupId];
    const sourceMeta = data.groups.find((g) => g.id === sourceGroupId);
    if (!sourceGroup) return;

    const isVipGroup = customGroupFields?.isVip ?? sourceMeta?.isVip ?? sourceGroup?.isVip ?? isVipGroupId(newGroupId || sourceGroupId);
    const groupLevel = customGroupFields?.level ?? sourceMeta?.level ?? sourceGroup?.level ?? getGroupLevelFromId(newGroupId || sourceGroupId);
    let cleanNewId = newGroupId.trim().toUpperCase();
    if (
      !cleanNewId ||
      cleanNewId.includes('-') ||
      !isValidGroupId(cleanNewId).isValid ||
      data.groupData[cleanNewId] ||
      data.groups.some((g) => g.id.toUpperCase() === cleanNewId)
    ) {
      cleanNewId = getNextGroupId(isVipGroup, data.groups, groupLevel);
    }

    const sessionCount = customGroupFields?.sessionCount || sourceGroup.sessionCount || sourceMeta?.sessionCount || 4;
    const effectiveDay1 = customGroupFields?.day1 || sourceGroup.day1 || 'السبت';
    const effectiveDay2 = customGroupFields?.day2 || sourceGroup.day2;

    // Calculate the first session date for the new group:
    // "ex if the last session for inactive group was wednesday 16/09/2026, the new group first session should be next wednesday 23/09/2026"
    let startStr = customGroupFields?.customStart;
    if (!startStr) {
      const sourceDates = (sourceGroup.sessionDates || []).filter((d) => Boolean(d && typeof d === 'string' && d.trim()));
      const lastSessionDateStr = sourceDates.length > 0 ? sourceDates[sourceDates.length - 1] : null;
      const nextDate = getNextSessionDateAfter(lastSessionDateStr, effectiveDay1, effectiveDay2);
      startStr = formatToYYYYMMDD(nextDate);
    }

    const sessionDates =
      customGroupFields?.sessionDates && customGroupFields.sessionDates.length === sessionCount
        ? customGroupFields.sessionDates
        : generateSessionDates(
          effectiveDay1,
          sessionCount,
          startStr,
          effectiveDay2
        );

    // Filter genuine students who were selected
    const selectedStudents = sourceGroup.students.filter(
      (s) => selectedStudentRowIds.includes(s.rowId) && !isSummaryRow(s, sourceGroupId)
    );

    const groupType = customGroupFields?.type || sourceGroup.type || '4-2500';
    const studentFee = customGroupFields?.studentFee ?? sourceGroup.studentFee;
    const teacherPay = customGroupFields?.teacherPayPerStudent ?? sourceGroup.teacherPayPerStudent;
    const schoolShare = customGroupFields?.schoolSharePerStudent ?? sourceGroup.schoolSharePerStudent;

    const newStudents: StudentRecord[] = selectedStudents.map((s, idx) => {
      const nextDisc = getNextRenewalDiscount(s);
      const initialRecord: StudentRecord = {
        rowId: idx + 1,
        name: s.name,
        phone: s.phone || '',
        barcode: s.barcode || '',
        discount: nextDisc.discount,
        customDiscountFee: nextDisc.customDiscountFee,
        discountDuration: nextDisc.discountDuration,
        attendance: Array(sessionCount).fill(''),
        payments: Array(sessionCount).fill(''),
        fee: 0,
        totalReceived: 0,
        teacherPay: 0,
        schoolEarn: 0,
        debt: 0,
        totalAttendance: 0
      };

      return calculateStudentFinances(
        initialRecord,
        groupType,
        data.pricingTiers,
        {
          studentFee,
          teacherPayPerStudent: teacherPay,
          schoolSharePerStudent: schoolShare,
          sessionCount
        }
      );
    });

    const sourceSeries =
      getSeriesPrefix(sourceMeta?.ggid || sourceGroup?.ggid) ||
      getNextSeriesPrefix(data.groups);
    const sourceGgid = sourceMeta?.ggid || sourceGroup?.ggid || buildGgid(sourceSeries, sourceGroupId);
    const newGgid = buildGgid(sourceSeries, cleanNewId);

    const newGroupMeta: GroupMeta = {
      id: cleanNewId,
      ggid: newGgid,
      teacherId: customGroupFields?.teacherId ?? sourceMeta?.teacherId ?? '',
      teacherName: customGroupFields?.teacherName ?? sourceGroup.teacherName,
      subject: customGroupFields?.subject ?? sourceGroup.subject,
      day1: customGroupFields?.day1 ?? sourceGroup.day1,
      time1: customGroupFields?.time1 ?? sourceGroup.time1,
      day2: customGroupFields?.day2 ?? sourceGroup.day2,
      time2: customGroupFields?.time2 ?? sourceGroup.time2,
      type: groupType,
      sessionCount,
      isVip: customGroupFields?.isVip ?? sourceGroup.isVip,
      studentFee,
      teacherPayPerStudent: teacherPay,
      schoolSharePerStudent: schoolShare,
      status: customGroupFields?.status
    };

    const newGroupSheet: GroupSheet = {
      groupId: cleanNewId,
      ggid: newGgid,
      teacherName: newGroupMeta.teacherName,
      subject: newGroupMeta.subject,
      day1: newGroupMeta.day1,
      time1: newGroupMeta.time1,
      day2: newGroupMeta.day2,
      time2: newGroupMeta.time2,
      sessionDates,
      sessionCount,
      isVip: newGroupMeta.isVip,
      type: newGroupMeta.type,
      studentFee: newGroupMeta.studentFee,
      teacherPayPerStudent: newGroupMeta.teacherPayPerStudent,
      schoolSharePerStudent: newGroupMeta.schoolSharePerStudent,
      status: customGroupFields?.status,
      students: newStudents
    };

    const updatedDeletedGroups = (data.deletedGroups || []).filter(
      (g) => g.trim().toUpperCase() !== cleanNewId
    );

    const updatedGroupsList = data.groups.map((g) =>
      g.id === sourceGroupId
        ? { ...g, ggid: g.ggid || sourceGgid, renewedToGroupId: cleanNewId }
        : g
    );

    const updatedData: CenterData = {
      ...data,
      deletedGroups: updatedDeletedGroups,
      groups: [...updatedGroupsList, newGroupMeta],
      groupData: {
        ...data.groupData,
        [sourceGroupId]: { ...sourceGroup, ggid: sourceGroup.ggid || sourceGgid, renewedToGroupId: cleanNewId },
        [cleanNewId]: newGroupSheet
      }
    };

    persistData(updatedData);
    setSelectedGroup(cleanNewId);
  };

  // Update group finances (student fee, teacher payment, school share)
  const updateGroupFinances = (
    groupId: string,
    finances: { studentFee: number; teacherPayPerStudent: number; schoolSharePerStudent: number }
  ) => {
    const group = data.groupData[groupId];
    if (!group) return;

    const updatedGroup: GroupSheet = {
      ...group,
      studentFee: finances.studentFee,
      teacherPayPerStudent: finances.teacherPayPerStudent,
      schoolSharePerStudent: finances.schoolSharePerStudent
    };

    const recalculatedStudents = group.students.map((s) =>
      calculateStudentFinances(s, group.type, data.pricingTiers, updatedGroup)
    );
    updatedGroup.students = recalculatedStudents;

    const updatedGroupsMeta = data.groups.map((g) =>
      g.id === groupId
        ? {
          ...g,
          studentFee: finances.studentFee,
          teacherPayPerStudent: finances.teacherPayPerStudent,
          schoolSharePerStudent: finances.schoolSharePerStudent
        }
        : g
    );

    persistData({
      ...data,
      groups: updatedGroupsMeta,
      groupData: {
        ...data.groupData,
        [groupId]: updatedGroup
      }
    });
  };

  // Update all info for a group (teacher, subject, schedule, tier, VIP, sessions, finances)
  const updateGroup = (groupId: string, fields: Partial<GroupMeta> & { startScheduleFromSession?: number }) => {
    const group = data.groupData[groupId];
    if (!group) return;

    const newSessionCount = fields.sessionCount || group.sessionCount || group.sessionDates.length || 4;
    const dayChanged = Boolean(fields.day1 && fields.day1 !== group.day1);
    const day2Changed = Boolean(fields.day2 !== undefined && fields.day2 !== group.day2);
    const explicitDatesProvided = Array.isArray(fields.sessionDates) && fields.sessionDates.length > 0;
    let newSessionDates = explicitDatesProvided
      ? fields.sessionDates!.map((d) => formatToYYYYMMDD(d) || d)
      : [...group.sessionDates];

    if (!explicitDatesProvided && (dayChanged || day2Changed)) {
      const effectiveDay1 = fields.day1 || group.day1 || 'السبت';
      const effectiveDay2 = fields.day2 !== undefined ? fields.day2 : group.day2;
      // When study days change, preserve completed/past sessions historically and only update upcoming sessions
      newSessionDates = updateGroupScheduleDates({
        currentDates: group.sessionDates,
        totalSessions: newSessionCount,
        newDay1: effectiveDay1,
        newDay2: effectiveDay2,
        students: group.students,
        explicitStartIndex: fields.startScheduleFromSession
      });
    } else if (newSessionCount !== newSessionDates.length) {
      if (newSessionCount > newSessionDates.length) {
        const lastDate = newSessionDates[newSessionDates.length - 1];
        if (lastDate && /^\d{4}\/\d{2}\/\d{2}$/.test(lastDate)) {
          let cur = new Date(lastDate.replace(/\//g, '-'));
          for (let i = newSessionDates.length; i < newSessionCount; i++) {
            cur = new Date(cur);
            cur.setDate(cur.getDate() + 7);
            newSessionDates.push(formatToYYYYMMDD(cur));
          }
        } else {
          for (let i = newSessionDates.length; i < newSessionCount; i++) {
            newSessionDates.push(`حصة ${i + 1}`);
          }
        }
      } else {
        newSessionDates = newSessionDates.slice(0, newSessionCount);
      }
    }

    const updatedGroup: GroupSheet = {
      ...group,
      level: fields.level !== undefined ? fields.level : (group.level || getGroupLevelFromId(groupId)),
      teacherName: fields.teacherName !== undefined ? fields.teacherName : group.teacherName,
      subject: fields.subject !== undefined ? fields.subject : group.subject,
      day1: fields.day1 !== undefined ? fields.day1 : group.day1,
      time1: fields.time1 !== undefined ? fields.time1 : group.time1,
      day2: fields.day2 !== undefined ? fields.day2 : group.day2,
      time2: fields.time2 !== undefined ? fields.time2 : group.time2,
      type: fields.type !== undefined ? fields.type : group.type,
      isVip: fields.isVip !== undefined ? fields.isVip : group.isVip,
      sessionCount: newSessionCount,
      sessionDates: newSessionDates,
      studentFee: fields.studentFee !== undefined ? fields.studentFee : group.studentFee,
      teacherPayPerStudent: fields.teacherPayPerStudent !== undefined ? fields.teacherPayPerStudent : group.teacherPayPerStudent,
      schoolSharePerStudent: fields.schoolSharePerStudent !== undefined ? fields.schoolSharePerStudent : group.schoolSharePerStudent,
      status: 'status' in fields ? fields.status : group.status,
      autoRenew: 'autoRenew' in fields ? fields.autoRenew : group.autoRenew,
      endedAt: 'endedAt' in fields ? fields.endedAt : group.endedAt
    };

    // Recalculate students if financial terms or sessions changed
    const recalculatedStudents = group.students.map((s) => {
      let att = [...s.attendance];
      let pay = [...(s.payments || [])];
      while (att.length < newSessionCount) att.push('');
      if (att.length > newSessionCount) att = att.slice(0, newSessionCount);
      while (pay.length < newSessionCount) pay.push('');
      if (pay.length > newSessionCount) pay = pay.slice(0, newSessionCount);

      return calculateStudentFinances(
        { ...s, attendance: att, payments: pay },
        updatedGroup.type,
        data.pricingTiers,
        updatedGroup
      );
    });
    updatedGroup.students = recalculatedStudents;

    const currentData = dataRef.current || data;
    const { startScheduleFromSession: _, ...groupMetaFields } = fields;
    const updatedGroupsMeta = currentData.groups.map((g) => {
      if (g.id === groupId) {
        const next: GroupMeta = {
          ...g,
          ...groupMetaFields,
          sessionCount: newSessionCount,
          sessionDates: newSessionDates
        };
        if ('status' in fields) {
          next.status = fields.status;
        }
        return next;
      }
      return g;
    });

    const cleanedDeletedForUpdate = (currentData.deletedGroups || []).filter(
      (g) => g.trim().toUpperCase() !== groupId.trim().toUpperCase()
    );

    persistData({
      ...currentData,
      deletedGroups: cleanedDeletedForUpdate,
      groups: updatedGroupsMeta,
      groupData: {
        ...currentData.groupData,
        [groupId]: updatedGroup
      }
    });

    // Multi-Device Real-Time Sync: Instantly broadcast UPDATE event to all connected laptops & write to database
    try {
      fetch('/api/groups/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'UPDATE',
          groupId,
          group: updatedGroupsMeta.find((g) => g.id.trim().toUpperCase() === groupId.trim().toUpperCase()),
          groupSheet: updatedGroup,
          originClientId: clientIdRef.current
        })
      }).catch((e) => console.warn('Failed to broadcast group UPDATE:', e));
    } catch { }
  };

  // Delete group permanently with tombstone tracking so it never returns
  const deleteGroup = (groupId: string) => {
    const cleanId = (groupId || '').trim().toUpperCase();
    if (!cleanId) return;

    const currentData = dataRef.current;
    const updatedDeletedGroups = Array.from(
      new Set([...(currentData.deletedGroups || []), cleanId])
    );
    const updatedGroups = (currentData.groups || []).filter(
      (g) => (g.id || '').trim().toUpperCase() !== cleanId
    );
    const updatedGroupData = { ...currentData.groupData };
    delete updatedGroupData[cleanId];
    delete updatedGroupData[groupId];

    // Purge any orphan records referencing this deleted group
    const updatedDeletedStudents = (currentData.deletedStudents || []).filter(
      (d) => (d.groupId || '').trim().toUpperCase() !== cleanId
    );
    const updatedTransactions = (currentData.paymentTransactions || []).filter(
      (tx) => (tx.groupId || '').trim().toUpperCase() !== cleanId
    );

    const nextSelected =
      selectedGroup.trim().toUpperCase() === cleanId
        ? (updatedGroups[0]?.id || '')
        : selectedGroup;
    setSelectedGroup(nextSelected);

    const updatedData: CenterData = {
      ...currentData,
      deletedGroups: updatedDeletedGroups,
      groups: updatedGroups,
      groupData: updatedGroupData,
      deletedStudents: updatedDeletedStudents,
      paymentTransactions: updatedTransactions
    };

    persistData(updatedData);

    // Multi-Device Real-Time Sync: Instantly broadcast DELETE event to all connected laptops & delete from database
    try {
      fetch('/api/groups/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'DELETE',
          groupId: cleanId,
          originClientId: clientIdRef.current
        })
      }).catch((e) => console.warn('Failed to broadcast group DELETE:', e));
    } catch { }

    // Explicitly delete from Supabase relational tables immediately
    (async () => {
      try {
        await supabase.from('groups').delete().eq('id', cleanId);
        await supabase.from('students').delete().eq('group_id', cleanId);
      } catch (e) {
        console.warn('Supabase group delete error:', e);
      }
    })();
  };

  // Rename an existing group (e.g. rename BACV06 to BACV10)
  const renameGroup = (oldId: string, newId: string): boolean => {
    const cleanOld = oldId.trim().toUpperCase();
    const cleanNew = newId.trim().toUpperCase();
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return false;

    const validation = isValidGroupId(cleanNew);
    if (!validation.isValid) return false;

    if (data.groupData[cleanNew] || data.groups.some((g) => g.id.toUpperCase() === cleanNew)) {
      return false;
    }

    const groupSheet = data.groupData[cleanOld];
    if (!groupSheet) return false;

    const isVip = isVipGroupId(cleanNew) || groupSheet.isVip;

    const newGroupData = { ...data.groupData };
    delete newGroupData[cleanOld];
    newGroupData[cleanNew] = {
      ...groupSheet,
      groupId: cleanNew,
      isVip
    };

    const newGroups = data.groups.map((g) =>
      g.id.toUpperCase() === cleanOld
        ? { ...g, id: cleanNew, isVip }
        : g
    );

    const updatedDeletedGroups = Array.from(
      new Set([
        ...(data.deletedGroups || []).filter((g) => g.trim().toUpperCase() !== cleanNew),
        cleanOld
      ])
    );

    const updatedData: CenterData = {
      ...data,
      deletedGroups: updatedDeletedGroups,
      groups: newGroups,
      groupData: newGroupData
    };

    persistData(updatedData);

    (async () => {
      try {
        await supabase.from('groups').delete().eq('id', cleanOld);
        await supabase.from('students').delete().eq('group_id', cleanOld);
      } catch {
        // ignore
      }
    })();

    if (selectedGroup.toUpperCase() === cleanOld) {
      setSelectedGroup(cleanNew);
    }

    return true;
  };

  // Add teacher
  const addTeacher = (teacher: Teacher) => {
    const currentData = dataRef.current || data;
    const updatedData: CenterData = {
      ...currentData,
      teachers: [...currentData.teachers, teacher]
    };
    persistData(updatedData);
  };


  // Update teacher
  const updateTeacher = (id: string, fields: Partial<Teacher>) => {
    const updatedTeachers = data.teachers.map((t) => (t.id === id ? { ...t, ...fields } : t));
    persistData({ ...data, teachers: updatedTeachers });
  };

  // Pay teacher
  const payTeacher = (
    teacherId: string,
    amount: number,
    paymentMethod: string = 'نقداً',
    notes: string = '',
    groupId?: string
  ): TeacherPaymentRecord | null => {
    let teacher = data.teachers.find((t) => t.id === teacherId);
    if (!teacher && groupId) {
      const g = data.groupData[groupId];
      if (g && g.teacherName) {
        const norm = normalizeArabicName(g.teacherName);
        teacher = data.teachers.find((t) => normalizeArabicName(t.name) === norm);
      }
    }
    if (!teacher && groupId) {
      const g = data.groupData[groupId];
      teacher = {
        id: teacherId,
        name: g?.teacherName || teacherId,
        subject: g?.subject || '',
        paidAmount: 0,
        paymentHistory: []
      };
      data.teachers.push(teacher);
    }
    if (!teacher || Number(amount) <= 0) return null;

    const receiptNo = `TP-${teacher.id}-${Date.now().toString().slice(-4)}`;
    const newPayment: TeacherPaymentRecord = {
      id: `tp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      date: new Date().toLocaleDateString('ar-DZ'),
      time: new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' }),
      amount: Number(amount),
      paymentMethod,
      receiptNo,
      notes: notes.trim(),
      groupId
    };

    const currentHistory = teacher.paymentHistory || [];
    const updatedHistory = [newPayment, ...currentHistory];
    const newPaidAmount = (teacher.paidAmount || 0) + Number(amount);

    const updatedTeachers = data.teachers.some((t) => t.id === teacher!.id)
      ? data.teachers.map((t) =>
        t.id === teacher!.id ? { ...t, paidAmount: newPaidAmount, paymentHistory: updatedHistory } : t
      )
      : [...data.teachers, { ...teacher, paidAmount: newPaidAmount, paymentHistory: updatedHistory }];

    const updatedData = { ...data, teachers: updatedTeachers };
    persistData(updatedData);
    return newPayment;
  };

  // Delete/Cancel teacher payment
  const deleteTeacherPayment = (teacherId: string, paymentId: string) => {
    const teacher = data.teachers.find((t) => t.id === teacherId);
    if (!teacher || !teacher.paymentHistory) return;

    const paymentToDelete = teacher.paymentHistory.find((p) => p.id === paymentId);
    if (!paymentToDelete) return;

    const updatedHistory = teacher.paymentHistory.filter((p) => p.id !== paymentId);
    const newPaidAmount = Math.max(0, (teacher.paidAmount || 0) - paymentToDelete.amount);

    const updatedTeachers = data.teachers.map((t) =>
      t.id === teacherId ? { ...t, paidAmount: newPaidAmount, paymentHistory: updatedHistory } : t
    );

    const updatedData = { ...data, teachers: updatedTeachers };
    persistData(updatedData);
  };


  // Update pricing tier
  const updatePricingTier = (id: string, fields: Partial<PricingTier>) => {
    const updatedTiers = data.pricingTiers.map((t) => (t.id === id ? { ...t, ...fields } : t));

    // Recalculate all students with the new tiers
    const updatedGroupData: Record<string, GroupSheet> = {};
    for (const [gid, gSheet] of Object.entries(data.groupData)) {
      const recalculatedStudents = gSheet.students.map((s) =>
        calculateStudentFinances(s, gSheet.type, updatedTiers)
      );
      updatedGroupData[gid] = { ...gSheet, students: recalculatedStudents };
    }

    persistData({
      ...data,
      pricingTiers: updatedTiers,
      groupData: updatedGroupData
    });
  };

  // Update session dates for a group
  const updateSessionDates = (groupId: string, dates: string[]) => {
    const currentData = dataRef.current || data;
    const group = currentData.groupData[groupId];
    if (!group) return;

    // Ensure students' attendance and payments arrays have at least dates.length elements
    const updatedStudents = group.students.map((s) => {
      let nextAtt = [...s.attendance];
      let nextPay = [...s.payments];

      if (dates.length > nextAtt.length) {
        const diff = dates.length - nextAtt.length;
        nextAtt = [...nextAtt, ...Array(diff).fill('')];
      }
      if (dates.length > nextPay.length) {
        const diff = dates.length - nextPay.length;
        nextPay = [...nextPay, ...Array(diff).fill('')];
      }

      return calculateStudentFinances(
        { ...s, attendance: nextAtt, payments: nextPay },
        group.type,
        currentData.pricingTiers,
        { ...group, sessionDates: dates, sessionCount: dates.length }
      );
    });

    const updatedGroup: GroupSheet = {
      ...group,
      sessionDates: dates,
      sessionCount: dates.length,
      students: updatedStudents
    };

    const updatedGroupsMeta = currentData.groups.map((g) =>
      g.id === groupId ? { ...g, sessionCount: dates.length, sessionDates: dates } : g
    );

    const cleanedDeletedForUpdate = (currentData.deletedGroups || []).filter(
      (g) => g.trim().toUpperCase() !== groupId.trim().toUpperCase()
    );

    persistData({
      ...currentData,
      deletedGroups: cleanedDeletedForUpdate,
      groups: updatedGroupsMeta,
      groupData: {
        ...currentData.groupData,
        [groupId]: updatedGroup
      }
    });

    // Multi-Device Real-Time Sync: keep relational groups table and other connected clients in sync
    try {
      fetch('/api/groups/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'UPDATE',
          groupId,
          group: updatedGroupsMeta.find((g) => g.id.trim().toUpperCase() === groupId.trim().toUpperCase()),
          groupSheet: updatedGroup,
          originClientId: clientIdRef.current
        })
      }).catch((e) => console.warn('Failed to broadcast sessionDates UPDATE:', e));
    } catch { }
  };

  // Dynamically change the number of sessions for a group
  const updateGroupSessionCount = (groupId: string, newCount: number) => {
    if (newCount < 1 || newCount > 30) return;
    const group = data.groupData[groupId];
    if (!group) return;

    let newDates = [...group.sessionDates];
    if (newCount > newDates.length) {
      for (let i = newDates.length; i < newCount; i++) {
        newDates.push(`حصة ${i + 1}`);
      }
    } else if (newCount < newDates.length) {
      newDates = newDates.slice(0, newCount);
    }

    updateSessionDates(groupId, newDates);
  };

  // Reset to default seed data
  const resetToDefault = () => {
    const { cleaned } = sanitizeData(initialSeedData as unknown as CenterData);
    persistData(cleaned);
  };

  // Export data as JSON file
  const exportDataJson = () => {
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `da3m_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Import data from JSON file
  const importDataJson = (jsonString: string): boolean => {
    try {
      const parsed = JSON.parse(jsonString) as CenterData;
      if (parsed && parsed.groupData && parsed.teachers) {
        const { cleaned } = sanitizeData(parsed);
        persistData(cleaned);
        return true;
      }
      return false;
    } catch (e) {
      console.error('Failed to parse imported json', e);
      return false;
    }
  };

  // Group Stats
  const getGroupStats = (groupId: string) => {
    const group = data.groupData[groupId];
    if (!group || !group.students) {
      return {
        studentCount: 0,
        dormantCount: 0,
        totalExpected: 0,
        totalReceived: 0,
        totalTeacherPay: 0,
        totalSchoolEarn: 0,
        totalDebt: 0,
        attendanceRate: 0
      };
    }

    const allRealStudents = group.students.filter((s) => !isSummaryRow(s, groupId));
    // Dormant (never attended / never paid / not activated) students are excluded from
    // headcount and all financial aggregates.
    const realStudents = allRealStudents.filter((s) => !isDormantStudent(s));
    const dormantCount = allRealStudents.length - realStudents.length;
    const studentCount = realStudents.length;
    let totalExpected = 0;
    let totalReceived = 0;
    let totalTeacherPay = 0;
    let totalSchoolEarn = 0;
    let totalDebt = 0;
    let totalPresentSlots = 0;
    const cycleSessions = group.sessionCount || 4;
    let totalPossibleSlots = 0;

    const groupEnded = isGroupEnded(group, undefined, dataRef.current.pricingTiers);

    realStudents.forEach((s) => {
      totalExpected += s.fee || 0;
      totalReceived += s.totalReceived || 0;
      totalTeacherPay += s.teacherPay || 0;
      totalSchoolEarn += s.schoolEarn || 0;
      totalDebt += s.debt && s.debt > 0 ? s.debt : 0;
      totalPresentSlots += (s.attendance || []).filter((a) => a === 'P' || a === 'M').length;

      const info = getStudentSessionInfo(s.attendance, cycleSessions, s.totalReceived, groupEnded, s.startSessionIndex);
      const isOneSessionUnpaid = groupEnded && (s.attendance || []).filter((a) => a === 'P' || a === 'M').length === 1 && (s.totalReceived || 0) === 0 && s.discount !== 'تعويض';
      totalPossibleSlots += info.countedSessions > 0 ? info.countedSessions : (isOneSessionUnpaid ? 0 : cycleSessions);
    });

    const attendanceRate = totalPossibleSlots > 0 ? Math.round((totalPresentSlots / totalPossibleSlots) * 100) : 0;

    return {
      studentCount,
      dormantCount,
      totalExpected,
      totalReceived,
      totalTeacherPay,
      totalSchoolEarn,
      totalDebt,
      attendanceRate
    };
  };

  // Center Stats with dynamic period and group filters
  const getCenterStats = (filter?: CenterStatsFilter): CenterStatsResult => {
    let totalStudentsSet = new Set<string>();
    let totalGroupsCount = 0;
    let totalTeachersSet = new Set<string>();
    let totalExpected = 0;
    let totalReceived = 0;
    let totalTeacherPay = 0;
    let totalSchoolEarn = 0;
    let totalDebt = 0;
    let matchingSessionsCount = 0;

    const pType = filter?.periodType || 'all';
    let minDate: string | null = null;
    let maxDate: string | null = null;
    let periodLabel = 'كامل الموسم';

    if (pType === 'today') {
      const todayStr = formatToYYYYMMDD(new Date());
      minDate = todayStr;
      maxDate = todayStr;
      periodLabel = `اليوم (${todayStr})`;
    } else if (pType === 'this_week') {
      const now = new Date();
      const day = now.getDay();
      const diffToSat = (day + 1) % 7;
      const sat = new Date(now);
      sat.setDate(now.getDate() - diffToSat);
      const fri = new Date(sat);
      fri.setDate(sat.getDate() + 6);
      minDate = formatToYYYYMMDD(sat);
      maxDate = formatToYYYYMMDD(fri);
      periodLabel = `هذا الأسبوع (${minDate} - ${maxDate})`;
    } else if (pType === 'this_month') {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      minDate = `${y}/${m}/01`;
      maxDate = `${y}/${m}/31`;
      periodLabel = `شهر ${m}/${y}`;
    } else if (pType === 'prev_month') {
      const now = new Date();
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const py = prev.getFullYear();
      const pm = String(prev.getMonth() + 1).padStart(2, '0');
      minDate = `${py}/${pm}/01`;
      maxDate = `${py}/${pm}/31`;
      periodLabel = `شهر ${pm}/${py}`;
    } else if (pType === 'custom') {
      minDate = filter?.startDate ? formatToYYYYMMDD(filter.startDate) : null;
      maxDate = filter?.endDate ? formatToYYYYMMDD(filter.endDate) : null;
      periodLabel = `فترة مخصصة (${minDate || 'البداية'} إلى ${maxDate || 'النهاية'})`;
    }

    const isAllPeriod = !minDate && !maxDate;
    const targetGroupId = filter?.groupId && filter.groupId !== 'all' ? filter.groupId : null;
    const targetGroupType = filter?.groupType && filter.groupType !== 'all' ? filter.groupType : null;

    // Calculate overall center totals across all groups
    let totalCenterStudents = 0;
    let totalCenterActiveStudents = 0;
    let totalCenterActiveGroups = 0;
    Object.entries(data.groupData).forEach(([gid, g]) => {
      const groupMeta: GroupMeta = data.groups.find((gm) => gm.id === gid) || {
        id: gid,
        teacherId: '',
        teacherName: g.teacherName || '',
        subject: g.subject || '',
        day1: g.day1 || '',
        time1: g.time1 || '',
        day2: g.day2,
        time2: g.time2,
        type: g.type || 'normal',
        isVip: gid.startsWith('BACV') || Boolean(g.isVip),
        sessionCount: g.sessionCount || 4
      };
      const isAct = isGroupActive(groupMeta, g, data.pricingTiers);
      const real = (g.students || []).filter((s) => !isSummaryRow(s, gid) && !isDormantStudent(s));
      totalCenterStudents += real.length;
      if (isAct) {
        totalCenterActiveStudents += real.length;
        totalCenterActiveGroups++;
      }
    });
    const totalCenterGroups = data.groups.length;

    let activeStudentsCount = 0;
    let activeGroupsCount = 0;

    Object.entries(data.groupData).forEach(([gid, g]) => {
      if (targetGroupId && gid !== targetGroupId) return;

      const isVipGroup = Boolean(gid.startsWith('BACV') || g.isVip || (g.type && g.type.includes('10000')));
      if (targetGroupType === 'regular' && isVipGroup) return;
      if (targetGroupType === 'vip' && !isVipGroup) return;

      const groupMeta: GroupMeta = data.groups.find((gm) => gm.id === gid) || {
        id: gid,
        teacherId: '',
        teacherName: g.teacherName || '',
        subject: g.subject || '',
        day1: g.day1 || '',
        time1: g.time1 || '',
        day2: g.day2,
        time2: g.time2,
        type: g.type || 'normal',
        isVip: isVipGroup,
        sessionCount: g.sessionCount || 4
      };
      const isCurrentGroupActive = isGroupActive(groupMeta, g, data.pricingTiers);

      const sessionDates = g.sessionDates || [];
      const totalSessions = g.sessionCount || sessionDates.length || 4;
      const teacherRatio = isVipGroup ? 0.75 : 0.60;

      let matchedIndices: number[] = [];
      if (isAllPeriod) {
        matchedIndices = sessionDates.map((_, i) => i);
      } else {
        sessionDates.forEach((dStr, idx) => {
          const norm = formatToYYYYMMDD(dStr);
          if ((!minDate || norm >= minDate) && (!maxDate || norm <= maxDate)) {
            matchedIndices.push(idx);
          }
        });
      }

      // If group has no sessions in selected period and we are filtering by dates, skip
      if (!isAllPeriod && matchedIndices.length === 0) return;

      totalGroupsCount++;
      if (isCurrentGroupActive) {
        activeGroupsCount++;
      }
      if (g.teacherName) totalTeachersSet.add(g.teacherName);
      matchingSessionsCount += matchedIndices.length;

      const realStudents = (g.students || []).filter((s) => !isSummaryRow(s, gid) && !isDormantStudent(s));

      if (isCurrentGroupActive) {
        activeStudentsCount += realStudents.length;
      }

      realStudents.forEach((s) => {
        let fee = 0;
        let rec = 0;
        let tea = 0;
        let sch = 0;
        let debt = 0;

        if (isAllPeriod) {
          fee = s.fee || 0;
          rec = s.totalReceived || 0;
          tea = s.teacherPay || (s.discount === '0' ? 0 : Math.round(fee * teacherRatio));
          sch = s.schoolEarn || (fee - tea);
          debt = s.debt || Math.max(0, fee - rec);
        } else {
          const fraction = totalSessions > 0 ? matchedIndices.length / totalSessions : 1;
          fee = Math.round((s.fee || 0) * fraction);
          rec = matchedIndices.reduce((sum, idx) => sum + (Number(s.payments?.[idx]) || 0), 0);
          tea = s.discount === '0' ? 0 : Math.round(fee * teacherRatio);
          sch = fee - tea;
          debt = Math.max(0, fee - rec);
        }

        totalStudentsSet.add(`${s.name}_${gid}`);
        totalExpected += fee;
        totalReceived += rec;
        totalTeacherPay += tea;
        totalSchoolEarn += sch;
        totalDebt += debt;
      });
    });

    const totalStudents = isAllPeriod && !targetGroupId && !targetGroupType
      ? Object.values(data.groupData).reduce((sum, g) => sum + (g.students || []).filter((s) => !isSummaryRow(s, g.groupId) && !isDormantStudent(s)).length, 0)
      : totalStudentsSet.size;

    const totalTeachers = isAllPeriod && !targetGroupId && !targetGroupType
      ? data.teachers.length
      : totalTeachersSet.size;

    return {
      totalStudents,
      activeStudents: isAllPeriod && !targetGroupId && !targetGroupType ? totalCenterActiveStudents : activeStudentsCount,
      activeGroups: isAllPeriod && !targetGroupId && !targetGroupType ? totalCenterActiveGroups : activeGroupsCount,
      totalCenterStudents,
      totalCenterGroups,
      totalCenterActiveStudents,
      totalCenterActiveGroups,
      totalGroups: isAllPeriod && !targetGroupId && !targetGroupType ? data.groups.length : totalGroupsCount,
      totalTeachers,
      totalExpected,
      totalReceived,
      totalTeacherPay,
      totalSchoolEarn,
      totalDebt,
      matchingSessionsCount,
      periodLabel
    };
  };

  // Update center settings (center name, cycle, academic year)
  const updateCenterSettings = (settings: Partial<{ centerName: string; cycle: string; academicYear: string }>) => {
    const currentData = dataRef.current;
    const updatedData: CenterData = {
      ...currentData,
      ...(settings.centerName ? { centerName: settings.centerName } : {}),
      ...(settings.cycle ? { cycle: settings.cycle } : {}),
      ...(settings.academicYear ? { academicYear: settings.academicYear } : {})
    };
    persistData(updatedData);
  };


  return (
    <AppContext.Provider
      value={{
        data,
        isLoading,
        selectedGroup,
        setSelectedGroup,
        theme,
        toggleTheme,
        lang,
        toggleLang,
        cloudSyncStatus,
        lastSyncedAt,
        syncNow,
        printQueue,
        addToPrintQueue,
        removeFromPrintQueue,
        clearPrintQueue,
        markReceiptsPrinted,
        endSessionAndMarkAbsent,
        recordCoverAttendance,
        recordAttendanceAndPayment,
        cycleAttendance,
        updateAttendance,
        markAllPresent,
        updatePayment,
        updateStudentFullFinances,
        resetStudentPayment,
        batchUpdateSessionPayments,
        batchUpdateAllSessionsPayments,
        updateDiscount,
        applyStudentDiscount,
        addStudent,
        enrollStudentMultiGroups,
        recordMultiGroupPayment,
        deleteStudent,
        activateDormantStudent,
        removeNeverStartedStudents,
        deleteStudentGlobally,
        restoreStudent,
        clearRecycleBin,
        transferStudent,
        applyStudentCredit,
        updateStudent,
        addGroup,
        renewGroupWithStudents,
        updateGroup,
        renameGroup,
        deleteGroup,
        updateGroupFinances,
        addTeacher,
        updateTeacher,
        payTeacher,
        deleteTeacherPayment,
        updatePricingTier,
        updateSessionDates,
        updateGroupSessionCount,
        resetToDefault,
        exportDataJson,
        importDataJson,
        getGroupStats,
        getCenterStats,
        updateCenterSettings
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
}

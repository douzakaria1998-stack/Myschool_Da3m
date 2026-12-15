// Absence notes for payment receipts (الوصل).
// Sessions the student did not attend are NOT charged; the receipt must say so explicitly,
// e.g. "BACV58 — الطالب لم يحضر، لم يتم احتساب 10,000 دج".
import type { GroupSheet, PricingTier, StudentRecord } from '../types';
import { getGroupCurrentSession, getStudentSessionInfo, isGroupEnded, isSummaryRow } from './sessionUtils';

type FinanceCalc = (
  student: StudentRecord,
  groupType: string,
  pricingTiers: PricingTier[],
  groupFinances?: any
) => StudentRecord;

export interface ReceiptAbsenceInfo {
  groupId: string;
  /** Session numbers (1-based) the student missed that were not charged */
  absentSessionNumbers: number[];
  /** True when the student has not attended a single session in this group */
  neverAttended: boolean;
  /** Amount that was NOT charged because of the absences */
  unchargedAmount: number;
  /** Ready-to-print Arabic note */
  note: string;
}

const ATTENDED = ['P', 'ح', 'C', 'M', 'م'];
const NEUTRAL = ['CH', 'S']; // transfer / suspended: not absences

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export function getReceiptAbsenceInfo(
  student: StudentRecord | undefined | null,
  groupId: string,
  groupSheet: GroupSheet | undefined | null,
  pricingTiers: PricingTier[],
  calc: FinanceCalc
): ReceiptAbsenceInfo | null {
  if (!student || !groupSheet) return null;
  if (student.discount === 'تعويض') return null;

  const groupType = groupSheet.type || (groupSheet.isVip ? '4-10000' : '4-2500');
  const groupFinances = { ...groupSheet, groupId };
  const cycleSessions = groupSheet.sessionCount || groupSheet.sessionDates?.length || 4;

  const charged = calc(student, groupType, pricingTiers, groupFinances);
  // Full-cycle price for this student (discounts applied) = what it would cost attending every session
  const full = calc(
    { ...student, attendance: Array(cycleSessions).fill('P'), startSessionIndex: undefined },
    groupType,
    pricingTiers,
    groupFinances
  );
  const fullFee = full.fee || 0;
  const chargedFee = charged.fee || 0;
  const totalUncharged = Math.max(0, fullFee - chargedFee);
  if (totalUncharged <= 0 || fullFee <= 0) return null;

  const att = (student.attendance || []).slice(0, cycleSessions).map((a) => String(a || '').trim().toUpperCase());
  const neverAttended = !att.some((a) => ATTENDED.includes(a));

  // Sessions the group has actually held so far
  const realStudents = (groupSheet.students || []).filter((s) => !isSummaryRow(s, groupId));
  const heldCount = getGroupCurrentSession(realStudents, cycleSessions);
  const ended = isGroupEnded(groupSheet, undefined, pricingTiers);
  const info = getStudentSessionInfo(student.attendance, cycleSessions, charged.totalReceived, ended, student.startSessionIndex);

  const absentSessionNumbers: number[] = [];
  for (let i = 0; i < cycleSessions; i++) {
    const mark = att[i] || '';
    if (ATTENDED.includes(mark) || NEUTRAL.includes(mark)) continue;
    const isAbsentMark = mark === 'A' || mark === 'غ';
    const isHeldAndMissed = mark === '' && i < heldCount;
    if (!isAbsentMark && !isHeldAndMissed) continue;
    if (info.isSessionCounted(i) && !neverAttended) continue; // was charged anyway
    absentSessionNumbers.push(i + 1);
  }

  if (!neverAttended && absentSessionNumbers.length === 0) return null;

  // Never attended -> whole cycle not charged. Partial -> only the missed sessions' share.
  const perSession = fullFee / cycleSessions;
  const unchargedAmount = neverAttended
    ? totalUncharged
    : Math.min(totalUncharged, Math.round(perSession * absentSessionNumbers.length));
  if (unchargedAmount <= 0) return null;

  let note: string;
  if (neverAttended) {
    note =
      heldCount > 0 || absentSessionNumbers.length > 0
        ? `${groupId} — الطالب لم يحضر، لم يتم احتساب ${fmt(unchargedAmount)} دج`
        : `${groupId} — الطالب لم يبدأ الحضور بعد، لم يتم احتساب ${fmt(unchargedAmount)} دج`;
  } else {
    const label = absentSessionNumbers.length === 1 ? 'الحصة' : 'الحصص';
    note = `${groupId} — الطالب لم يحضر ${label} ${absentSessionNumbers.join('، ')}، لم يتم احتساب ${fmt(unchargedAmount)} دج`;
  }

  return { groupId, absentSessionNumbers, neverAttended, unchargedAmount, note };
}

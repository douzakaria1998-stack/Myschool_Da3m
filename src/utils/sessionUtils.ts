import { GroupSheet, StudentRecord, GroupMeta, PricingTier, CoveringMatchResult, EducationalLevel } from '../types/index';
import { normalizeArabicName } from './barcodeUtils';

/**
 * Formats any Date or date string to strict "YYYY/MM/DD" order
 */
export function formatToYYYYMMDD(dateVal: Date | string | null | undefined): string {
  if (!dateVal) return '';
  if (typeof dateVal === 'string') {
    const clean = dateVal.trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());
    if (!clean) return '';
    // If it's already YYYY/MM/DD
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(clean)) return clean;
    // YYYY-MM-DD or YYYY.MM.DD
    const ymd = clean.match(/^(\d{4})[./\-](\d{1,2})[./\-](\d{1,2})/);
    if (ymd) {
      return `${ymd[1]}/${ymd[2].padStart(2, '0')}/${ymd[3].padStart(2, '0')}`;
    }
    // DD/MM/YYYY or DD-MM-YYYY (or typo with extra digit like 29/08/20262)
    const dmy = clean.match(/^(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})\d?/);
    if (dmy) {
      return `${dmy[3]}/${dmy[2].padStart(2, '0')}/${dmy[1].padStart(2, '0')}`;
    }
    // If it's just a number like "1", "2", "3"
    if (/^\d+$/.test(clean)) {
      return clean;
    }
    const parsed = new Date(clean);
    if (!isNaN(parsed.getTime())) {
      dateVal = parsed;
    } else {
      return clean;
    }
  }

  if (dateVal instanceof Date && !isNaN(dateVal.getTime())) {
    const y = dateVal.getFullYear();
    const m = (dateVal.getMonth() + 1).toString().padStart(2, '0');
    const d = dateVal.getDate().toString().padStart(2, '0');
    return `${y}/${m}/${d}`;
  }

  return String(dateVal);
}

/**
 * Arabic day names mapped by JavaScript getDay() index (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
 */
export const ARABIC_DAYS = [
  'الأحد',    // 0
  'الإثنين',  // 1
  'الثلاثاء', // 2
  'الأربعاء', // 3
  'الخميس',   // 4
  'الجمعة',   // 5
  'السبت'     // 6
];

/**
 * Returns today's Arabic weekday name
 */
export function getTodayArabicDayName(today: Date = new Date()): string {
  return ARABIC_DAYS[today.getDay()];
}

/**
 * Normalizes Arabic text (removes alef hamzas, taa marbuta variations, etc.) for reliable matching
 */
export function normalizeArabicText(text: string): string {
  if (!text) return '';
  return text
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u065F]/g, ''); // strip tashkeel
}

/**
 * Resolves day of week index (0 = Sunday .. 6 = Saturday) from an Arabic day name string
 */
export function getDayOfWeekFromArabic(dayName: string): number {
  if (!dayName) return -1;
  const norm = normalizeArabicText(dayName);
  if (!norm) return -1;
  // 0: Sunday, 1: Monday, 2: Tuesday, 3: Wednesday, 4: Thursday, 5: Friday, 6: Saturday
  // Note: normalizeArabicText converts 'ة' -> 'ه', so 'الجمعة' becomes 'الجمعه'
  const days = ['الاحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس', 'الجمعه', 'السبت'];
  for (let i = 0; i < days.length; i++) {
    if (norm.includes(days[i]) || days[i].includes(norm)) {
      return i;
    }
  }
  return -1;
}

/**
 * Standard anchor starts for weekdays in the semester calendar (legacy fallback)
 */
export const WEEKDAY_ANCHORS: Record<string, string> = {
  'السبت': '2026-08-22',
  'الأحد': '2026-08-23',
  'الاحد': '2026-08-23',
  'الإثنين': '2026-08-24',
  'الاثنين': '2026-08-24',
  'الثلاثاء': '2026-08-25',
  'الأربعاء': '2026-08-26',
  'الاربعاء': '2026-08-26',
  'الخميس': '2026-08-27',
  'الجمعة': '2026-08-28'
};

/**
 * Calculates the next upcoming calendar date for a given weekday name.
 * If allowToday is false, even if baseDate falls on that weekday, returns the next occurrence (+7 days).
 */
export function getUpcomingSessionDate(
  dayName: string = 'السبت',
  baseDate: Date = new Date(),
  allowToday: boolean = false
): Date {
  const targetWeekday = getDayOfWeekFromArabic(dayName);
  const curWeekday = baseDate.getDay();
  const validTarget = targetWeekday !== -1 ? targetWeekday : 6; // default Saturday

  let diffDays = (validTarget - curWeekday + 7) % 7;
  if (diffDays === 0 && !allowToday) {
    diffDays = 7;
  }

  const result = new Date(baseDate);
  result.setDate(result.getDate() + diffDays);
  return result;
}

/**
 * Calculates the first session date for a renewed / new cycle group:
 * If the source group has session dates, finds the last session date (e.g. Wednesday 16/09/2026)
 * and returns the next scheduled session date (e.g. next Wednesday 23/09/2026).
 */
export function getNextSessionDateAfter(
  lastDateInput: string | Date | null | undefined,
  day1Name: string = 'السبت',
  day2Name?: string
): Date {
  let lastDate: Date | null = null;
  if (lastDateInput) {
    if (lastDateInput instanceof Date && !isNaN(lastDateInput.getTime())) {
      lastDate = new Date(lastDateInput);
    } else if (typeof lastDateInput === 'string') {
      const formatted = formatToYYYYMMDD(lastDateInput);
      if (formatted) {
        const parsed = new Date(formatted.replace(/\//g, '-'));
        if (!isNaN(parsed.getTime())) {
          lastDate = parsed;
        }
      }
    }
  }

  // Resolve study weekdays
  const weekdays: number[] = [];
  const w1 = getDayOfWeekFromArabic(day1Name);
  if (w1 !== -1) weekdays.push(w1);
  const w2 = getDayOfWeekFromArabic(day2Name || '');
  if (w2 !== -1 && w2 !== w1) weekdays.push(w2);
  if (weekdays.length === 0) weekdays.push(6); // Default Saturday

  // If we have a valid last date:
  if (lastDate) {
    const nextDate = new Date(lastDate);
    // Step forward at least 1 day to find the next matching study day
    let found = false;
    for (let step = 1; step <= 7; step++) {
      nextDate.setDate(nextDate.getDate() + 1);
      if (weekdays.includes(nextDate.getDay())) {
        found = true;
        break;
      }
    }
    if (!found) {
      nextDate.setDate(lastDate.getDate() + 7);
    }

    // Only jump to upcoming today if nextDate is more than 45 days in the past (ancient archived group);
    // for recently ended cycles (e.g. ended Nov 20 -> next Friday Nov 27), preserve continuous weekly progression!
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const FORTY_FIVE_DAYS_MS = 45 * 24 * 60 * 60 * 1000;
    if (todayMidnight.getTime() - nextDate.getTime() > FORTY_FIVE_DAYS_MS) {
      return getUpcomingSessionDate(day1Name, new Date(), false);
    }

    return nextDate;
  }

  // If no lastDate available, calculate upcoming session date from today
  return getUpcomingSessionDate(day1Name, new Date(), false);
}

/**
 * Generates consecutive session dates formatted as YYYY/MM/DD based on weekday(s).
 * By default, newly created groups start on their upcoming schedule date (NEW).
 */
export function generateSessionDates(
  dayName: string = 'السبت',
  count: number = 4,
  customStart?: string,
  day2Name?: string
): string[] {
  let startDate: Date;
  if (customStart) {
    const cleanStart = customStart.replace(/\//g, '-');
    startDate = new Date(cleanStart);
    if (isNaN(startDate.getTime())) {
      startDate = getUpcomingSessionDate(dayName, new Date(), false);
    } else {
      // Ensure startDate aligns with the specified dayName's weekday
      const targetWeekday = getDayOfWeekFromArabic(dayName);
      if (targetWeekday !== -1 && startDate.getDay() !== targetWeekday) {
        let dayOffset = targetWeekday - startDate.getDay();
        if (dayOffset > 3) dayOffset -= 7;
        if (dayOffset < -3) dayOffset += 7;
        startDate.setDate(startDate.getDate() + dayOffset);
      }
    }
  } else {
    // When no custom start is provided, default to the upcoming session date (NEW)
    startDate = getUpcomingSessionDate(dayName, new Date(), false);
  }

  // Resolve study weekdays
  const weekdays: number[] = [];
  const w1 = getDayOfWeekFromArabic(dayName);
  if (w1 !== -1) weekdays.push(w1);
  const w2 = getDayOfWeekFromArabic(day2Name || '');
  if (w2 !== -1 && w2 !== w1) weekdays.push(w2);

  const result: string[] = [];
  let cur = new Date(startDate);
  for (let i = 0; i < count; i++) {
    if (i === 0) {
      result.push(formatToYYYYMMDD(cur));
    } else {
      if (weekdays.length <= 1) {
        cur = new Date(cur);
        cur.setDate(cur.getDate() + 7);
      } else {
        let nextDate = new Date(cur);
        let found = false;
        for (let step = 1; step <= 7; step++) {
          nextDate.setDate(nextDate.getDate() + 1);
          if (weekdays.includes(nextDate.getDay())) {
            cur = nextDate;
            found = true;
            break;
          }
        }
        if (!found) {
          cur.setDate(cur.getDate() + 7);
        }
      }
      result.push(formatToYYYYMMDD(cur));
    }
  }
  return result;
}

/**
 * Propagates subsequent session dates when any session date is edited.
 * Starting from changedIndex, all subsequent sessions (changedIndex + 1 .. dates.length - 1)
 * are automatically calculated based on the study day(s) of the group.
 */
export function recalculateSubsequentDates(
  currentDates: string[],
  changedIndex: number,
  newDateStr: string,
  day1?: string,
  day2?: string
): string[] {
  const result = [...currentDates];
  const cleanFormatted = formatToYYYYMMDD(newDateStr);
  result[changedIndex] = cleanFormatted || newDateStr;

  const parsedStart = new Date(cleanFormatted ? cleanFormatted.replace(/\//g, '-') : newDateStr.replace(/\//g, '-'));
  if (isNaN(parsedStart.getTime())) {
    return result;
  }

  // Resolve study weekday numbers (0 = Sunday .. 6 = Saturday)
  const weekdays: number[] = [];
  const w1 = getDayOfWeekFromArabic(day1 || '');
  if (w1 !== -1) weekdays.push(w1);

  const w2 = getDayOfWeekFromArabic(day2 || '');
  if (w2 !== -1 && w2 !== w1) weekdays.push(w2);

  // If no valid weekday resolved from day1/day2, default to the weekday of the edited date
  if (weekdays.length === 0) {
    weekdays.push(parsedStart.getDay());
  }

  let curDate = new Date(parsedStart);

  for (let i = changedIndex + 1; i < result.length; i++) {
    let nextDate = new Date(curDate);
    let found = false;
    for (let step = 1; step <= 7; step++) {
      nextDate.setDate(nextDate.getDate() + 1);
      if (weekdays.includes(nextDate.getDay())) {
        curDate = nextDate;
        found = true;
        break;
      }
    }
    if (!found) {
      curDate = new Date(curDate);
      curDate.setDate(curDate.getDate() + 7);
    }
    result[i] = formatToYYYYMMDD(curDate);
  }

  return result;
}

/**
 * Calculates updated session dates when a group's schedule (day1 / day2) or session count is modified,
 * preserving all completed/past session dates historically, and only recalculating upcoming uncompleted sessions.
 */
export function updateGroupScheduleDates(params: {
  currentDates: string[];
  totalSessions: number;
  newDay1: string;
  newDay2?: string;
  students?: StudentRecord[];
  explicitStartIndex?: number;
}): string[] {
  const { currentDates, totalSessions, newDay1, newDay2, students, explicitStartIndex } = params;

  let startIndex: number;

  if (typeof explicitStartIndex === 'number' && explicitStartIndex >= 0 && explicitStartIndex <= totalSessions) {
    startIndex = explicitStartIndex;
  } else {
    // Check attendance records to see how many sessions have been studied
    const realStudents = (students || []).filter((s) => !isSummaryRow(s));
    const attendedSessions = getGroupCurrentSession(realStudents, currentDates.length);

    // Check past dates
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);

    let pastDatesCount = 0;
    for (let i = 0; i < currentDates.length; i++) {
      const dStr = currentDates[i];
      if (dStr && /^\d{4}\/\d{2}\/\d{2}$/.test(formatToYYYYMMDD(dStr))) {
        const d = new Date(formatToYYYYMMDD(dStr).replace(/\//g, '-'));
        if (!isNaN(d.getTime()) && d.getTime() < todayMidnight.getTime()) {
          pastDatesCount = i + 1;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    startIndex = Math.max(attendedSessions, pastDatesCount);
  }

  startIndex = Math.max(0, Math.min(startIndex, totalSessions));

  // If all sessions are already completed, keep existing dates (or expand if totalSessions increased)
  if (startIndex >= totalSessions) {
    const result = currentDates.slice(0, totalSessions);
    while (result.length < totalSessions) {
      result.push(`حصة ${result.length + 1}`);
    }
    return result;
  }

  // If no sessions have been completed yet (brand new group), generate from upcoming date (allowing today if today is study day)
  if (startIndex === 0) {
    const startToday = formatToYYYYMMDD(getUpcomingSessionDate(newDay1, new Date(), true));
    return generateSessionDates(newDay1, totalSessions, startToday, newDay2);
  }

  // Preserved sessions (0 .. startIndex - 1)
  const result: string[] = [];
  for (let i = 0; i < startIndex; i++) {
    result.push(currentDates[i] || `حصة ${i + 1}`);
  }

  // Resolve study weekdays (0 = Sunday .. 6 = Saturday)
  const weekdays: number[] = [];
  const w1 = getDayOfWeekFromArabic(newDay1);
  if (w1 !== -1) weekdays.push(w1);
  const w2 = getDayOfWeekFromArabic(newDay2 || '');
  if (w2 !== -1 && w2 !== w1) weekdays.push(w2);
  if (weekdays.length === 0) weekdays.push(6); // default Saturday

  // Determine starting anchor for session `startIndex`
  const lastCompletedDateStr = currentDates[startIndex - 1];
  let minAllowedDate = new Date();
  minAllowedDate.setHours(0, 0, 0, 0);

  let lastCompletedDate: Date | null = null;
  if (lastCompletedDateStr) {
    const lastFormatted = formatToYYYYMMDD(lastCompletedDateStr);
    if (lastFormatted) {
      const parsed = new Date(lastFormatted.replace(/\//g, '-'));
      if (!isNaN(parsed.getTime())) {
        parsed.setHours(0, 0, 0, 0);
        lastCompletedDate = parsed;
      }
    }
  }

  let candidate = new Date(minAllowedDate);
  if (lastCompletedDate && lastCompletedDate.getTime() >= candidate.getTime()) {
    candidate = new Date(lastCompletedDate);
    candidate.setDate(candidate.getDate() + 1);
  }

  // Find the first date on or after candidate that falls on one of the study weekdays
  let firstUpcomingDate: Date | null = null;
  for (let step = 0; step < 7; step++) {
    const testDate = new Date(candidate);
    testDate.setDate(testDate.getDate() + step);
    if (weekdays.includes(testDate.getDay())) {
      if (!lastCompletedDate || testDate.getTime() > lastCompletedDate.getTime()) {
        firstUpcomingDate = testDate;
        break;
      }
    }
  }

  if (!firstUpcomingDate) {
    firstUpcomingDate = new Date(candidate);
  }

  result.push(formatToYYYYMMDD(firstUpcomingDate));

  // Generate remaining sessions (startIndex + 1 .. totalSessions - 1)
  let curDate = new Date(firstUpcomingDate);
  for (let i = startIndex + 1; i < totalSessions; i++) {
    if (weekdays.length === 1) {
      curDate = new Date(curDate);
      curDate.setDate(curDate.getDate() + 7);
    } else {
      let nextDate = new Date(curDate);
      let found = false;
      for (let step = 1; step <= 7; step++) {
        nextDate.setDate(nextDate.getDate() + 1);
        if (weekdays.includes(nextDate.getDay())) {
          curDate = nextDate;
          found = true;
          break;
        }
      }
      if (!found) {
        curDate.setDate(curDate.getDate() + 7);
      }
    }
    result.push(formatToYYYYMMDD(curDate));
  }

  return result;
}

/**
 * Helper to check if a session date string corresponds to today's date
 */
export function isSessionDateToday(dateStr: string, today: Date = new Date()): boolean {
  if (!dateStr || typeof dateStr !== 'string') return false;
  // Normalize Arabic-Indic digits (٠-٩) to standard digits (0-9)
  const clean = dateStr.trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());
  if (!clean) return false;

  const todayDay = today.getDate();
  const todayMonth = today.getMonth() + 1;
  const todayYear = today.getFullYear();

  // Strict anchored check for YYYY/MM/DD or YYYY-MM-DD (prevents substring false positives like "2026/12/26" matching "6/12/26")
  const ymdMatch = clean.match(/^(\d{4})[./\-](\d{1,2})[./\-](\d{1,2})(?:\s|$)/);
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10);
    const d = parseInt(ymdMatch[3], 10);
    return d === todayDay && m === todayMonth && y === todayYear;
  }

  // Strict anchored check for DD/MM/YYYY, D/M/YYYY, or DD/MM/YY
  const dmyMatch = clean.match(/^(\d{1,2})[./\-](\d{1,2})[./\-](\d{2,4})(?:\s|$)/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    const yFull = y < 100 ? (y > 50 ? 1900 + y : 2000 + y) : y;
    return d === todayDay && m === todayMonth && yFull === todayYear;
  }

  // Exact normalized standard YYYY/MM/DD fallback
  const targetFormatted = formatToYYYYMMDD(clean);
  const todayFormatted = formatToYYYYMMDD(today);
  return Boolean(targetFormatted && todayFormatted && targetFormatted === todayFormatted);
}

/**
 * Returns the highest session index that has recorded attendance for this group
 */
export function getLastSessionWithAttendance(students: StudentRecord[], sessionCount: number = 8): number {
  if (!Array.isArray(students) || students.length === 0) return -1;

  for (let idx = sessionCount - 1; idx >= 0; idx--) {
    const hasAttendance = students.some((s) => {
      if (!s.attendance) return false;
      const val = s.attendance[idx];
      if (typeof val !== 'string') return false;
      const clean = val.trim().toUpperCase();
      if (!clean) return false;
      // Skip Excel header artifacts such as "مجموع الحضور اليومي"
      if (clean.includes('مجموع')) return false;
      // Recognized attendance marks: P, A, M, S, C, CH, N or Arabic equivalents
      return ['P', 'A', 'M', 'S', 'C', 'CH', 'N', 'ح', 'غ', 'م'].includes(clean) || clean.length > 0;
    });

    if (hasAttendance) {
      return idx;
    }
  }

  return -1;
}

/**
 * Calculates the default session index:
 * 1. If today's date matches any session date in group.sessionDates, return that session index.
 * 2. Otherwise, return the last session that contains attendance.
 * 3. Fall back to 0 (Session 1).
 */
export function getDefaultSessionIndex(group: GroupSheet, today: Date = new Date()): number {
  if (!group) return 0;

  // 1. Priority 1: Check if today's date matches any session date
  if (Array.isArray(group.sessionDates)) {
    const todayIndex = group.sessionDates.findIndex((d) => isSessionDateToday(d, today));
    if (todayIndex !== -1) {
      return todayIndex;
    }
  }

  // 2. Priority 2: Fall back to the last session that contains attendance
  const sessionCount = group.sessionDates?.length || group.sessionCount || 8;
  const lastAttIndex = getLastSessionWithAttendance(group.students, sessionCount);
  if (lastAttIndex !== -1) {
    return lastAttIndex;
  }

  // 3. Fallback to 0 (Session 1)
  return 0;
}

/**
 * Resolves the exact session index (0-based) where a student's payment should be recorded:
 * 1. If today's date matches one of group.sessionDates, use that session index.
 * 2. Otherwise, if the student has attended any session ('P' / 'ح'), use the latest session index they studied.
 * 3. Otherwise, if the group has attendance recorded in any session, use the group's latest active session index.
 * 4. Fall back to 0 (Session 1).
 */
export function resolvePaymentSessionIndex(
  group?: GroupSheet,
  student?: StudentRecord,
  today: Date = new Date()
): number {
  const sessionCount =
    group?.sessionDates?.length ||
    group?.sessionCount ||
    student?.payments?.length ||
    student?.attendance?.length ||
    4;
  const maxIdx = Math.max(0, sessionCount - 1);

  // 1. Today matches a scheduled session date of the group
  if (group && Array.isArray(group.sessionDates)) {
    const todayIndex = group.sessionDates.findIndex((d) => isSessionDateToday(d, today));
    if (todayIndex !== -1) {
      return Math.min(maxIdx, Math.max(0, todayIndex));
    }
  }

  // 2. Latest session that this specific student actually studied ('P' / 'ح')
  if (student && Array.isArray(student.attendance)) {
    for (let i = Math.min(maxIdx, student.attendance.length - 1); i >= 0; i--) {
      const val = String(student.attendance[i] || '').trim().toUpperCase();
      if (val === 'P' || val === 'ح' || val === 'N') {
        return i;
      }
    }
  }

  // 3. Latest session that the group has reached (any student attendance)
  if (group) {
    const lastAttIndex = getLastSessionWithAttendance(group.students, sessionCount);
    if (lastAttIndex !== -1) {
      return Math.min(maxIdx, Math.max(0, lastAttIndex));
    }
  }

  // 4. Default to Session 1 (index 0)
  return 0;
}

/**
 * Checks whether a group is active today:
 * 1. Strict Priority: If the group has configured sessionDates,
 *    it is active today IF AND ONLY IF today's calendar date matches one of its session dates!
 *    (e.g., if BAC01's sessions ended in September, it will NOT appear on Saturdays in October).
 * 2. Fallback: Only if no sessionDates are configured at all,
 *    falls back to checking if today's weekday name matches day1 or day2.
 */
export function isGroupToday(
  group: { day1?: string; day2?: string; id?: string; sessionDates?: string[] },
  groupSheet?: GroupSheet,
  today: Date = new Date()
): boolean {
  if (!group) return false;

  // 1. Strict Priority: Check configured sessionDates
  const sessionDates = groupSheet?.sessionDates || group?.sessionDates;
  if (Array.isArray(sessionDates) && sessionDates.length > 0) {
    const validDates = sessionDates.filter((d) => typeof d === 'string' && d.trim().length > 0);
    if (validDates.length > 0) {
      return validDates.some((d) => isSessionDateToday(d, today));
    }
  }

  // 2. Fallback: Only if no sessionDates are configured at all, check day1/day2 weekday names
  const todayDayName = ARABIC_DAYS[today.getDay()];
  const normToday = normalizeArabicText(todayDayName);

  const groupDay1 = group.day1 || groupSheet?.day1 || '';
  const groupDay2 = group.day2 || groupSheet?.day2 || '';

  const normDay1 = normalizeArabicText(groupDay1);
  const normDay2 = normalizeArabicText(groupDay2);

  if (normDay1 || normDay2) {
    const isDay1Today = normDay1 ? (normDay1.includes(normToday) || normToday.includes(normDay1)) : false;
    const isDay2Today = normDay2 ? (normDay2.includes(normToday) || normToday.includes(normDay2)) : false;
    return isDay1Today || isDay2Today;
  }

  return false;
}

/**
 * Checks whether a group's regular weekly schedule (day1 / day2) is today AND it has an active session today.
 * Used on /groups and Dashboard "أفواج اليوم" so groups from other weekdays (e.g. Friday/Saturday)
 * that held a one-off covering session today do not pollute the regular "Today's Groups" view.
 */
export function isRegularGroupToday(
  group: { day1?: string; day2?: string; id?: string; sessionDates?: string[]; status?: 'active' | 'inactive' },
  groupSheet?: GroupSheet,
  today: Date = new Date()
): boolean {
  if (!group) return false;
  const todayDow = today.getDay();
  const d1 = getDayOfWeekFromArabic(group.day1 || groupSheet?.day1 || '');
  const d2 = getDayOfWeekFromArabic(group.day2 || groupSheet?.day2 || '');
  if (d1 !== -1 || d2 !== -1) {
    if (d1 !== todayDow && d2 !== todayDow) {
      return false;
    }
  }
  return isGroupToday(group, groupSheet, today);
}

/**
 * Formats time string, converting fractional Excel decimal day times (e.g. 0.33333333333333331) to HH:mm
 */
export function formatGroupTime(timeStr?: string): string {
  if (!timeStr || typeof timeStr !== 'string') return '';
  const trimmed = timeStr.trim();
  if (!trimmed) return '';

  // Check if it's a decimal number between 0 and 1 (Excel time representation)
  const num = parseFloat(trimmed);
  if (!isNaN(num) && num > 0 && num < 1 && trimmed.includes('.')) {
    const totalMinutes = Math.round(num * 24 * 60);
    const hours = Math.floor(totalMinutes / 60) % 24;
    const minutes = totalMinutes % 60;
    const hh = hours.toString().padStart(2, '0');
    const mm = minutes.toString().padStart(2, '0');
    return `${hh}:${mm}`;
  }

  return trimmed;
}

/**
 * Resolves total cycle sessions for a group (e.g. 4, 6, 8, etc.):
 * 1. Explicit sessionCount on groupSheet or groupMeta
 * 2. PricingTier sessions (e.g. '4-2500' -> 4, '8-1500' -> 8)
 * 3. sessionDates length if available
 * 4. Default 4
 */
export function getGroupCycleTotalSessions(
  group: { sessionCount?: number; type?: string; sessionDates?: string[] },
  groupSheet?: { sessionCount?: number; sessionDates?: string[]; type?: string },
  pricingTiers?: PricingTier[]
): number {
  if (groupSheet?.sessionCount && groupSheet.sessionCount > 0) return groupSheet.sessionCount;
  if (group?.sessionCount && group.sessionCount > 0) return group.sessionCount;

  const type = groupSheet?.type || group?.type;
  if (type && pricingTiers && Array.isArray(pricingTiers)) {
    const tier = pricingTiers.find((t) => t.id === type);
    if (tier && tier.sessions && tier.sessions > 0) {
      return tier.sessions;
    }
  }

  if (groupSheet?.sessionDates && groupSheet.sessionDates.length > 0) {
    return groupSheet.sessionDates.length;
  }
  if (group?.sessionDates && group.sessionDates.length > 0) {
    return group.sessionDates.length;
  }

  return 4;
}

/**
 * Calculates current reached session (1-indexed) based on recorded attendance:
 * Returns the highest session (1..totalSessions) that has any attendance marked, or 0 if none.
 */
export function getGroupCurrentSession(students: StudentRecord[], totalSessions: number): number {
  if (!Array.isArray(students) || students.length === 0) return 0;

  let maxIdx = -1;
  for (let i = 0; i < totalSessions; i++) {
    const hasAtt = students.some((s) => {
      if (!s.attendance) return false;
      const val = s.attendance[i];
      if (typeof val !== 'string') return false;
      const clean = val.trim().toUpperCase();
      if (!clean || clean.includes('مجموع')) return false;
      // Only actual attended/absent marks (P/A) indicate the group held that session; CH/S do not!
      return ['P', 'A', 'ح', 'غ'].includes(clean);
    });
    if (hasAtt) {
      maxIdx = i;
    }
  }

  return maxIdx === -1 ? 0 : maxIdx + 1;
}

export interface GroupSessionStatus {
  totalSessions: number;
  currentSession: number;
  isLastSessionReached: boolean;
  status: 'active' | 'inactive';
}

/**
 * Determines whether a group is active or inactive based on session progress:
 * - If group has reached the last session (e.g. 4/4 or 6/6 or 8/8) -> status is 'inactive'
 * - Otherwise -> status is 'active'
 * - Can be manually overridden if status is explicitly stored as 'active' or 'inactive'
 */
/**
 * Detects if a student record is an Excel footer/summary row
 * (e.g. Row 105: GID/TID/مجموع الحضور اليومي, Row 106: BAC01/D01/sums)
 * These rows should never be counted as students or displayed in student tables.
 */
export function isSummaryRow(
  student: { name?: string; phone?: string; attendance?: string[] },
  groupId?: string
): boolean {
  if (!student) return false;
  const name = (student.name || '').trim();
  const phone = (student.phone || '').trim();
  if (name === 'GID' || phone === 'TID') return true;
  if (groupId && name.toUpperCase() === groupId.toUpperCase()) return true;
  if (name.includes('مجموع') || name.includes('GID')) return true;
  if (Array.isArray(student.attendance) && student.attendance.some((a) => typeof a === 'string' && a.includes('مجموع'))) {
    return true;
  }
  return false;
}

/**
 * Calculates the number of attended sessions for a student.
 * Counts attendance statuses: 'P', 'C', 'ح', 'M', 'م'
 * or uses student.totalAttendance if greater/present.
 */
export function getAttendedSessionsCount(student: any): number {
  if (!student) return 0;
  let countFromAttendance = 0;
  if (Array.isArray(student.attendance)) {
    countFromAttendance = student.attendance.filter((a: any) =>
      ['P', 'C', 'ح', 'M', 'م'].includes(String(a || '').trim().toUpperCase())
    ).length;
  }
  if (typeof student.totalAttendance === 'number') {
    return Math.max(student.totalAttendance, countFromAttendance);
  }
  return countFromAttendance;
}

/**
 * Checks if a student is a valid enrolled student who attended MORE than 1 session (> 1).
 * Excludes summary/footer rows, empty student names, and students who attended 0 or only 1 session.
 */
export function isStudentAttendedMoreThanOneSession(student: any, groupId?: string): boolean {
  if (!student || !student.name || !String(student.name).trim()) return false;
  if (isSummaryRow(student, groupId)) return false;
  return getAttendedSessionsCount(student) > 1;
}

/**
 * Returns true if the student is exempt from paying (discount === '0' or custom fee <= 0).
 */
export function isExemptStudent(student: any): boolean {
  if (!student) return true;
  if (String(student.discount ?? '').trim() === '0') return true;
  if (
    student.discount === 'custom' &&
    typeof student.customDiscountFee === 'number' &&
    !isNaN(student.customDiscountFee) &&
    student.customDiscountFee <= 0
  ) {
    return true;
  }
  return false;
}

/**
 * Checks if a student is counted in teacher payout & teacher vouchers:
 * excludes summary rows, exempt students (0 DA), and rows with 0 teacherPay.
 */
export function isStudentCountedForTeacherPay(student: any, groupId?: string): boolean {
  if (!student || !student.name || !String(student.name).trim()) return false;
  if (isSummaryRow(student, groupId)) return false;
  if (isExemptStudent(student)) return false;
  return (student.teacherPay || 0) > 0;
}

export function getGroupStatus(
  group: GroupMeta,
  groupSheet?: GroupSheet,
  pricingTiers?: PricingTier[]
): GroupSessionStatus {
  const totalSessions = getGroupCycleTotalSessions(group, groupSheet, pricingTiers);
  const students = (groupSheet?.students || []).filter((s) => !isSummaryRow(s, groupSheet?.groupId || group?.id));
  const currentSession = getGroupCurrentSession(students, totalSessions);
  const isLastSessionReached = totalSessions > 0 && currentSession >= totalSessions;

  // Manual explicit override if set
  if (groupSheet?.status === 'active' || group?.status === 'active') {
    return { totalSessions, currentSession, isLastSessionReached, status: 'active' };
  }
  if (groupSheet?.status === 'inactive' || group?.status === 'inactive') {
    return { totalSessions, currentSession, isLastSessionReached, status: 'inactive' };
  }

  // Automatic derivation according to user rule:
  // "for the groups that reach the last session ex: 4/4 or 6/6 or 8/8, whatever the number put that the status is inactive, if not so the group active"
  const status: 'active' | 'inactive' = isLastSessionReached ? 'inactive' : 'active';
  return {
    totalSessions,
    currentSession,
    isLastSessionReached,
    status
  };
}

/**
 * Returns true if the group is active (has not yet reached its last session)
 */
export function isGroupActive(
  group: GroupMeta,
  groupSheet?: GroupSheet,
  pricingTiers?: PricingTier[]
): boolean {
  return getGroupStatus(group, groupSheet, pricingTiers).status === 'active';
}

/**
 * Determines whether a group has ended all its sessions in the current cycle:
 * 1. If explicit status is 'inactive' -> ended
 * 2. If group reached or completed its last session (currentSession >= totalSessions) -> ended
 * 3. If group has defined session dates and today is strictly past the last session date -> ended
 * Otherwise, the group is ongoing (active).
 */
export function isGroupEnded(
  groupSheet?: {
    status?: 'active' | 'inactive';
    sessionCount?: number;
    sessionDates?: string[];
    students?: StudentRecord[];
    type?: string;
    groupId?: string;
  } | null,
  groupMeta?: {
    status?: 'active' | 'inactive';
    sessionCount?: number;
    sessionDates?: string[];
    type?: string;
    id?: string;
  } | null,
  pricingTiers?: PricingTier[]
): boolean {
  if (!groupSheet && !groupMeta) return false;

  // 1. Explicit inactive status means group has concluded
  if (groupSheet?.status === 'inactive' || groupMeta?.status === 'inactive') {
    return true;
  }

  const totalSessions = getGroupCycleTotalSessions(
    groupMeta || { sessionCount: groupSheet?.sessionCount, type: groupSheet?.type, sessionDates: groupSheet?.sessionDates },
    groupSheet || undefined,
    pricingTiers
  );

  if (totalSessions <= 0) return false;

  // 2. Check if all scheduled dates for the cycle have already passed
  const dates = groupSheet?.sessionDates || groupMeta?.sessionDates;
  let hasValidLastDate = false;
  if (dates && dates.length >= totalSessions) {
    const lastDateStr = dates[totalSessions - 1];
    if (lastDateStr) {
      const formatted = formatToYYYYMMDD(lastDateStr);
      if (formatted && /^\d{4}\/\d{2}\/\d{2}$/.test(formatted)) {
        hasValidLastDate = true;
        const todayStr = formatToYYYYMMDD(new Date());
        if (todayStr > formatted) {
          return true;
        }
      }
    }
  }

  // 3. Fallback when no valid final session date exists: check if attendance reached the final session.
  // When a valid final session date exists and is today or in the future, keep the group active
  // so scanning the first student on the final day does not prematurely mark the group as ended.
  if (!hasValidLastDate) {
    const students = (groupSheet?.students || []).filter((s) => !isSummaryRow(s, groupSheet?.groupId || groupMeta?.id));
    if (students.length > 0) {
      const currentSession = getGroupCurrentSession(students, totalSessions);
      if (currentSession >= totalSessions) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Sorts groups so that:
 * 1. Active groups always appear FIRST.
 * 2. Inactive (completed) groups appear LAST.
 * 3. Within each group status, groups are sorted from oldest to newest ID (ascending order, e.g. BAC01, BAC02, ..., BAC10).
 */
export function sortGroupsActiveFirstOldToNew(
  groups: GroupMeta[],
  groupData: Record<string, GroupSheet>,
  pricingTiers?: PricingTier[]
): GroupMeta[] {
  return [...groups].sort((a, b) => {
    const aActive = isGroupActive(a, groupData[a.id], pricingTiers);
    const bActive = isGroupActive(b, groupData[b.id], pricingTiers);

    // Active groups come first
    if (aActive && !bActive) return -1;
    if (!aActive && bActive) return 1;

    // From oldest to newest ID (ascending order)
    return a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Educational levels definition and metadata
 */
export type { EducationalLevel } from '../types/index';

export interface EducationalLevelOption {
  key: EducationalLevel;
  label: string;
  sublabel: string;
  prefix: string;
  vipPrefix: string;
  badge: string;
}

export const EDUCATIONAL_LEVELS: EducationalLevelOption[] = [
  {
    key: 'BAC',
    label: 'بكالوريا',
    sublabel: 'شهادة البكالوريا (BAC)',
    prefix: 'BAC',
    vipPrefix: 'BACV',
    badge: 'BAC'
  },
  {
    key: 'SEC',
    label: 'ثانوي',
    sublabel: 'التعليم الثانوي (SEC)',
    prefix: 'SEC',
    vipPrefix: 'SECV',
    badge: 'SEC'
  },
  {
    key: 'BEM',
    label: 'الرابعة متوسط',
    sublabel: 'شهادة التعليم المتوسط (BEM)',
    prefix: 'BEM',
    vipPrefix: 'BEMV',
    badge: 'BEM'
  }
];

/**
 * Extracts educational level from Group ID or level string
 */
export function getGroupLevelFromId(groupId: string): EducationalLevel {
  const clean = (groupId || '').trim().toUpperCase();
  if (clean.startsWith('SEC')) return 'SEC';
  if (clean.startsWith('BEM')) return 'BEM';
  return 'BAC';
}

/**
 * Returns user-friendly Arabic display name for an educational level
 */
export function getLevelDisplayName(level?: EducationalLevel | string): string {
  if (!level) return 'بكالوريا';
  const norm = level.toString().toUpperCase().trim();
  if (norm === 'SEC' || norm.includes('ثانوي')) return 'ثانوي';
  if (norm === 'BEM' || norm.includes('متوسط')) return 'الرابعة متوسط';
  return 'بكالوريا';
}

/**
 * Checks if a group ID belongs to a VIP group (BACV / SECV / BEMV prefix)
 */
export function isVipGroupId(groupId: string): boolean {
  if (!groupId) return false;
  return /^(BACV|SECV|BEMV)/i.test(groupId.trim());
}

/**
 * Validates group ID strictly:
 * - High School / Secondary: SEC01, SEC02... (VIP: SECV01...)
 * - BEM (4th year Middle School): BEM01, BEM02... (VIP: BEMV01...)
 * - Baccalaureate: BAC01, BAC02... (VIP: BACV01...)
 * - Numbers must have at least 2 digits (e.g. 01, 02, 10...)
 * - No hyphens, dashes or random suffixes
 */
export function isValidGroupId(groupId: string): { isValid: boolean; error?: string } {
  const clean = (groupId || '').trim().toUpperCase();
  if (!clean) {
    return { isValid: false, error: 'رمز الفوج لا يمكن أن يكون فارغاً' };
  }

  const match = clean.match(/^(BACV|SECV|BEMV|BAC|SEC|BEM)(\d+)$/);
  if (!match) {
    return {
      isValid: false,
      error: 'يجب أن يبدأ رمز الفوج بـ BAC أو SEC أو BEM (أو BACV / SECV / BEMV للأفواج الخاصة) متبوعاً بأرقام تصاعدية (مثل BAC01, SEC01, BEM01)'
    };
  }

  const digits = match[2];
  if (digits.length < 2) {
    return {
      isValid: false,
      error: 'يجب أن يحتوي رمز الفوج على رقمين على الأقل (مثال: 01، 02، 10...)'
    };
  }

  return { isValid: true };
}

/**
 * Computes the next ascending sequential Group ID for a specific educational level:
 * - For BAC: BAC01, BAC02... / VIP: BACV01, BACV02...
 * - For SEC: SEC01, SEC02... / VIP: SECV01, SECV02...
 * - For BEM: BEM01, BEM02... / VIP: BEMV01, BEMV02...
 * - Numbers are always formatted with leading zero for single digits: 01, 02, 03...
 */
export function getNextGroupId(
  isVip: boolean,
  existingGroupIds: (string | { id?: string; groupId?: string })[],
  level: EducationalLevel = 'BAC'
): string {
  const basePrefix = level === 'SEC' ? 'SEC' : level === 'BEM' ? 'BEM' : 'BAC';
  const prefix = isVip ? `${basePrefix}V` : basePrefix;
  const rawIds = (existingGroupIds || [])
    .map((g) => {
      if (!g) return '';
      if (typeof g === 'string') return g.trim().toUpperCase();
      if (typeof g === 'object') {
        if ('id' in g && typeof g.id === 'string') return g.id.trim().toUpperCase();
        if ('groupId' in g && typeof g.groupId === 'string') return g.groupId.trim().toUpperCase();
      }
      return '';
    })
    .filter(Boolean);

  let maxNum = 0;
  for (const id of rawIds) {
    if (isVip) {
      const match = id.match(new RegExp(`^${basePrefix}V(\\d+)$`, 'i'));
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    } else {
      const match = id.match(new RegExp(`^${basePrefix}(\\d+)$`, 'i'));
      if (match && !id.toUpperCase().startsWith(`${basePrefix}V`)) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
  }

  let candidateNum = maxNum + 1;
  let candidateId = `${prefix}${candidateNum.toString().padStart(2, '0')}`;

  while (rawIds.includes(candidateId)) {
    candidateNum++;
    candidateId = `${prefix}${candidateNum.toString().padStart(2, '0')}`;
  }

  return candidateId;
}

/**
 * Generates the next sequential Teacher ID (e.g. D01, D02, ... D21).
 */
export function generateNextTeacherId(teachers: (string | { id?: string })[] = []): string {
  let maxNum = 0;
  for (const t of teachers) {
    if (!t) continue;
    const rawId = typeof t === 'string' ? t : t.id;
    if (!rawId) continue;
    const match = rawId.match(/^D(\d+)$/i) || rawId.match(/(\d+)/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }
  return `D${(maxNum + 1).toString().padStart(2, '0')}`;
}

/**
 * Returns a list of sequential suggestions for a new group (e.g. next 3 available ascending IDs)
 */
export function getSuggestedGroupIds(
  isVip: boolean,
  existingGroupIds: (string | { id?: string; groupId?: string })[],
  count: number = 3,
  level: EducationalLevel = 'BAC'
): string[] {
  const suggestions: string[] = [];
  const rawIds = (existingGroupIds || [])
    .map((g) => {
      if (!g) return '';
      if (typeof g === 'string') return g.trim().toUpperCase();
      if (typeof g === 'object') {
        if ('id' in g && typeof g.id === 'string') return g.id.trim().toUpperCase();
        if ('groupId' in g && typeof g.groupId === 'string') return g.groupId.trim().toUpperCase();
      }
      return '';
    })
    .filter(Boolean);

  const basePrefix = level === 'SEC' ? 'SEC' : level === 'BEM' ? 'BEM' : 'BAC';
  const prefix = isVip ? `${basePrefix}V` : basePrefix;
  let maxNum = 0;
  for (const id of rawIds) {
    if (isVip) {
      const match = id.match(new RegExp(`^${basePrefix}V(\\d+)$`, 'i'));
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    } else {
      const match = id.match(new RegExp(`^${basePrefix}(\\d+)$`, 'i'));
      if (match && !id.toUpperCase().startsWith(`${basePrefix}V`)) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
  }

  let nextNum = maxNum + 1;
  while (suggestions.length < count) {
    const candidateId = `${prefix}${nextNum.toString().padStart(2, '0')}`;
    if (!rawIds.includes(candidateId) && !suggestions.includes(candidateId)) {
      suggestions.push(candidateId);
    }
    nextNum++;
  }

  return suggestions;
}

/**
 * DORMANT / NOT-YET-STARTED student rule:
 * A student is dormant while they have NOT attended a single session in this group
 * (no P / ح / C / M / م marks), have NOT paid anything, and have NOT been explicitly
 * activated by the admin (startSessionIndex undefined).
 * Dormant students are financially invisible: fee = 0, debt = 0, and they are excluded
 * from group financial totals and headcounts.
 */
export function hasAnyAttendedSession(attendance?: (string | null | undefined)[]): boolean {
  if (!Array.isArray(attendance)) return false;
  return attendance.some((a) => ['P', 'C', 'ح', 'M', 'م'].includes(String(a || '').trim().toUpperCase()));
}

export function getStudentPaymentsTotal(student: { payments?: (number | string)[]; totalReceived?: number }): number {
  if (Array.isArray(student?.payments)) {
    return student.payments.reduce<number>((sum, p) => {
      const val = typeof p === 'number' ? p : parseFloat(String(p));
      return sum + (isNaN(val) ? 0 : val);
    }, 0);
  }
  return typeof student?.totalReceived === 'number' ? student.totalReceived : 0;
}

export function isDormantStudent(student: any): boolean {
  if (!student) return false;
  if (typeof student.startSessionIndex === 'number' && student.startSessionIndex >= 0) return false;
  if (hasAnyAttendedSession(student.attendance)) return false;
  if (getStudentPaymentsTotal(student) > 0) return false;
  return true;
}

/**
 * A student is "never started" at course end when the group is finished and the student
 * still has 0 attended sessions and 0 payments. Transfer records (CH) are kept as history.
 */
export function isNeverStartedAtCourseEnd(student: any): boolean {
  if (!student) return false;
  if (hasAnyAttendedSession(student.attendance)) return false;
  if (getStudentPaymentsTotal(student) > 0) return false;
  if (Array.isArray(student.attendance) && student.attendance.some((a: any) => String(a || '').trim().toUpperCase() === 'CH')) {
    return false;
  }
  return true;
}

export interface StudentSessionInfo {
  firstActiveIndex: number;
  countedSessions: number;
  isSessionCounted: (sessionIdx: number) => boolean;
}

/**
 * Calculates session counting rules for a student:
 * - Empty cells before the student's first recorded attendance (P/A/M/S) do NOT count (un-enrolled / pre-enrollment sessions).
 * - Empty cells after the student has recorded attendance DO count (officially registered in the group).
 * - RULE: If student attended only 1 session and did NOT pay, the session does NOT count for the school or teacher,
 *   BUT ONLY when the group has ended all its sessions (isGroupEnded).
 * - While the group is ongoing (e.g. today was the first session), count the session normally.
 */
export function getStudentSessionInfo(
  attendance: (string | null | undefined)[],
  cycleSessions: number = 4,
  payments?: (number | string | null | undefined)[] | number,
  isGroupEnded: boolean = false,
  startSessionIndex?: number
): StudentSessionInfo {
  const cycleAtt = (attendance || []).slice(0, cycleSessions);
  const hasSuspended = cycleAtt.includes('S');
  const attendedCount = cycleAtt.filter((st) => st === 'P' || st === 'C' || st === 'ح').length;
  const makeupCount = cycleAtt.filter((st) => st === 'M' || st === 'م').length;
  const totalAttended = attendedCount + makeupCount;

  const totalReceived = Array.isArray(payments)
    ? payments.reduce<number>((sum, p) => {
      const val = typeof p === 'number' ? p : parseFloat(String(p));
      return sum + (isNaN(val) ? 0 : val);
    }, 0)
    : typeof payments === 'number'
      ? payments
      : 0;

  // RULE 1: If student attended only 1 session and did not pay:
  // ONLY apply when the group has ended all sessions!
  // While the group is ongoing (e.g. today was session 1), count the session normally.
  const isOneSessionUnpaid = isGroupEnded && totalAttended === 1 && totalReceived === 0;
  if (isOneSessionUnpaid) {
    return {
      firstActiveIndex: -1,
      countedSessions: 0,
      isSessionCounted: () => false
    };
  }

  // RULE 2: If student attended only 1 session and DID pay, count ONLY this 1 session.
  // ONLY apply when the group has ended all sessions (drop-out who paid only for 1 session).
  // While the group is ongoing, count normally as part of the cycle.
  const isOneSessionPaid = isGroupEnded && totalAttended === 1 && totalReceived > 0;
  if (isOneSessionPaid) {
    const attendedIndex = Math.max(
      0,
      cycleAtt.findIndex((st) => st === 'P' || st === 'M' || st === 'C' || st === 'ح' || st === 'م')
    );
    return {
      firstActiveIndex: attendedIndex,
      countedSessions: 1,
      isSessionCounted: (sessionIdx: number) => sessionIdx === attendedIndex
    };
  }

  const isCountablePresent = (status: string | null | undefined): boolean => {
    const clean = String(status || '').trim().toUpperCase();
    return clean === 'P' || clean === 'ح';
  };

  let firstActiveIndex = -1;
  for (let i = 0; i < cycleAtt.length; i++) {
    const clean = String(cycleAtt[i] || '').trim().toUpperCase();
    if (isCountablePresent(clean) || clean === 'A' || clean === 'غ') {
      firstActiveIndex = i;
      break;
    }
  }

  // Explicit admin activation ("starts from session N"): bill from that session onward.
  if (typeof startSessionIndex === 'number' && startSessionIndex >= 0 && startSessionIndex < cycleSessions) {
    firstActiveIndex = firstActiveIndex === -1 ? startSessionIndex : Math.min(firstActiveIndex, startSessionIndex);
  }

  const isSessionCounted = (sessionIdx: number): boolean => {
    if (sessionIdx < 0 || sessionIdx >= cycleSessions) return false;
    const st = cycleAtt[sessionIdx];
    const clean = String(st || '').trim().toUpperCase();
    // CH and S are never counted
    if (clean === 'CH' || clean === 'S') return false;

    // After the group finishes (not active): count ONLY attended ('P') sessions!
    if (isGroupEnded) {
      return isCountablePresent(st);
    }

    // While the group is active: count normally from firstActiveIndex through the end of the cycle
    if (firstActiveIndex === -1) return false;
    return sessionIdx >= firstActiveIndex;
  };

  let countedSessions = 0;
  for (let i = 0; i < cycleSessions; i++) {
    if (isSessionCounted(i)) {
      countedSessions++;
    }
  }

  return {
    firstActiveIndex,
    countedSessions,
    isSessionCounted
  };
}

/**
 * Parses a time string into minutes from midnight (0..1439).
 */
export function parseTimeMinutes(str?: string): number | null {
  if (!str || typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;

  // Decimal Excel time (e.g. 0.5833333)
  const num = parseFloat(trimmed);
  if (!isNaN(num) && num > 0 && num < 1 && trimmed.includes('.')) {
    return Math.round(num * 24 * 60) % 1440;
  }

  // Check 12-hour indicators
  const isPM = /pm|مساءً|م/i.test(trimmed);
  const isAM = /am|صباحاً|ص/i.test(trimmed);

  // Standard "HH:mm" or "HH:mm:ss" or "H:mm"
  const matchColon = trimmed.match(/(\d{1,2}):(\d{2})/);
  if (matchColon) {
    let h = parseInt(matchColon[1], 10);
    const m = parseInt(matchColon[2], 10);
    if (isPM && h < 12) h += 12;
    if (isAM && h === 12) h = 0;
    return (h * 60 + m) % 1440;
  }

  // French format "14h30" or "14h"
  const matchH = trimmed.match(/(\d{1,2})h(\d{0,2})/i);
  if (matchH) {
    let h = parseInt(matchH[1], 10);
    const m = matchH[2] ? parseInt(matchH[2], 10) : 0;
    if (isPM && h < 12) h += 12;
    if (isAM && h === 12) h = 0;
    return (h * 60 + m) % 1440;
  }

  // Single hour digit (e.g. "14" or "2")
  const matchHour = trimmed.match(/^(\d{1,2})$/);
  if (matchHour) {
    let h = parseInt(matchHour[1], 10);
    if (isPM && h < 12) h += 12;
    return (h * 60) % 1440;
  }

  return null;
}

/**
 * Parses time window / duration from time range strings like:
 * "14:00 - 16:00" or "08:00 إلى 10:00" or "14:00"
 */
export function parseTimeWindow(timeStr?: string): { startMinutes: number; endMinutes: number } | null {
  if (!timeStr) return null;
  const formatted = formatGroupTime(timeStr);
  const parts = formatted.split(/[-–—]|إلى|to/i);

  if (parts.length >= 2) {
    const startM = parseTimeMinutes(parts[0]);
    const endM = parseTimeMinutes(parts[1]);
    if (startM !== null && endM !== null) {
      let finalEnd = endM;
      if (finalEnd <= startM && finalEnd + 720 > startM) {
        finalEnd += 720;
      }
      return { startMinutes: startM, endMinutes: finalEnd };
    }
  }

  // Single time (e.g. "14:00") -> default 1 hour and 30 minutes duration (90 minutes)
  const single = parseTimeMinutes(formatted);
  if (single !== null) {
    return { startMinutes: single, endMinutes: single + 90 };
  }

  return null;
}

export interface ActiveGroupDetectionResult {
  activeGroup: GroupSheet | null;
  activeSessionIndex: number;
  timeWindowStr: string;
  statusLabel: string;
  matchingGroups: {
    group: GroupSheet;
    sessionIndex: number;
    timeWindowStr: string;
    status: string;
    startDiffMinutes: number;
  }[];
  allTodayGroups: {
    group: GroupSheet;
    sessionIndex: number;
    timeStr: string;
  }[];
}

/**
 * Smart Session Auto-Detection Engine:
 * Compares current time and day to daily schedule to find the currently active session without manual input.
 */
export function detectCurrentActiveGroupAndSession(
  groupData: Record<string, GroupSheet>,
  groupsMeta?: GroupMeta[],
  now: Date = new Date()
): ActiveGroupDetectionResult {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const allGroups = Object.values(groupData || {});

  const matchingGroups: ActiveGroupDetectionResult['matchingGroups'] = [];
  const allTodayGroups: ActiveGroupDetectionResult['allTodayGroups'] = [];

  for (const group of allGroups) {
    const meta = groupsMeta?.find((g) => g.id === group.groupId);
    const isToday = isGroupToday(meta || group, group, now);

    // Calculate the active session index for this group using smart default resolution
    const sessionIndex = getDefaultSessionIndex(group, now);

    const todayDayName = normalizeArabicText(getTodayArabicDayName(now));
    const day2Name = normalizeArabicText(meta?.day2 || group.day2 || '');
    const isDay2 = day2Name && (day2Name.includes(todayDayName) || todayDayName.includes(day2Name));
    const effectiveTime = (isDay2 ? (meta?.time2 || group.time2) : null) || meta?.time1 || group.time1 || '';

    if (isToday) {
      allTodayGroups.push({
        group,
        sessionIndex,
        timeStr: effectiveTime
      });
    }

    const window = parseTimeWindow(effectiveTime);
    if (window && isToday) {
      // User rule:
      // Group appears 1 hour and 30 minutes (90 minutes) before the start time and stays active for 1 hour and 30 minutes after start time
      const scanWindowStart = window.startMinutes - 90;
      const scanWindowEnd = Math.max(window.startMinutes + 90, window.endMinutes || (window.startMinutes + 90));

      if (currentMinutes >= scanWindowStart && currentMinutes <= scanWindowEnd) {
        let status = 'حصة جارية الآن';
        if (currentMinutes < window.startMinutes) {
          const diff = window.startMinutes - currentMinutes;
          status = `تبدأ بعد ${diff} دقيقة`;
        } else if (currentMinutes === window.startMinutes) {
          status = 'موعد بداية الحصة الآن';
        } else {
          const diff = currentMinutes - window.startMinutes;
          status = `بدأت منذ ${diff} دقيقة`;
        }

        const startDiffMinutes = Math.abs(currentMinutes - window.startMinutes);
        matchingGroups.push({
          group,
          sessionIndex,
          timeWindowStr: effectiveTime,
          status,
          startDiffMinutes
        });
      }
    }
  }

  // Sort matching groups by closest to current start time
  matchingGroups.sort((a, b) => a.startDiffMinutes - b.startDiffMinutes);

  const bestMatch = matchingGroups[0] || null;

  return {
    activeGroup: bestMatch ? bestMatch.group : null,
    activeSessionIndex: bestMatch ? bestMatch.sessionIndex : 0,
    timeWindowStr: bestMatch ? bestMatch.timeWindowStr : '',
    statusLabel: bestMatch ? bestMatch.status : 'لا يوجد أي فوج دراسي في هذا الوقت',
    matchingGroups,
    allTodayGroups
  };
}

/**
 * Generates a globally unique barcode string for students (Code128 compatible).
 * Ensures no duplicate exists in the database.
 */
export function generateUniqueStudentBarcode(
  existingBarcodesOrStudents: (string | StudentRecord | null | undefined)[],
  prefix: string = 'STU'
): string {
  const existingSet = new Set<string>();
  existingBarcodesOrStudents.forEach((item) => {
    if (!item) return;
    if (typeof item === 'string') {
      existingSet.add(item.trim().toUpperCase());
    } else if (typeof item === 'object' && item.barcode) {
      existingSet.add(item.barcode.trim().toUpperCase());
    }
  });

  const yearPrefix = '27'; // BAC 2027 academic year prefix (STU-27...)

  // Attempt up to 50 times with random digits
  for (let i = 0; i < 50; i++) {
    const randomNum = Math.floor(100000 + Math.random() * 900000); // 6 digits
    const candidate = `${prefix}-${yearPrefix}${randomNum}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
  }

  // Fallback with high-resolution timestamp
  return `${prefix}-${yearPrefix}${Date.now().toString().slice(-6)}`;
}

/**
 * Normalizes subject names for accurate cross-group matching
 */
export function normalizeSubjectName(subj?: string): string {
  if (!subj) return '';
  return subj.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Determines session covering eligibility and target group following the business rules:
 * Priority 1: Same subject + Active group + Match exact session number
 * Priority 2: Same subject + Last group + Missed session + Match exact session number
 * Priority 3: No previous group/matching session -> New Student (N)
 */
export function findCoveringMatch(
  student: StudentRecord,
  coveringGroupId: string,
  coveringSessionIdx: number,
  groups: GroupMeta[],
  groupData: Record<string, GroupSheet>
): CoveringMatchResult {
  const coveringGroup = groupData[coveringGroupId];
  if (!coveringGroup) {
    return {
      canCover: false,
      message: 'الفوج المطلوب غير موجود'
    };
  }

  const coveringSubjectNorm = normalizeSubjectName(coveringGroup.subject);
  const studentBarcode = (student.barcode || '').trim().toUpperCase();
  const studentNormName = normalizeArabicName(student.name);

  // Helper to match student record across groups
  const isMatch = (s: StudentRecord, gid: string) => {
    if (isSummaryRow(s, gid)) return false;
    if (studentBarcode && s.barcode && s.barcode.trim().toUpperCase() === studentBarcode) return true;
    return normalizeArabicName(s.name) === studentNormName;
  };

  // Find all groups where the student is enrolled for the SAME subject (excluding coveringGroupId)
  const candidateGroups: { sheet: GroupSheet; meta?: GroupMeta; studentRec: StudentRecord; isActive: boolean }[] = [];

  for (const [gid, sheet] of Object.entries(groupData)) {
    if (gid.toUpperCase() === coveringGroupId.toUpperCase()) continue;
    if (normalizeSubjectName(sheet.subject) !== coveringSubjectNorm) continue;

    const enrolled = sheet.students?.find((s) => isMatch(s, gid));
    if (enrolled) {
      const meta = groups.find((g) => g.id.toUpperCase() === gid.toUpperCase());
      const isActive = sheet.status !== 'inactive' && meta?.status !== 'inactive';
      candidateGroups.push({ sheet, meta, studentRec: enrolled, isActive });
    }
  }

  // Priority 1: Check for an ACTIVE group for this subject
  const activeCandidates = candidateGroups.filter((c) => c.isActive);
  if (activeCandidates.length > 0) {
    // If multiple active groups, select the most recently active group
    const selectedActive = activeCandidates[activeCandidates.length - 1];
    const { sheet, studentRec } = selectedActive;
    const sessionCount = sheet.sessionDates?.length || sheet.sessionCount || 4;

    // Edge Case 1: Active Group Exists but Session Doesn't
    if (coveringSessionIdx >= sessionCount) {
      return {
        canCover: false,
        reason: 'SESSION_NOT_FOUND',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `لم يتم العثور على الحصة ${coveringSessionIdx + 1} في فوج التلميذ النشط لمادة ${sheet.subject} (فوج ${sheet.groupId} به ${sessionCount} حصص فقط).`
      };
    }

    const currentStatus = (studentRec.attendance?.[coveringSessionIdx] || '').trim().toUpperCase();

    // Edge Case 4: Session already attended
    if (currentStatus === 'P' || currentStatus === 'ح') {
      return {
        canCover: false,
        reason: 'ALREADY_ATTENDED',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `التلميذ مسجل حاضر بالفعل في الحصة ${coveringSessionIdx + 1} في فوجه الأصلي (${sheet.groupId}).`
      };
    }

    // Edge Case 5: Session already covered
    if (currentStatus === 'C' || currentStatus === 'M' || currentStatus === 'م') {
      return {
        canCover: false,
        reason: 'ALREADY_COVERED',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `تم تسجيل تعويض للحصة ${coveringSessionIdx + 1} مسبقاً لهذا التلميذ في فوجه (${sheet.groupId}).`
      };
    }

    // Valid covering in active group!
    return {
      canCover: true,
      type: 'ACTIVE_GROUP_MATCH',
      matchedGroup: sheet,
      matchedStudent: studentRec,
      matchedSessionIdx: coveringSessionIdx,
      message: `تغطية الحصة ${coveringSessionIdx + 1} في الفوج النشط (${sheet.groupId}) لمادة ${sheet.subject}.`
    };
  }

  // Priority 2: If NO active group -> Check LAST / PREVIOUS group for the SAME subject
  const inactiveCandidates = candidateGroups.filter((c) => !c.isActive);
  if (inactiveCandidates.length > 0) {
    const lastInactive = inactiveCandidates[inactiveCandidates.length - 1];
    const { sheet, studentRec } = lastInactive;
    const sessionCount = sheet.sessionDates?.length || sheet.sessionCount || 4;

    if (coveringSessionIdx >= sessionCount) {
      return {
        canCover: false,
        reason: 'SESSION_NOT_FOUND',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `لا توجد حصة رقم ${coveringSessionIdx + 1} في الفوج السابق (${sheet.groupId}).`
      };
    }

    const statusAtIdx = (studentRec.attendance?.[coveringSessionIdx] || '').trim().toUpperCase();

    if (statusAtIdx === 'P' || statusAtIdx === 'ح') {
      return {
        canCover: false,
        reason: 'ALREADY_ATTENDED',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `التلميذ حضر بالفعل الحصة ${coveringSessionIdx + 1} في فوجه السابق (${sheet.groupId}).`
      };
    }

    if (statusAtIdx === 'C' || statusAtIdx === 'M' || statusAtIdx === 'م') {
      return {
        canCover: false,
        reason: 'ALREADY_COVERED',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `تم تسجيل تعويض للحصة ${coveringSessionIdx + 1} مسبقاً في الفوج السابق (${sheet.groupId}).`
      };
    }

    // Edge Case 3: Missed session matching exact covering session number
    if (statusAtIdx === 'A' || statusAtIdx === 'غ' || statusAtIdx === '') {
      return {
        canCover: true,
        type: 'LAST_GROUP_MATCH',
        matchedGroup: sheet,
        matchedStudent: studentRec,
        matchedSessionIdx: coveringSessionIdx,
        message: `تعويض الحصة ${coveringSessionIdx + 1} الضائعة من الفوج السابق (${sheet.groupId}) لمادة ${sheet.subject}.`
      };
    }

    // Edge Case 7: Student has old group but no missed matching session
    return {
      canCover: false,
      reason: 'NO_MATCHING_MISSED_SESSION',
      matchedGroup: sheet,
      matchedStudent: studentRec,
      matchedSessionIdx: coveringSessionIdx,
      message: `لا توجد حصة ضائعة مطابقة لرقم الحصة ${coveringSessionIdx + 1} في الفوج السابق (${sheet.groupId}).`
    };
  }

  // Priority 3: No relevant previous group or session for this subject
  return {
    canCover: false,
    isNewStudent: true,
    type: 'NEW_STUDENT',
    message: `التلميذ ليس لديه أي فوج سابق في مادة ${coveringGroup.subject}. سيتم تسجيله كتلميذ جديد (N).`
  };
}

/**
 * Extracts the series prefix (e.g. 'G01') from a GGID (e.g. 'G01-BAC01')
 */
export function getSeriesPrefix(ggid?: string): string {
  if (!ggid) return '';
  const match = ggid.trim().toUpperCase().match(/^(G\d+)-/);
  return match ? match[1] : '';
}

/**
 * Generates the next available series prefix (e.g. 'G50') across all existing groups
 */
export function getNextSeriesPrefix(groups: { ggid?: string }[]): string {
  let maxNum = 0;
  for (const g of groups || []) {
    const match = (g.ggid || '').trim().toUpperCase().match(/^G(\d+)-/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
  }
  return `G${String(maxNum + 1).padStart(2, '0')}`;
}

/**
 * Builds a GGID from a series prefix and a group ID (e.g. 'G01-BAC49')
 */
export function buildGgid(seriesPrefix: string, groupId: string): string {
  return `${seriesPrefix}-${groupId.trim().toUpperCase()}`;
}





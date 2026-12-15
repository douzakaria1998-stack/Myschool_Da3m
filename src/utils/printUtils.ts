// Thermal 80mm Receipt Printing Utilities for Da3m Center
import { sanitizePrintTitle } from './printTitleUtils';
import { saveReceiptPdfToServer, saveBatchReceiptsPdfToServer } from './receiptSaveUtils';
import { RECEIPT_LOGO_SRC } from './receiptLogo';

export interface ThermalReceiptData {
  receiptNo: string;
  centerName: string;
  cycle: string;
  academicYear: string;
  date: string;
  time: string;
  studentName: string;
  studentPhone?: string;
  groupId: string;
  subject: string;
  teacherName: string;
  amount: number;
  totalFee: number;
  totalPaid: number;
  balance: number;
  isCover?: boolean;
  originalGroup?: string;
  sessionNumber?: number;
  totalSessions?: number;
  sessionDate?: string;
  /** Explicit absence note, e.g. "BACV58 — الطالب لم يحضر، لم يتم احتساب 10,000 دج" */
  absenceNote?: string;
}

function absenceNoteHtml(note?: string): string {
  if (!note) return '';
  return `<div style="border: 1px dashed #000; padding: 3px 5px; margin: 4px 0; font-size: 11.5px; line-height: 1.35;">⚠ ملاحظة: ${note}</div>`;
}

export function getReceiptPrintStamp(): string {
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} - ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function generateReceiptHtml(receipt: ThermalReceiptData): string {
  const remainingDebt = receipt.balance < 0 ? Math.abs(receipt.balance) : 0;
  return `
    <div class="receipt-container">
      <div class="center" style="margin-bottom: 4px;">
        <img src="${RECEIPT_LOGO_SRC}" alt="شعار المؤسسة" style="height: 46px; max-width: 65mm; object-fit: contain; display: block; margin: 0 auto; filter: grayscale(100%) contrast(200%);" />
      </div>
      <div class="center" style="font-size: 11px;">${receipt.academicYear || ''}</div>
      <div class="divider"></div>
      <div class="center" style="font-size: 13px; margin: 6px 0 8px;">وصل تسديد المستحقات</div>
      <div class="flex-row">
        <span>الفوج: ${receipt.groupId}</span>
        <span>المادة: ${receipt.subject}</span>
      </div>
      <div class="flex-row">
        <span>الأستاذ: ${receipt.teacherName || '—'}</span>
      </div>
      ${receipt.sessionNumber ? `<div class="flex-row"><span>الحصة: الحصة ${receipt.sessionNumber}${receipt.totalSessions ? ` من ${receipt.totalSessions}` : ''}</span>${receipt.sessionDate ? `<span>(${receipt.sessionDate})</span>` : ''}</div>` : ''}
      ${receipt.isCover ? `<div style="font-size: 11.5px; margin-top: 2px;">★ حصة تعويض (الفوج الأصلي: ${receipt.originalGroup || '—'})</div>` : ''}
      <div class="divider"></div>
      <div class="center student-name">${receipt.studentName}</div>
      <div class="divider"></div>
      <div class="flex-row">
        <span>المبلغ الإجمالي (الدورة):</span>
        <span>${receipt.totalFee} دج</span>
      </div>
      <div class="flex-row">
        <span>مجموع المسدد:</span>
        <span>${receipt.totalPaid} دج</span>
      </div>
      <div class="divider"></div>
      <div class="flex-row" style="font-size: 13px;">
        <span>الوضعية:</span>
        <span>${remainingDebt > 0 ? `متبقي: ${remainingDebt} دج` : receipt.absenceNote && !(Number(receipt.totalFee) > 0) ? 'غير محتسب (غياب)' : 'مسدد بالكامل ✓'}</span>
      </div>
      ${absenceNoteHtml(receipt.absenceNote)}
      <div class="barcode">*${receipt.receiptNo}*</div>
      <div class="center" style="font-size: 11px; margin-top: 2px;">تاريخ الطباعة: <span style="direction: ltr; unicode-bidi: embed;">${getReceiptPrintStamp()}</span></div>
    </div>
  `;
}

const THERMAL_RECEIPT_BASE_STYLES = `
  @page { size: 80mm auto; margin: 0mm !important; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    font-family: 'Courier New', 'Cairo', Tahoma, Arial, sans-serif;
    width: 100% !important;
    max-width: 80mm !important;
    margin: 0 auto !important;
    padding: 8px 4px 16px 4px !important;
    font-size: 12px;
    line-height: 1.4;
    text-align: right;
    direction: rtl;
    background: #fff;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .receipt-container { width: 100%; }
  .center { text-align: center; }
  /* Bold, clear text everywhere for thermal printing */
  body, body * { font-weight: 700 !important; color: #000 !important; -webkit-text-stroke: 0 !important; }
  .divider { width: 100%; border-top: 1px dashed #000; margin: 6px 0; }
  .flex-row { width: 100%; display: flex; justify-content: space-between; align-items: center; margin: 3px 0; font-size: 12.5px; }
  .student-name { font-size: 20px; line-height: 1.3; margin: 6px 0; }
  .group-box { border: 1px solid #000; border-radius: 3px; padding: 4px 5px; margin: 5px 0; }
  .group-box .flex-row { margin: 2px 0; font-size: 12px; }
  .barcode { font-family: monospace; letter-spacing: 2px; text-align: center; margin: 10px 0 4px; font-size: 13px; }
  .cut-line { text-align: center; font-size: 10px; margin-top: 10px; }
`;

export function buildThermalReceiptDocumentHtml(receipt: ThermalReceiptData, title: string): string {
  const receiptHtml = generateReceiptHtml(receipt);
  return `
    <!DOCTYPE html>
    <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          ${THERMAL_RECEIPT_BASE_STYLES}
        </style>
      </head>
      <body>
        ${receiptHtml}
      </body>
    </html>
  `;
}

export function buildThermalBatchDocumentHtml(receipts: ThermalReceiptData[], title: string): string {
  if (receipts.length === 1) {
    return buildThermalReceiptDocumentHtml(receipts[0], title);
  }
  const bodyHtml = receipts
    .map(
      (r, idx) => `
      <div style="${idx > 0 ? 'page-break-before: always; break-before: page; margin-top: 20px;' : ''}">
        ${generateReceiptHtml(r)}
      </div>
    `
    )
    .join('');

  return `
    <!DOCTYPE html>
    <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          ${THERMAL_RECEIPT_BASE_STYLES}
        </style>
      </head>
      <body>
        ${bodyHtml}
      </body>
    </html>
  `;
}

let activePrintIframe: HTMLIFrameElement | null = null;

/**
 * ONE combined receipt for a single student paying several groups at once
 * (all groups listed together on the same paper, printed as a single job).
 */
export function buildCombinedThermalDocumentHtml(receipts: ThermalReceiptData[], title: string): string {
  if (receipts.length === 0) return '';
  if (receipts.length === 1) {
    return buildThermalReceiptDocumentHtml(receipts[0], title);
  }
  const first = receipts[0];
  const totalFee = receipts.reduce((s, r) => s + (Number(r.totalFee) || 0), 0);
  const totalPaid = receipts.reduce((s, r) => s + (Number(r.totalPaid) || 0), 0);
  const totalDebt = receipts.reduce((s, r) => s + (r.balance < 0 ? Math.abs(r.balance) : 0), 0);
  const logoSrc = `${RECEIPT_LOGO_SRC}`;

  const groupsHtml = receipts
    .map((r) => {
      const debt = r.balance < 0 ? Math.abs(r.balance) : 0;
      return `
        <div class="group-box">
          <div class="flex-row">
            <span>الفوج: ${r.groupId}</span>
            <span>المادة: ${r.subject}</span>
          </div>
          <div class="flex-row">
            <span>الأستاذ: ${r.teacherName || '—'}</span>
          </div>
          ${r.sessionNumber ? `<div class="flex-row"><span>الحصة: الحصة ${r.sessionNumber}${r.totalSessions ? ` من ${r.totalSessions}` : ''}</span>${r.sessionDate ? `<span>(${r.sessionDate})</span>` : ''}</div>` : ''}
          <div class="flex-row">
            <span>المبلغ: ${r.totalFee} دج</span>
            <span>المسدد: ${r.totalPaid} دج</span>
          </div>
          <div class="flex-row">
            <span>الوضعية:</span>
            <span>${debt > 0 ? `متبقي: ${debt} دج` : r.absenceNote && !(Number(r.totalFee) > 0) ? 'غير محتسب (غياب)' : 'مسدد بالكامل ✓'}</span>
          </div>
          ${absenceNoteHtml(r.absenceNote)}
        </div>
      `;
    })
    .join('');

  return `
    <!DOCTYPE html>
    <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          ${THERMAL_RECEIPT_BASE_STYLES}
        </style>
      </head>
      <body>
        <div class="receipt-container">
          <div class="center" style="margin-bottom: 4px;">
            <img src="${logoSrc}" alt="شعار المؤسسة" style="height: 46px; max-width: 65mm; object-fit: contain; display: block; margin: 0 auto; filter: grayscale(100%);" />
          </div>
          <div class="center" style="font-size: 11px;">${first.academicYear || ''}</div>
          <div class="divider"></div>
          <div class="center" style="font-size: 13px; margin: 6px 0 4px;">وصل تسديد المستحقات (${receipts.length} أفواج)</div>
          <div class="divider"></div>
          <div class="center student-name">${first.studentName}</div>
          <div class="divider"></div>
          ${groupsHtml}
          <div class="divider"></div>
          <div class="flex-row">
            <span>المبلغ الإجمالي:</span>
            <span>${totalFee} دج</span>
          </div>
          <div class="flex-row">
            <span>مجموع المسدد:</span>
            <span>${totalPaid} دج</span>
          </div>
          <div class="divider"></div>
          <div class="flex-row" style="font-size: 13px;">
            <span>الوضعية:</span>
            <span>${totalDebt > 0 ? `متبقي: ${totalDebt} دج` : 'مسدد بالكامل ✓'}</span>
          </div>
          <div class="barcode">*${receipts.map((r) => r.groupId).join(' / ')}*</div>
          <div class="center" style="font-size: 11px; margin-top: 2px;">تاريخ الطباعة: <span style="direction: ltr; unicode-bidi: embed;">${getReceiptPrintStamp()}</span></div>
        </div>
      </body>
    </html>
  `;
}

/**
 * Prints an HTML document cleanly via a hidden same-tab iframe instead of window.open().
 * Prevents the Chromium same-origin popup window.print() deadlock that freezes the parent
 * scanner tab when a popup opens behind the main window or fails to auto-close.
 */
export function printHtmlSafely(docHtml: string, printTitle?: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (activePrintIframe) {
    try {
      activePrintIframe.remove();
    } catch {}
    activePrintIframe = null;
  }

  const originalTitle = document.title;
  let titleRestored = false;
  const restoreTitle = () => {
    if (titleRestored) return;
    titleRestored = true;
    try {
      if (originalTitle) document.title = originalTitle;
    } catch {}
  };

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);
  activePrintIframe = iframe;

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    restoreTitle();
    if (activePrintIframe === iframe) {
      activePrintIframe = null;
    }
    try {
      iframe.remove();
    } catch {}
  };

  const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
  const frameWin = iframe.contentWindow;
  if (!frameDoc || !frameWin) {
    cleanup();
    return;
  }

  frameDoc.open();
  frameDoc.write(docHtml);
  frameDoc.close();

  let hasPrinted = false;
  const triggerPrint = () => {
    if (hasPrinted || cleanedUp) return;
    hasPrinted = true;

    const onAfterPrint = () => {
      setTimeout(cleanup, 100);
    };

    try {
      if (printTitle) {
        document.title = printTitle;
      }
      frameWin.addEventListener('afterprint', onAfterPrint, { once: true });
      window.addEventListener('afterprint', onAfterPrint, { once: true });

      frameWin.focus();
      frameWin.print();
    } catch (err) {
      console.warn('Iframe print failed:', err);
      cleanup();
    }

    // Safety nets so title is always restored and iframe never leaks
    setTimeout(restoreTitle, 3000);
    setTimeout(cleanup, 60000);
  };

  const images = Array.from(frameDoc.images || []);
  const pendingImages = images.filter((img) => !img.complete);
  if (pendingImages.length === 0) {
    setTimeout(triggerPrint, 50);
  } else {
    let remaining = pendingImages.length;
    const onImgDone = () => {
      remaining -= 1;
      if (remaining <= 0) {
        setTimeout(triggerPrint, 30);
      }
    };
    pendingImages.forEach((img) => {
      img.addEventListener('load', onImgDone, { once: true });
      img.addEventListener('error', onImgDone, { once: true });
    });
    // Guarantee print fires even if an image is slow or blocked
    setTimeout(triggerPrint, 500);
  }
}

/**
 * Print a single 80mm thermal receipt immediately and automatically save PDF to PC
 */
export function printSingleThermalReceipt(receipt: ThermalReceiptData) {
  if (typeof window === 'undefined') return;

  const receiptTitle =
    sanitizePrintTitle(`${receipt.studentName} - ${receipt.receiptNo || 'وصل حراري'}`) ||
    `وصل حراري - ${receipt.studentName}`;

  // Automatically save PDF copy on user's PC (Desktop/الوصولات/YYYY-MM-DD)
  const docHtml = buildThermalReceiptDocumentHtml(receipt, receiptTitle);
  saveReceiptPdfToServer({
    html: docHtml,
    filename: `وصل_${receipt.studentName}_${receipt.groupId}_${receipt.receiptNo || 'REC'}`,
    folderDate: receipt.date ? receipt.date.replace(/[\/\\]/g, '-') : undefined,
  });

  printHtmlSafely(docHtml, receiptTitle);
}

/**
 * Print batch of thermal receipts sequentially with page-breaks and save PDFs to PC
 */
export function printBatchThermalReceipts(receipts: ThermalReceiptData[]) {
  if (typeof window === 'undefined' || receipts.length === 0) return;

  const batchTitle = sanitizePrintTitle(`وصولات مؤجلة (${receipts.length})`);

  // Automatically save each receipt in the batch as an individual PDF on PC
  const batchSaveItems = receipts.map((r) => {
    const rTitle =
      sanitizePrintTitle(`${r.studentName} - ${r.receiptNo || 'وصل حراري'}`) ||
      `وصل حراري - ${r.studentName}`;
    return {
      html: buildThermalReceiptDocumentHtml(r, rTitle),
      filename: `وصل_${r.studentName}_${r.groupId}_${r.receiptNo || 'REC'}`,
      folderDate: r.date ? r.date.replace(/[\/\\]/g, '-') : undefined,
    };
  });
  saveBatchReceiptsPdfToServer(batchSaveItems);

  const batchDocHtml = buildThermalBatchDocumentHtml(receipts, batchTitle);
  printHtmlSafely(batchDocHtml, batchTitle);
}

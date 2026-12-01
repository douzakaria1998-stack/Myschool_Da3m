// Thermal 80mm Receipt Printing Utilities for Da3m Center
import { sanitizePrintTitle } from './printTitleUtils';
import { saveReceiptPdfToServer, saveBatchReceiptsPdfToServer } from './receiptSaveUtils';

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
}

export function generateReceiptHtml(receipt: ThermalReceiptData): string {
  return `
    <div class="receipt-container">
      <div class="center" style="margin-bottom: 6px;">
        <img src="${typeof window !== 'undefined' ? window.location.origin : ''}/logo.svg" alt="شعار المؤسسة" style="height: 36px; max-width: 65mm; object-fit: contain; display: block; margin: 0 auto; filter: grayscale(100%);" />
      </div>
      <div class="center bold" style="font-size: 13px;">${receipt.centerName || 'مؤسسة دعم'}</div>
      <div class="center" style="font-size: 9px;">${receipt.cycle || 'الدورة الحالية'} | ${receipt.academicYear || ''}</div>
      <div class="divider"></div>
      <div class="center bold" style="font-size: 12px;">وصل تسديد المستحقات</div>
      <div class="flex-row" style="font-size: 10px;">
        <span>رقم: #${receipt.receiptNo}</span>
        <span>${receipt.date} ${receipt.time}</span>
      </div>
      <div class="divider"></div>
      <div class="flex-row">
        <span>الفوج: <strong>${receipt.groupId}</strong></span>
        <span>المادة: <strong>${receipt.subject}</strong></span>
      </div>
      <div>الأستاذ: <strong>${receipt.teacherName || '—'}</strong></div>
      ${receipt.sessionNumber ? `<div class="flex-row"><span>الحصة: <strong>الحصة ${receipt.sessionNumber}${receipt.totalSessions ? ` من ${receipt.totalSessions}` : ''}</strong></span>${receipt.sessionDate ? `<span style="font-size: 11px;">(${receipt.sessionDate})</span>` : ''}</div>` : ''}
      ${receipt.isCover ? `<div style="color: #b45309; font-weight: bold; font-size: 11px; margin-top: 2px;">★ حصة تعويض (الفوج الأصلي: ${receipt.originalGroup || '—'})</div>` : ''}
      <div class="divider"></div>
      <div class="flex-row">
        <span>التلميذ:</span>
        <span class="bold" style="font-size: 12px;">${receipt.studentName}</span>
      </div>
      ${receipt.studentPhone ? `<div class="flex-row" style="font-size: 10px;"><span>الهاتف:</span><span>${receipt.studentPhone}</span></div>` : ''}
      <div class="divider"></div>
      <div class="flex-row">
        <span>المبلغ المطلوب (الدورة):</span>
        <span>${receipt.totalFee.toLocaleString()} دج</span>
      </div>
      <div class="flex-row bold" style="font-size: 12px; color: #000;">
        <span>المبلغ المسدد الآن:</span>
        <span style="font-size: 13px;">${receipt.amount.toLocaleString()} دج</span>
      </div>
      <div class="flex-row" style="font-size: 11px;">
        <span>إجمالي المسدد:</span>
        <span>${receipt.totalPaid.toLocaleString()} دج</span>
      </div>
      <div class="divider"></div>
      <div class="flex-row bold" style="font-size: 12px;">
        <span>الوضعية:</span>
        <span>${receipt.balance < 0 ? `متبقي (دين): ${Math.abs(receipt.balance).toLocaleString()} دج` : 'مسدد بالكامل ✓'}</span>
      </div>
      <div class="barcode">*${receipt.receiptNo}*</div>
      <div class="center" style="font-size: 9px; line-height: 1.3;">
        شكراً لثقتكم بمؤسستنا - مع تمنياتنا بالتفوق والنجاح<br />
        يرجى الاحتفاظ بهذا الوصل
      </div>
      <div class="cut-line">✄ - - - - - - - - - - - - - - - - - - -</div>
    </div>
  `;
}

export function buildThermalReceiptDocumentHtml(receipt: ThermalReceiptData, title: string): string {
  const receiptHtml = generateReceiptHtml(receipt);
  return `
    <!DOCTYPE html>
    <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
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
          .bold { font-weight: 900; }
          .divider { width: 100%; border-top: 1.5px dashed #000; margin: 5px 0; }
          .flex-row { width: 100%; display: flex; justify-content: space-between; align-items: center; margin: 2px 0; font-size: 12px; }
          .barcode { font-family: monospace; letter-spacing: 2px; text-align: center; margin: 6px 0 2px; font-weight: bold; font-size: 12px; }
          .cut-line { text-align: center; font-size: 10px; font-weight: bold; color: #222; margin-top: 10px; }
        </style>
      </head>
      <body>
        ${receiptHtml}
      </body>
    </html>
  `;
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

  const originalParentTitle = typeof document !== 'undefined' ? document.title : '';
  if (typeof document !== 'undefined') {
    document.title = receiptTitle;
  }
  const restoreParentTitle = () => {
    if (typeof document !== 'undefined' && originalParentTitle) {
      document.title = originalParentTitle;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('afterprint', restoreParentTitle);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('afterprint', restoreParentTitle, { once: true });
    setTimeout(restoreParentTitle, 5000);
  }

  const printWindow = window.open('', '_blank', 'width=400,height=550');
  if (!printWindow) return;
  printWindow.document.title = receiptTitle;

  printWindow.document.write(`
    ${docHtml}
    <script>
      window.onload = function() {
        document.title = ${JSON.stringify(receiptTitle)};
        window.print();
        setTimeout(function() { window.close(); }, 600);
      };
    </script>
  `);
  printWindow.document.close();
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

  const originalParentTitle = typeof document !== 'undefined' ? document.title : '';
  if (typeof document !== 'undefined') {
    document.title = batchTitle;
  }
  const restoreParentTitle = () => {
    if (typeof document !== 'undefined' && originalParentTitle) {
      document.title = originalParentTitle;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('afterprint', restoreParentTitle);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('afterprint', restoreParentTitle, { once: true });
    setTimeout(restoreParentTitle, 5000);
  }

  const printWindow = window.open('', '_blank', 'width=400,height=600');
  if (!printWindow) return;
  printWindow.document.title = batchTitle;

  const bodyHtml = receipts
    .map((r, idx) => `
      <div style="${idx > 0 ? 'page-break-before: always; break-before: page; margin-top: 20px;' : ''}">
        ${generateReceiptHtml(r)}
      </div>
    `)
    .join('');

  printWindow.document.write(`
    <!DOCTYPE html>
    <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8" />
        <title>${batchTitle}</title>
        <style>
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
          .center { text-align: center; }
          .bold { font-weight: 900; }
          .divider { width: 100%; border-top: 1.5px dashed #000; margin: 5px 0; }
          .flex-row { width: 100%; display: flex; justify-content: space-between; align-items: center; margin: 2px 0; font-size: 12px; }
          .barcode { font-family: monospace; letter-spacing: 2px; text-align: center; margin: 6px 0 2px; font-weight: bold; font-size: 12px; }
          .cut-line { text-align: center; font-size: 10px; font-weight: bold; color: #222; margin-top: 10px; }
        </style>
      </head>
      <body>
        ${bodyHtml}
        <script>
          window.onload = function() {
            document.title = ${JSON.stringify(batchTitle)};
            window.print();
            setTimeout(function() { window.close(); }, 600);
          };
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
}

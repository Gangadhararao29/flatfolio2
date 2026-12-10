import { Injectable } from '@angular/core';
import type { jsPDF } from 'jspdf';
import type { UserOptions } from 'jspdf-autotable';
import { buildBillPdfModel } from './bill-pdf-data';
import { BillPdfModel } from './bill-pdf.model';
import { BILL_PDF_LAYOUT, formatPdfAmount } from './bill-pdf-layout';
import { Apartment, MonthlyBill } from '../../models/models';

export type BillPdfShareResult = 'shared' | 'downloaded' | 'cancelled';

@Injectable({ providedIn: 'root' })
export class BillPdfService {
  async generateBlob(apartment: Apartment, bill: MonthlyBill): Promise<Blob> {
    const [{ jsPDF }, { autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);
    const model = buildBillPdfModel(apartment, bill);
    const doc = new jsPDF({
      orientation: BILL_PDF_LAYOUT.orientation,
      unit: BILL_PDF_LAYOUT.unit,
      format: BILL_PDF_LAYOUT.pageFormat,
    });
    doc.setProperties({
      title: model.documentTitle,
      subject: 'Monthly apartment maintenance bill',
      author: model.apartmentName,
      creator: 'Flatfolio',
    });

    await this.loadRupeeFont(doc);
    this.renderPdf(doc, autoTable, model);
    return doc.output('blob');
  }

  async sharePdf(apartment: Apartment, bill: MonthlyBill): Promise<BillPdfShareResult> {
    const blob = await this.generateBlob(apartment, bill);
    const model = buildBillPdfModel(apartment, bill);
    const file = new File([blob], model.filename, { type: 'application/pdf' });

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const canShareFile =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
      if (canShareFile) {
        try {
          await navigator.share({
            title: model.documentTitle,
            text: `${model.apartmentName} — ${model.billingMonth} maintenance bill`,
            files: [file],
          });
          return 'shared';
        } catch (error) {
          if (this.isAbortError(error)) {
            return 'cancelled';
          }
        }
      }
    }

    this.downloadBlob(blob, model.filename);
    return 'downloaded';
  }

  private renderPdf(
    doc: jsPDF,
    autoTable: (doc: jsPDF, options: UserOptions) => void,
    model: BillPdfModel,
  ): void {
    const { margin, textColor, primaryColor, borderColor, alternateFillColor } = BILL_PDF_LAYOUT;
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const right = pageWidth - margin;
    const contentWidth = right - margin;
    const bottom = pageHeight - 14;
    const amount = (cents: number) => formatPdfAmount(cents);
    const tableEnd = () =>
      (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

    // Header
    doc.setFillColor(...primaryColor);
    doc.rect(0, 0, pageWidth, 3, 'F');
    doc.setTextColor(...textColor);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text(model.apartmentName, margin, 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if (model.apartmentLocation) {
      doc.text(model.apartmentLocation, margin, 21);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`Maintenance Bill - ${model.waterSummary.currentMonth}`, right, 15, {
      align: 'right',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Generated on ${model.exportDate}`, right, 21, { align: 'right' });

    // Total banner
    doc.setFillColor(...alternateFillColor);
    doc.roundedRect(margin, 26, contentWidth, 14, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(`Total maintenance (${model.flatRows.length} flats)`, margin + 4, 34.5);
    this.drawRupeeAmount(
      doc,
      amount(model.footerTotals.maintenanceCents),
      right - 4,
      35,
      14,
      'bold',
    );

    const heading = (title: string, y: number, needed = 30): number => {
      if (y + needed > bottom) {
        doc.addPage();
        y = margin + 4;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(...primaryColor);
      doc.text(title, margin, y);
      doc.setTextColor(...textColor);
      return y + 3;
    };

    const baseTable: UserOptions = {
      margin: { left: margin, right: margin, top: margin, bottom: 14 },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: 1.6,
        textColor,
        lineColor: borderColor,
        lineWidth: 0.2,
        valign: 'middle',
      },
      headStyles: { fillColor: primaryColor, textColor: [255, 255, 255], fontStyle: 'bold' },
      footStyles: { fillColor: [220, 234, 226], textColor, fontStyle: 'bold' },
      showFoot: 'lastPage',
      rowPageBreak: 'avoid',
    };

    // Expenses, grouped
    const expenseBody: NonNullable<UserOptions['body']> = [];
    for (const group of model.expenseGroupTotals) {
      const rows = model.expenseRows.filter(
        (row) => row.groupId === group.id && row.amountCents !== 0,
      );
      if (rows.length === 0) {
        continue;
      }
      const groupStyle = { fontStyle: 'bold' as const, fillColor: alternateFillColor };
      expenseBody.push([
        { content: group.label, styles: groupStyle },
        { content: amount(group.amountCents), styles: { ...groupStyle, halign: 'right' as const } },
      ]);
      for (const row of rows) {
        const details = model.quantityRateRows
          .filter((item) => !row.isCustomColumn && item.categoryLabel === row.categoryLabel)
          .map(
            (item) =>
              `    ${item.quantity} x ${amount(item.unitCostCents)} = ${amount(item.totalCents)}`,
          );
        expenseBody.push([
          [`  ${row.categoryLabel}`, ...details].join('\n'),
          { content: amount(row.amountCents), styles: { halign: 'right' as const } },
        ]);
      }
    }
    const expenseTotal = model.expenseGroupTotals.reduce(
      (total, group) => total + group.amountCents,
      0,
    );
    const roundOff = model.footerTotals.maintenanceCents - expenseTotal;
    const foot = [['Total expenses', amount(expenseTotal)]];
    if (roundOff !== 0) {
      foot.push(
        ['Round-off', amount(roundOff)],
        ['Total maintenance', amount(model.footerTotals.maintenanceCents)],
      );
    }
    let y = heading('Expense details (amounts in Rs.)', 49);
    autoTable(doc, {
      ...baseTable,
      startY: y,
      head: [['Item', 'Amount']],
      body: expenseBody,
      foot,
      columnStyles: { 1: { cellWidth: 40 } },
      didParseCell: ({ cell, column, section }) => {
        if (section !== 'body' && column.index === 1) {
          cell.styles.halign = 'right';
        }
      },
    });
    y = tableEnd() + 8;

    // Water meter summary
    y = heading('Water meter summary', y, 24);
    autoTable(doc, {
      ...baseTable,
      startY: y,
      head: [
        [
          `${model.waterSummary.previousMonth || 'Previous'} reading`,
          `${model.waterSummary.currentMonth} reading`,
          `Consumed (${model.waterSummary.unitLabel})`,
        ],
      ],
      body: [
        [
          model.waterSummary.totalPreviousReading.toFixed(2),
          model.waterSummary.totalCurrentReading.toFixed(2),
          model.waterSummary.totalConsumption.toFixed(2),
        ],
      ],
      styles: { ...baseTable.styles, halign: 'center' },
    });
    const rate = model.waterSummary.effectiveUnitRateCents;
    y = tableEnd() + 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const waterNote =
      rate === null
        ? ''
        : `Water rate: Rs. ${amount(model.waterSummary.totalChargesCents)} / ${model.waterSummary.totalConsumption.toFixed(2)} ${model.waterSummary.unitLabel} = Rs. ${amount(rate)} per unit.  `;
    const commonNote = `Common share: Rs. ${amount(model.commonExpenseTotalCents)} / ${model.flatRows.length} flats = Rs. ${amount(model.exactCommonAverageCents)}.`;
    const notes = doc.splitTextToSize(
      `${waterNote}${commonNote} Each flat total is rounded up to the next rupee.`,
      contentWidth,
    ) as string[];
    doc.text(notes, margin, y);
    y += notes.length * 3.5 + 6;

    // Flat-wise charges
    const extraColumns = model.additionalColumns.filter((column) =>
      Object.values(column.amountsCents).some((cents) => cents !== 0),
    );
    const flatColumnCount = 7 + extraColumns.length;
    y = heading('Flat-wise maintenance (amounts in Rs.)', y);
    autoTable(doc, {
      ...baseTable,
      startY: y,
      head: [
        [
          'Flat',
          'Previous',
          'Current',
          'Units used',
          'Water',
          'Common',
          ...extraColumns.map((column) => column.label),
          'Total payable',
        ],
      ],
      body: model.flatRows.map((flat) => [
        flat.flatNumber,
        flat.previousReading.toFixed(2),
        flat.currentReading.toFixed(2),
        flat.consumption.toFixed(2),
        amount(flat.waterChargesCents),
        amount(flat.commonChargesCents),
        ...extraColumns.map((column) => amount(column.amountsCents[flat.flatId] ?? 0)),
        amount(flat.displayedMaintenanceCents),
      ]),
      foot: [
        [
          'Total',
          '',
          '',
          model.flatRows.reduce((total, flat) => total + flat.consumption, 0).toFixed(2),
          amount(model.footerTotals.waterChargesCents),
          amount(model.footerTotals.commonChargesCents),
          ...extraColumns.map((column) =>
            amount(Object.values(column.amountsCents).reduce((total, cents) => total + cents, 0)),
          ),
          amount(model.footerTotals.maintenanceCents),
        ],
      ],
      didParseCell: ({ cell, column, section }) => {
        cell.styles.halign = column.index === 0 ? 'center' : 'right';
        if (section === 'body' && column.index === flatColumnCount - 1) {
          cell.styles.fontStyle = 'bold';
          cell.styles.fontSize = 10;
        }
      },
    });

    y = tableEnd() + 9;

    if (model.comment) {
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      const lines = doc.splitTextToSize(model.comment, contentWidth) as string[];
      y = heading('Comments', y, 12) + 2;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      for (const line of lines) {
        if (y > bottom) {
          doc.addPage();
          y = margin + 4;
        }
        doc.text(line, margin, y);
        y += 4.2;
      }
    }

    const pageCount = doc.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(BILL_PDF_LAYOUT.footerFontSize);
      doc.setTextColor(...textColor);
      doc.text(`Page ${page} of ${pageCount}`, right, pageHeight - 6, { align: 'right' });
    }
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
  }

  private async loadRupeeFont(doc: jsPDF): Promise<void> {
    const fontUrl = new URL('fonts/NotoSansRupee.ttf', document.baseURI);
    const response = await fetch(fontUrl);
    if (!response.ok) {
      throw new Error(`Could not load the PDF currency font (${response.status}).`);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    doc.addFileToVFS('NotoSansRupee.ttf', btoa(binary));
    doc.addFont('NotoSansRupee.ttf', 'NotoSansRupee', 'normal');
  }

  private drawRupeeAmount(
    doc: jsPDF,
    amount: string,
    right: number,
    y: number,
    fontSize: number,
    fontStyle: 'normal' | 'bold',
  ): void {
    doc.setFont('helvetica', fontStyle);
    doc.setFontSize(fontSize);
    const amountWidth = doc.getTextWidth(amount);

    doc.setFont('NotoSansRupee', 'normal');
    const rupee = '\u20B9';
    const rupeeWidth = doc.getTextWidth(rupee);
    const gap = 0.6;
    const start = right - amountWidth - gap - rupeeWidth;

    doc.setFont('NotoSansRupee', 'normal');
    doc.text(rupee, start, y);
    doc.setFont('helvetica', fontStyle);
    doc.text(amount, start + rupeeWidth + gap, y);
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

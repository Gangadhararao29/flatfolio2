import { Injectable } from '@angular/core';
import type { jsPDF } from 'jspdf';
import type { UserOptions } from 'jspdf-autotable';
import { buildBillPdfModel } from './bill-pdf-data';
import { BillPdfModel } from './bill-pdf.model';
import {
  BILL_PDF_LAYOUT,
  formatPdfAmount,
} from './bill-pdf-layout';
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
        typeof navigator.canShare !== 'function'
        || navigator.canShare({ files: [file] });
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
    const margin = BILL_PDF_LAYOUT.margin;
    let y = margin;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(BILL_PDF_LAYOUT.headerFontSize);
    doc.setTextColor(...BILL_PDF_LAYOUT.textColor);
    doc.text(model.apartmentName, margin, y);
    y += 7;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if (model.apartmentLocation) {
      doc.text(model.apartmentLocation, margin, y);
      y += 5;
    }
    doc.text(`Billing month: ${model.billingMonth}`, margin, y);
    doc.text(`Export date: ${model.exportDate}`, 198 - margin, y, { align: 'right' });
    y += 7;

    doc.setDrawColor(...BILL_PDF_LAYOUT.borderColor);
    doc.line(margin, y, 210 - margin, y);
    y += 5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(BILL_PDF_LAYOUT.sectionFontSize);
    doc.text('Expense Summary', margin, y);
    y += 6;
    const primaryIds = ['common', 'water', 'others'];
    const primaryGroups = primaryIds
      .map((id) => model.expenseGroupTotals.find((group) => group.id === id))
      .filter((group): group is typeof model.expenseGroupTotals[number] => Boolean(group));
    const remainingGroups = model.expenseGroupTotals.filter(
      (group) => !primaryIds.includes(group.id),
    );
    const totalMaintenanceCents = model.flatRows.reduce(
      (total, flat) => total + flat.displayedMaintenanceCents,
      0,
    );
    const columnWidth = 186 / 4;
    const allGroupRows = [
      ...primaryGroups,
      ...remainingGroups,
    ];
    const drawExpenseGroup = (
      group: typeof model.expenseGroupTotals[number],
      x: number,
      top: number,
    ): number => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...BILL_PDF_LAYOUT.primaryColor);
      doc.text(group.label, x, top);
      doc.text('Amount', x + columnWidth - 2, top, { align: 'right' });

      const rows = model.expenseRows.filter((row) => row.groupId === group.id);
      let rowY = top + 5;
      doc.setFontSize(7);
      doc.setTextColor(...BILL_PDF_LAYOUT.textColor);
      for (const row of rows) {
        const labelLines = doc.splitTextToSize(
          row.categoryLabel,
          columnWidth * 0.66,
        ) as string[];
        doc.setFont('helvetica', 'normal');
        doc.text(labelLines, x, rowY);
        this.drawRupeeAmount(
          doc,
          formatPdfAmount(row.amountCents),
          x + columnWidth - 2,
          rowY,
          7,
          'normal',
        );
        rowY += Math.max(1, labelLines.length) * 4;

        if (group.id === 'water') {
          for (const rate of model.quantityRateRows.filter(
            (item) => item.categoryLabel === row.categoryLabel,
          )) {
            doc.setFontSize(6);
            const ratePrefix = `  ${rate.quantity} x `;
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6);
            doc.text(ratePrefix, x, rowY);
            this.drawRupeePrefix(
              doc,
              formatPdfAmount(rate.unitCostCents),
              x + doc.getTextWidth(ratePrefix) + 0.6,
              rowY,
              6,
              'normal',
            );
            this.drawRupeeAmount(
              doc,
              formatPdfAmount(rate.totalCents),
              x + columnWidth - 2,
              rowY,
              6,
              'normal',
            );
            rowY += 3;
          }
          doc.setFontSize(7);
        }
      }

      if (rows.length === 0) {
        doc.setFont('helvetica', 'normal');
        doc.text('—', x, rowY);
        rowY += 4;
      }
      doc.setDrawColor(...BILL_PDF_LAYOUT.borderColor);
      doc.line(x, rowY, x + columnWidth - 3, rowY);
      rowY += 4;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      this.drawRupeeAmount(
        doc,
        formatPdfAmount(group.amountCents),
        x + columnWidth - 2,
        rowY,
        8,
        'bold',
      );
      return rowY - top + 3;
    };

    let expenseRowY = y;
    for (let index = 0; index < allGroupRows.length; index += 3) {
      const rowGroups = allGroupRows.slice(index, index + 3);
      let rowHeight = 0;
      rowGroups.forEach((group, columnIndex) => {
        rowHeight = Math.max(
          rowHeight,
          drawExpenseGroup(group, margin + columnIndex * columnWidth, expenseRowY),
        );
      });

      expenseRowY += rowHeight + 4;
    }
    doc.setFillColor(...BILL_PDF_LAYOUT.alternateFillColor);
    doc.rect(margin, expenseRowY, 186, 9, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...BILL_PDF_LAYOUT.textColor);
    doc.text('Total maintenance', margin + 3, expenseRowY + 6);
    this.drawRupeeAmount(
      doc,
      formatPdfAmount(totalMaintenanceCents),
      margin + 183,
      expenseRowY + 6,
      9,
      'bold',
    );
    y = expenseRowY + 13;

    const summaryTop = y;
    const halfWidth = 93;
    const summaryGap = 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(BILL_PDF_LAYOUT.sectionFontSize);
    doc.text('Per-flat calculations', margin, y);
    doc.text('Water meter readings', margin + halfWidth + summaryGap, y);
    y += 6;
    const leftX = margin;
    const rightX = margin + halfWidth + summaryGap;
    const metricsTop = y;
    const metricColWidth = halfWidth / 3;
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.text('Group', leftX, metricsTop);
    doc.text('Calculation', leftX + metricColWidth, metricsTop);
    doc.text('Amount / each', leftX + halfWidth - 2, metricsTop, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text('Common', leftX, metricsTop + 8);
    const commonCalculation = doc.splitTextToSize(
      `${formatPdfAmount(model.commonExpenseTotalCents)} / ${model.flatRows.length}`,
      metricColWidth - 2,
    ) as string[];
    doc.text(
      commonCalculation,
      leftX + metricColWidth,
      metricsTop + 8,
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    this.drawRupeeAmount(
      doc,
      formatPdfAmount(model.exactCommonAverageCents, 2),
      leftX + halfWidth - 2,
      metricsTop + 8,
      7,
      'bold',
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    const waterCalculation = doc.splitTextToSize(
      `${formatPdfAmount(model.waterSummary.totalChargesCents)} / ${model.waterSummary.totalConsumption.toFixed(2)}`,
      metricColWidth - 2,
    ) as string[];
    doc.text('Water', leftX, metricsTop + 18);
    doc.text(
      waterCalculation,
      leftX + metricColWidth,
      metricsTop + 18,
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    if (model.waterSummary.effectiveUnitRateCents === null) {
      doc.text('—', leftX + halfWidth - 2, metricsTop + 18, { align: 'right' });
    } else {
      this.drawRupeeAmount(
        doc,
        formatPdfAmount(model.waterSummary.effectiveUnitRateCents),
        leftX + halfWidth - 2,
        metricsTop + 18,
        7,
        'bold',
      );
    }

    const readingsColumns = [
      { label: model.waterSummary.previousMonth || 'Previous', value: model.waterSummary.totalPreviousReading },
      { label: model.waterSummary.currentMonth, value: model.waterSummary.totalCurrentReading },
      { label: 'Consumed', value: model.waterSummary.totalConsumption },
    ];
    const readingColWidth = halfWidth / 3;
    readingsColumns.forEach((column, index) => {
      const x = rightX + readingColWidth * index;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text(column.label, x, metricsTop);
      doc.setFont('helvetica', 'normal');
      doc.text(column.value.toFixed(2), x, metricsTop + 6);
    });

    let rightBottom = metricsTop + 12;
    if (model.comment) {
      const commentsTop = metricsTop + 17;
      const commentLines = doc.splitTextToSize(model.comment, halfWidth) as string[];
      doc.setDrawColor(...BILL_PDF_LAYOUT.borderColor);
      doc.line(rightX, commentsTop - 3, rightX + halfWidth, commentsTop - 3);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...BILL_PDF_LAYOUT.textColor);
      doc.text('Comments', rightX, commentsTop);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.text(commentLines, rightX, commentsTop + 5);
      rightBottom = commentsTop + 5 + commentLines.length * 3.5;
    }

    y = Math.max(summaryTop + 6 + 28, rightBottom) + 7;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(BILL_PDF_LAYOUT.sectionFontSize);
    doc.text('Flat-wise Maintenance', margin, y);
    y += 6;

    const head = [
      'Sl.',
      'Flat',
      'Prev.',
      'Current',
      'Diff.',
      'Water rate',
      'Water',
      'Common',
      ...model.additionalColumns.map((column) => column.label),
      'Total',
    ];
    const body = model.flatRows.map((flat) => [
      String(flat.serial),
      flat.flatNumber,
      flat.previousReading.toFixed(2),
      flat.currentReading.toFixed(2),
      flat.consumption.toFixed(2),
      flat.waterUnitRateCents === null
        ? '—'
        : formatPdfAmount(flat.waterUnitRateCents),
      formatPdfAmount(flat.waterChargesCents),
      formatPdfAmount(flat.commonChargesCents),
      ...model.additionalColumns.map((column) =>
        formatPdfAmount(column.amountsCents[flat.flatId] ?? 0),
      ),
      formatPdfAmount(flat.displayedMaintenanceCents),
    ]);
    const foot = [
      '',
      'Total',
      '',
      '',
      '',
      '',
      formatPdfAmount(model.footerTotals.waterChargesCents),
      formatPdfAmount(model.footerTotals.commonChargesCents),
      ...model.additionalColumns.map((column) => {
        const cents = model.flatRows.reduce(
          (total, flat) => total + (column.amountsCents[flat.flatId] ?? 0),
          0,
        );
        return formatPdfAmount(cents);
      }),
      formatPdfAmount(model.footerTotals.maintenanceCents),
    ];

    const moneyColumnIndices = new Set<number>([
      5,
      6,
      7,
      ...model.additionalColumns.map((_, index) => 8 + index),
      8 + model.additionalColumns.length,
    ]);
    const moneyColumnStyles = Object.fromEntries(
      [...moneyColumnIndices].map((index) => [index, { halign: 'right' as const }]),
    );

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [head],
      body,
      foot: [foot],
      theme: 'grid',
      styles: {
        fontSize: 6,
        cellPadding: 1.5,
        textColor: BILL_PDF_LAYOUT.textColor,
        lineColor: BILL_PDF_LAYOUT.borderColor,
        overflow: 'linebreak',
        halign: 'left',
      },
      headStyles: {
        fillColor: BILL_PDF_LAYOUT.headerFillColor,
        textColor: [255, 255, 255],
        halign: 'center',
      },
      alternateRowStyles: { fillColor: BILL_PDF_LAYOUT.alternateFillColor },
      footStyles: { fillColor: [230, 239, 233], fontStyle: 'bold' },
      columnStyles: {
        ...moneyColumnStyles,
        0: { halign: 'center', cellWidth: 8 },
        1: { halign: 'center', cellWidth: 13 },
      },
      didDrawCell: ({ cell, column, section }) => {
        if (section === 'head' || !moneyColumnIndices.has(column.index)) {
          return;
        }
        const amount = cell.text.join('');
        if (!amount || amount === '—') {
          return;
        }
        const textY = cell.getTextPos().y;
        const right = cell.x + cell.width - cell.padding('right');
        const fontStyle = cell.styles.fontStyle.includes('bold') ? 'bold' : 'normal';
        this.drawRupeeAmount(
          doc,
          amount,
          right,
          textY,
          cell.styles.fontSize,
          fontStyle,
        );
      },
      showHead: 'everyPage',
      showFoot: 'lastPage',
    });

    const pageCount = doc.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(BILL_PDF_LAYOUT.footerFontSize);
      doc.setTextColor(...BILL_PDF_LAYOUT.textColor);
      doc.text(
        `Page ${page} of ${pageCount}`,
        210 - margin,
        292,
        { align: 'right' },
      );
    }
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof Error
      && error.name === 'AbortError';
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

  private drawRupeePrefix(
    doc: jsPDF,
    amount: string,
    x: number,
    y: number,
    fontSize: number,
    fontStyle: 'normal' | 'bold',
  ): void {
    doc.setFont('NotoSansRupee', 'normal');
    doc.setFontSize(fontSize);
    const rupeeWidth = doc.getTextWidth('\u20B9');
    doc.text('\u20B9', x, y);
    doc.setFont('helvetica', fontStyle);
    doc.setFontSize(fontSize);
    doc.text(amount, x + rupeeWidth + 0.6, y);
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

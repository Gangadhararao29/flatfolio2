import { Injectable } from '@angular/core';
import type { jsPDF, jsPDFOptions } from 'jspdf';
import type { UserOptions } from 'jspdf-autotable';
import { buildBillPdfModel } from './bill-pdf-data';
import { BILL_PDF_LAYOUT, formatPdfAmount, formatPdfReading } from './bill-pdf-layout';
import { BillPdfModel } from './bill-pdf.model';
import { Apartment, MonthlyBill } from '../../models/models';

export type BillPdfShareResult = 'shared' | 'downloaded' | 'cancelled';

/**
 * 'desktop' = A4 portrait, paginated, tables (best for print / large screens)
 * 'mobile'  = narrow single continuous page, stacked cards, larger type
 * 'auto'    = mobile on phone-sized viewports, desktop otherwise
 */
export type BillPdfLayoutMode = 'desktop' | 'mobile' | 'auto';

export interface BillPdfOptions {
  layout?: BillPdfLayoutMode;
}

type AutoTableFn = (doc: jsPDF, options: UserOptions) => void;
type RgbColor = [number, number, number];
type JsPdfConstructor = typeof import('jspdf').jsPDF;

/** Mobile page geometry in mm. ~120mm wide keeps tables crisp and legible on phone screens. */
const MOBILE_PDF = {
  pageWidth: 120,
  margin: 5,
  minHeight: 150,
  /** Tall scratch page used to measure content height before the real render. */
  measureHeight: 4800,
  maxHeight: 5000,
  phoneMaxViewportWidth: 768,
};

@Injectable({ providedIn: 'root' })
export class BillPdfService {
  private rupeeFontBase64?: string;

  async generateBlob(
    apartment: Apartment,
    bill: MonthlyBill,
    options: BillPdfOptions = {},
  ): Promise<Blob> {
    const { blob } = await this.buildPdfOutput(apartment, bill, options);
    return blob;
  }

  async sharePdf(
    apartment: Apartment,
    bill: MonthlyBill,
    options: BillPdfOptions = {},
  ): Promise<BillPdfShareResult> {
    const { blob, model } = await this.buildPdfOutput(apartment, bill, options);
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

  private async buildPdfOutput(
    apartment: Apartment,
    bill: MonthlyBill,
    options: BillPdfOptions = {},
  ): Promise<{ blob: Blob; model: BillPdfModel }> {
    const [{ jsPDF }, { autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);
    const model = buildBillPdfModel(apartment, bill, new Date(), this.resolveAppOrigin());
    const rupeeFont = await this.getRupeeFontBase64();
    let doc: jsPDF;

    if (this.resolveLayout(options.layout) === 'mobile') {
      // Pass 1: render on a very tall scratch page just to measure the content height.
      const scratch = this.createDoc(jsPDF, model, rupeeFont, {
        orientation: 'portrait',
        unit: 'mm',
        format: [MOBILE_PDF.pageWidth, MOBILE_PDF.measureHeight],
      });
      const contentHeight = this.renderMobilePdf(scratch, autoTable, model);
      const shouldPaginate = contentHeight > MOBILE_PDF.maxHeight;
      const pageHeight = shouldPaginate
        ? 210
        : Math.max(MOBILE_PDF.minHeight, Math.ceil(contentHeight));
      // Pass 2: render on a page sized to fit content (or paginated safely if extremely tall).
      doc = this.createDoc(jsPDF, model, rupeeFont, {
        orientation: 'portrait',
        unit: 'mm',
        format: [MOBILE_PDF.pageWidth, pageHeight],
      });
      this.renderMobilePdf(doc, autoTable, model, shouldPaginate);
    } else {
      doc = this.createDoc(jsPDF, model, rupeeFont, {
        orientation: BILL_PDF_LAYOUT.orientation,
        unit: BILL_PDF_LAYOUT.unit,
        format: BILL_PDF_LAYOUT.pageFormat,
      });
      this.renderPdf(doc, autoTable, model);
    }

    return { blob: doc.output('blob'), model };
  }

  private createDoc(
    jsPDF: JsPdfConstructor,
    model: BillPdfModel,
    rupeeFontBase64: string,
    options: jsPDFOptions,
  ): jsPDF {
    const doc = new jsPDF(options);
    doc.setProperties({
      title: model.documentTitle,
      subject: 'Monthly apartment maintenance bill',
      author: model.apartmentName,
      creator: 'Flatfolio',
    });
    doc.addFileToVFS('NotoSansRupee.ttf', rupeeFontBase64);
    doc.addFont('NotoSansRupee.ttf', 'NotoSansRupee', 'normal');
    return doc;
  }

  private resolveLayout(mode: BillPdfLayoutMode = 'auto'): 'desktop' | 'mobile' {
    if (mode !== 'auto') {
      return mode;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia(`(max-width: ${MOBILE_PDF.phoneMaxViewportWidth}px)`).matches
        ? 'mobile'
        : 'desktop';
    }
    return 'desktop';
  }

  private resolveAppOrigin(): string {
    if (typeof window !== 'undefined' && window.location?.origin) {
      const { protocol, hostname, origin } = window.location;
      const isLocal = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
      if ((protocol === 'https:' || protocol === 'http:') && !isLocal) {
        return origin;
      }
    }
    return BILL_PDF_LAYOUT.appUrl;
  }

  private renderPdf(doc: jsPDF, autoTable: AutoTableFn, model: BillPdfModel): void {
    const {
      margin,
      textColor,
      brandInkColor,
      mutedColor,
      primaryColor,
      primaryDarkColor,
      borderColor,
      alternateFillColor,
      subtleRowFillColor,
      totalHighlightFillColor,
    } = BILL_PDF_LAYOUT;
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const right = pageWidth - margin;
    const contentWidth = right - margin;
    const footerReserve = 18;
    const bottom = pageHeight - footerReserve;
    const amount = (cents: number, fractionDigits?: number) => formatPdfAmount(cents, fractionDigits);
    const tableEnd = () =>
      (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

    let y = this.drawDocumentHeader(doc, model, margin, right, contentWidth);
    y = this.drawSummaryCards(doc, model, margin, right, contentWidth, y);

    const heading = (title: string, currentY: number, rightLabel = '', needed = 28): number => {
      if (currentY + needed > bottom) {
        doc.addPage();
        currentY = margin + 4;
      }
      doc.setFillColor(...primaryColor);
      doc.roundedRect(margin, currentY - 3.3, 1.2, 4.1, 0.5, 0.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(...brandInkColor);
      doc.text(title, margin + 3, currentY);
      if (rightLabel) {
        this.drawTextWithRupee(
          doc,
          rightLabel,
          right,
          currentY,
          7.5,
          'normal',
          mutedColor,
          'right',
        );
      }
      doc.setTextColor(...textColor);
      return currentY + 2.8;
    };

    const baseTable: UserOptions = {
      margin: { left: margin, right: margin, top: margin, bottom: footerReserve },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.3,
        cellPadding: 1.6,
        textColor,
        lineColor: borderColor,
        lineWidth: 0.2,
        valign: 'middle',
      },
      headStyles: {
        fillColor: primaryColor,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        cellPadding: 1.8,
      },
      footStyles: {
        fillColor: [223, 236, 228],
        textColor: brandInkColor,
        fontStyle: 'bold',
        cellPadding: 1.8,
      },
      showHead: 'everyPage',
      showFoot: 'lastPage',
      rowPageBreak: 'avoid',
    };

    // Section 1: Expense details
    this.renderExpenseTable(
      doc,
      autoTable,
      model,
      baseTable,
      heading('Expense details', y, 'Amounts in ₹'),
      amount,
    );
    y = tableEnd() + 7;

    // Section 2: Water meter & rate summary (when applicable)
    const hasMeterReadings =
      model.waterSummary.totalPreviousReading > 0 ||
      model.waterSummary.totalCurrentReading > 0 ||
      model.flatRows.some((flat) => flat.previousReading > 0 || flat.currentReading > 0);
    const hasWaterUsage =
      model.waterSummary.totalConsumption > 0 || model.waterSummary.totalChargesCents > 0;

    if (hasMeterReadings || hasWaterUsage) {
      y = heading(hasMeterReadings ? 'Water meter summary' : 'Water usage summary', y, '', 24);
      const rate = model.waterSummary.effectiveUnitRateCents;
      const rateText = rate === null ? '—' : `₹${amount(rate)} / ${model.waterSummary.unitLabel}`;
      const waterCurrencyTexts = new Map<string, string>();
      const waterChargeColumn = hasMeterReadings ? 3 : 1;
      const waterRateColumn = hasMeterReadings ? 4 : 2;
      const waterHead = hasMeterReadings
        ? [
            [
              `${model.waterSummary.previousMonth || 'Previous'} reading`,
              `${model.waterSummary.currentMonth} reading`,
              `Consumed (${model.waterSummary.unitLabel})`,
              'Water charges',
              'Unit rate',
            ],
          ]
        : [[`Consumed (${model.waterSummary.unitLabel})`, 'Water charges', 'Unit rate']];
      const waterBody = hasMeterReadings
        ? [
            [
              formatPdfReading(model.waterSummary.totalPreviousReading),
              formatPdfReading(model.waterSummary.totalCurrentReading),
              formatPdfReading(model.waterSummary.totalConsumption),
              `₹${amount(model.waterSummary.totalChargesCents)}`,
              rateText,
            ],
          ]
        : [
            [
              formatPdfReading(model.waterSummary.totalConsumption),
              `₹${amount(model.waterSummary.totalChargesCents)}`,
              rateText,
            ],
          ];

      autoTable(doc, {
        ...baseTable,
        startY: y,
        head: waterHead,
        body: waterBody,
        styles: { ...baseTable.styles, halign: 'center' },
        didParseCell: ({ cell, column, row, section }) => {
          if (
            section === 'body' &&
            (column.index === waterChargeColumn ||
              (column.index === waterRateColumn && rate !== null))
          ) {
            const text = cell.text.join('\n');
            waterCurrencyTexts.set(`${row.index}:${column.index}`, text);
            cell.text = [''];
          }
        },
        didDrawCell: ({ cell, column, row, section }) => {
          if (section !== 'body') {
            return;
          }
          const text = waterCurrencyTexts.get(`${row.index}:${column.index}`);
          if (text) {
            this.drawTextWithRupee(
              doc,
              text,
              cell.x + cell.width / 2,
              cell.y + cell.height / 2 + cell.styles.fontSize * 0.3528 * 0.35,
              cell.styles.fontSize,
              'normal',
              textColor,
              'center',
            );
          }
        },
      });
      y = tableEnd() + 3.5;
    }

    // Calculation notes box
    y = this.drawCalculationNotes(doc, model, margin, contentWidth, y, bottom, amount);

    // Section 3: Flat-wise maintenance
    const extraColumns = model.additionalColumns.filter((column) =>
      Object.values(column.amountsCents).some((cents) => cents !== 0),
    );
    const showWaterColumn =
      hasMeterReadings || hasWaterUsage || model.footerTotals.waterChargesCents > 0;
    const showCommonColumn =
      model.commonExpenseTotalCents > 0 || model.footerTotals.commonChargesCents > 0;

    const flatHead: string[] = ['Flat'];
    if (hasMeterReadings) {
      flatHead.push('Previous', 'Current', `Used (${model.waterSummary.unitLabel})`);
    } else if (hasWaterUsage) {
      flatHead.push(`Used (${model.waterSummary.unitLabel})`);
    }
    if (showWaterColumn) {
      flatHead.push('Water');
    }
    if (showCommonColumn) {
      flatHead.push('Common');
    }
    for (const column of extraColumns) {
      flatHead.push(column.label);
    }
    const totalColumnIndex = flatHead.length;
    flatHead.push('Total payable');

    const totalConsumption = model.flatRows.reduce((total, flat) => total + flat.consumption, 0);
    const flatBody = model.flatRows.map((flat) => {
      const row: string[] = [flat.flatNumber];
      if (hasMeterReadings) {
        row.push(
          formatPdfReading(flat.previousReading),
          formatPdfReading(flat.currentReading),
          formatPdfReading(flat.consumption),
        );
      } else if (hasWaterUsage) {
        row.push(formatPdfReading(flat.consumption));
      }
      if (showWaterColumn) {
        row.push(amount(flat.waterChargesCents));
      }
      if (showCommonColumn) {
        row.push(amount(flat.commonChargesCents));
      }
      for (const column of extraColumns) {
        row.push(amount(column.amountsCents[flat.flatId] ?? 0));
      }
      row.push(amount(flat.displayedMaintenanceCents, 0));
      return row;
    });

    const flatFoot: string[] = ['Total'];
    if (hasMeterReadings) {
      flatFoot.push('', '', formatPdfReading(totalConsumption));
    } else if (hasWaterUsage) {
      flatFoot.push(formatPdfReading(totalConsumption));
    }
    if (showWaterColumn) {
      flatFoot.push(amount(model.footerTotals.waterChargesCents));
    }
    if (showCommonColumn) {
      flatFoot.push(amount(model.footerTotals.commonChargesCents));
    }
    for (const column of extraColumns) {
      const colSum = Object.values(column.amountsCents).reduce((total, cents) => total + cents, 0);
      flatFoot.push(amount(colSum));
    }
    flatFoot.push(amount(model.footerTotals.maintenanceCents, 0));

    const denseTable = flatHead.length >= 11;
    const compactTable = flatHead.length >= 9;
    const tableFontSize = denseTable ? 6.8 : compactTable ? 7.4 : 8.2;
    const totalFontSize = denseTable ? 7.8 : compactTable ? 8.6 : 9.4;
    const tablePadding = denseTable ? 1.05 : compactTable ? 1.25 : 1.55;
    y = heading('Flat-wise maintenance', y, 'Amounts in ₹', 32);
    autoTable(doc, {
      ...baseTable,
      startY: y,
      styles: {
        ...baseTable.styles,
        fontSize: tableFontSize,
        cellPadding: tablePadding,
      },
      headStyles: {
        ...baseTable.headStyles,
        fontSize: tableFontSize,
      },
      alternateRowStyles: { fillColor: subtleRowFillColor },
      head: [flatHead],
      body: flatBody,
      foot: [flatFoot],
      didParseCell: ({ cell, column, section }) => {
        cell.styles.halign = column.index === 0 ? 'center' : 'right';

        if (section === 'body') {
          if (column.index === 0) {
            cell.styles.fontStyle = 'bold';
            cell.styles.textColor = brandInkColor;
          }
          if (column.index === totalColumnIndex) {
            cell.styles.fontStyle = 'bold';
            cell.styles.fontSize = totalFontSize;
            cell.styles.textColor = primaryDarkColor;
            cell.styles.fillColor = totalHighlightFillColor;
          }
        } else if (section === 'foot' && column.index === totalColumnIndex) {
          cell.styles.fontSize = totalFontSize;
          cell.styles.textColor = primaryDarkColor;
          cell.styles.fillColor = [215, 232, 222];
        }
      },
    });

    y = tableEnd() + 7;

    if (model.comment) {
      this.drawCommentsCard(doc, model.comment, margin, contentWidth, y, bottom);
    }

    this.drawPageChrome(doc, model, margin, right, pageWidth, pageHeight);
  }

  private drawDocumentHeader(
    doc: jsPDF,
    model: BillPdfModel,
    margin: number,
    right: number,
    contentWidth: number,
  ): number {
    const { textColor, brandInkColor, mutedColor, primaryColor, borderColor } = BILL_PDF_LAYOUT;

    const leftMaxWidth = contentWidth * 0.58;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(...brandInkColor);
    const nameLines = doc.splitTextToSize(model.apartmentName, leftMaxWidth) as string[];
    doc.text(nameLines, margin, 13.5);
    let leftBottom = 13.5 + (nameLines.length - 1) * 6.2;

    if (model.apartmentLocation) {
      leftBottom += 5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...mutedColor);
      const locationLines = doc.splitTextToSize(model.apartmentLocation, leftMaxWidth) as string[];
      doc.text(locationLines, margin, leftBottom);
      leftBottom += (locationLines.length - 1) * 3.8;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(...primaryColor);
    doc.text('MAINTENANCE BILL', right, 10.5, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...textColor);
    doc.text(model.waterSummary.currentMonth, right, 16.2, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...mutedColor);
    doc.text(`Generated ${model.exportDate}`, right, 21, { align: 'right' });

    const headerBottom = Math.max(leftBottom, 22) + 3.5;
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.25);
    doc.line(margin, headerBottom, right, headerBottom);

    return headerBottom + 4;
  }

  private drawSummaryCards(
    doc: jsPDF,
    model: BillPdfModel,
    margin: number,
    right: number,
    contentWidth: number,
    startY: number,
  ): number {
    const {
      textColor,
      brandInkColor,
      mutedColor,
      primaryColor,
      primaryDarkColor,
      borderColor,
      alternateFillColor,
      subtleRowFillColor,
    } = BILL_PDF_LAYOUT;
    let y = startY;

    // Hero total banner
    const heroHeight = 13.5;
    doc.setFillColor(...alternateFillColor);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, y, contentWidth, heroHeight, 2, 2, 'FD');
    doc.setFillColor(...primaryColor);
    doc.roundedRect(margin, y + 1.5, 1.3, heroHeight - 3, 0.5, 0.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...primaryColor);
    doc.text('TOTAL MAINTENANCE', margin + 4.5, y + 5);

    const flatCountLabel = `${model.flatRows.length} ${model.flatRows.length === 1 ? 'flat' : 'flats'}`;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...mutedColor);
    doc.text(flatCountLabel, margin + 4.5, y + 10);

    this.drawRupeeAmount(
      doc,
      formatPdfAmount(model.footerTotals.maintenanceCents, 0),
      right - 4.5,
      y + 9.2,
      13.5,
      'bold',
      primaryDarkColor,
    );
    y += heroHeight + 3;

    // Group breakdown strip
    const activeGroups = model.expenseGroupTotals.filter((group) => group.amountCents !== 0);
    if (activeGroups.length > 0) {
      const columns = Math.min(4, activeGroups.length);
      const gap = 2.5;
      const cardWidth = (contentWidth - gap * (columns - 1)) / columns;
      const cardHeight = 11;

      for (let i = 0; i < activeGroups.length; i += columns) {
        const rowGroups = activeGroups.slice(i, i + columns);
        rowGroups.forEach((group, colIndex) => {
          const cardX = margin + colIndex * (cardWidth + gap);
          doc.setFillColor(...subtleRowFillColor);
          doc.setDrawColor(...borderColor);
          doc.setLineWidth(0.2);
          doc.roundedRect(cardX, y, cardWidth, cardHeight, 1.5, 1.5, 'FD');

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.2);
          doc.setTextColor(...mutedColor);
          const label = doc.splitTextToSize(group.label, cardWidth - 6)[0] ?? group.label;
          doc.text(label, cardX + 3, y + 4.2);

          this.drawRupeeAmountLeft(
            doc,
            formatPdfAmount(group.amountCents),
            cardX + 3,
            y + 8.8,
            9,
            'bold',
            brandInkColor,
          );
        });
        y += cardHeight + 2.5;
      }
      y += 4;
    } else {
      y += 3.5;
    }

    return y;
  }

  private renderExpenseTable(
    doc: jsPDF,
    autoTable: AutoTableFn,
    model: BillPdfModel,
    baseTable: UserOptions,
    startY: number,
    amount: (cents: number, fractionDigits?: number) => string,
  ): number {
    const {
      textColor,
      brandInkColor,
      mutedColor,
      primaryDarkColor,
      alternateFillColor,
      subtleRowFillColor,
    } = BILL_PDF_LAYOUT;
    const expenseBody: NonNullable<UserOptions['body']> = [];

    for (const group of model.expenseGroupTotals) {
      const rows = model.expenseRows.filter(
        (row) => row.groupId === group.id && row.amountCents !== 0,
      );
      if (rows.length === 0) {
        continue;
      }
      const groupStyle = {
        fontStyle: 'bold' as const,
        fillColor: alternateFillColor,
        textColor: brandInkColor,
      };
      expenseBody.push([
        { content: group.label, styles: groupStyle },
        { content: amount(group.amountCents), styles: { ...groupStyle, halign: 'right' as const } },
      ]);
      for (const row of rows) {
        const details = model.quantityRateRows
          .filter((item) => !row.isCustomColumn && item.categoryLabel === row.categoryLabel)
          .map(
            (item) =>
              `    ${formatPdfReading(item.quantity)} x ${amount(item.unitCostCents)} = ${amount(item.totalCents)}`,
          );
        expenseBody.push([
          [`  ${row.categoryLabel}`, ...details].join('\n'),
          { content: amount(row.amountCents), styles: { halign: 'right' as const } },
        ]);
      }
    }

    if (expenseBody.length === 0) {
      expenseBody.push([
        {
          content: 'No expenses recorded for this month.',
          colSpan: 2,
          styles: { halign: 'center' as const, textColor: mutedColor },
        },
      ]);
    }

    const expenseTotal = model.expenseGroupTotals.reduce(
      (total, group) => total + group.amountCents,
      0,
    );
    const roundOff = model.footerTotals.maintenanceCents - expenseTotal;
    const foot = [['Total expenses', amount(expenseTotal)]];
    if (roundOff !== 0) {
      foot.push(
        ['Adjustments (rounding)', amount(roundOff)],
        ['Total maintenance', amount(model.footerTotals.maintenanceCents, 0)],
      );
    }

    autoTable(doc, {
      ...baseTable,
      startY,
      head: [['Category / Item', 'Amount']],
      body: expenseBody,
      foot,
      columnStyles: { 1: { cellWidth: 42 } },
      didParseCell: ({ cell, column, row, section }) => {
        if (section !== 'body' && column.index === 1) {
          cell.styles.halign = 'right';
        }
        if (section === 'foot' && roundOff !== 0) {
          if (row.index === 0) {
            cell.styles.fillColor = subtleRowFillColor;
            cell.styles.textColor = textColor;
          } else if (row.index === 1) {
            cell.styles.fillColor = subtleRowFillColor;
            cell.styles.textColor = mutedColor;
            cell.styles.fontStyle = 'normal';
          } else if (row.index === 2) {
            cell.styles.fillColor = [215, 232, 222];
            cell.styles.textColor = primaryDarkColor;
            cell.styles.fontSize = 9;
          }
        }
      },
    });

    return (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  }

  private drawCalculationNotes(
    doc: jsPDF,
    model: BillPdfModel,
    margin: number,
    contentWidth: number,
    startY: number,
    bottom: number,
    amount: (cents: number, fractionDigits?: number) => string,
  ): number {
    const { mutedColor, primaryColor, borderColor, subtleRowFillColor } = BILL_PDF_LAYOUT;
    const noteParts: string[] = [];

    if (model.commonExpenseTotalCents > 0 && model.flatRows.length > 0) {
      noteParts.push(
        `Common share: ₹${amount(model.commonExpenseTotalCents)} / ${model.flatRows.length} flats = ₹${amount(model.exactCommonAverageCents)} per flat.`,
      );
    }
    if (noteParts.length === 0) {
      return startY;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    const wrapped = doc.splitTextToSize(noteParts.join('  '), contentWidth - 8) as string[];
    const boxHeight = wrapped.length * 3.6 + 4.4;

    let y = startY;
    if (y + boxHeight > bottom) {
      doc.addPage();
      y = margin + 4;
    }

    doc.setFillColor(...subtleRowFillColor);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.2);
    doc.roundedRect(margin, y, contentWidth, boxHeight, 1.5, 1.5, 'FD');
    doc.setFillColor(...primaryColor);
    doc.rect(margin, y + 1.4, 0.9, boxHeight - 2.8, 'F');
    wrapped.forEach((line, index) => {
      this.drawTextWithRupee(
        doc,
        line,
        margin + 3.5,
        y + 4.6 + index * 3.6,
        7.6,
        'normal',
        mutedColor,
      );
    });

    return y + boxHeight + 6;
  }

  private drawCommentsCard(
    doc: jsPDF,
    comment: string,
    margin: number,
    contentWidth: number,
    startY: number,
    bottom: number,
  ): void {
    const { textColor, primaryColor, borderColor, subtleRowFillColor } = BILL_PDF_LAYOUT;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const lines = doc.splitTextToSize(comment, contentWidth - 8) as string[];
    const cardHeight = 9 + lines.length * 4;

    let y = startY;
    if (y + Math.min(cardHeight, 26) > bottom) {
      doc.addPage();
      y = margin + 4;
    }

    if (y + cardHeight <= bottom) {
      doc.setFillColor(...subtleRowFillColor);
      doc.setDrawColor(...borderColor);
      doc.setLineWidth(0.2);
      doc.roundedRect(margin, y, contentWidth, cardHeight, 1.5, 1.5, 'FD');
      doc.setFillColor(...primaryColor);
      doc.rect(margin, y + 1.5, 1, cardHeight - 3, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...primaryColor);
      doc.text('Monthly comments', margin + 4, y + 5.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...textColor);
      doc.text(lines, margin + 4, y + 9.8);
      return;
    }

    // Fallback for multi-page long comments
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...primaryColor);
    doc.text('Monthly comments', margin, y);
    y += 4.8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...textColor);
    for (const line of lines) {
      if (y > bottom) {
        doc.addPage();
        y = margin + 4;
      }
      doc.text(line, margin, y);
      y += 4;
    }
  }

  private drawPageChrome(
    doc: jsPDF,
    model: BillPdfModel,
    margin: number,
    right: number,
    pageWidth: number,
    pageHeight: number,
  ): void {
    const { primaryColor, brandInkColor, mutedColor, borderColor } = BILL_PDF_LAYOUT;
    const pageCount = doc.getNumberOfPages();
    const footerLineY = pageHeight - 13;
    const footerBaselineY = pageHeight - 7.1;

    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page);

      // Top brand accent strip on every page
      doc.setFillColor(...primaryColor);
      doc.rect(0, 0, pageWidth, 3, 'F');

      // Footer divider
      doc.setDrawColor(...borderColor);
      doc.setLineWidth(0.25);
      doc.line(margin, footerLineY, right, footerLineY);

      // Left: App logo mark + wordmark
      const logoSize = 4.6;
      this.drawAppLogo(doc, margin, pageHeight - 10.6, logoSize);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...brandInkColor);
      doc.text('flatfolio', margin + logoSize + 1.6, footerBaselineY);

      // Center: Page counter
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...mutedColor);
      doc.text(`Page ${page} of ${pageCount}`, pageWidth / 2, footerBaselineY, { align: 'center' });

      // Right: Clickable app/apartment URL
      const maxUrlWidth = pageWidth / 2 - margin - 14;
      let urlFontSize = 7.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(urlFontSize);
      while (doc.getTextWidth(model.apartmentUrl) > maxUrlWidth && urlFontSize > 5.8) {
        urlFontSize -= 0.4;
        doc.setFontSize(urlFontSize);
      }
      const urlWidth = doc.getTextWidth(model.apartmentUrl);
      doc.setTextColor(...primaryColor);
      doc.text(model.apartmentUrl, right, footerBaselineY, { align: 'right' });
      doc.link(right - urlWidth, pageHeight - 10.5, urlWidth, 5, { url: model.apartmentUrl });
    }
  }

  private drawAppLogo(doc: jsPDF, x: number, y: number, size: number): void {
    const sx = (value: number) => x + (value / 64) * size;
    const sy = (value: number) => y + (value / 64) * size;

    doc.setFillColor(...BILL_PDF_LAYOUT.primaryColor);
    doc.roundedRect(x, y, size, size, size * 0.25, size * 0.25, 'F');

    doc.setDrawColor(255, 255, 255);
    doc.setLineCap('round');
    doc.setLineJoin('round');
    doc.setLineWidth(Math.max(0.22, (3.5 / 64) * size));

    // Base line & buildings outline matching public/favicon.svg
    doc.line(sx(12), sy(52), sx(52), sy(52));
    doc.line(sx(17), sy(52), sx(17), sy(29));
    doc.line(sx(17), sy(29), sx(30), sy(21));
    doc.line(sx(30), sy(21), sx(30), sy(52));
    doc.line(sx(30), sy(21), sx(30), sy(15));
    doc.line(sx(30), sy(15), sx(47), sy(24));
    doc.line(sx(47), sy(24), sx(47), sy(52));

    // Building windows
    doc.setLineWidth(Math.max(0.16, (2.5 / 64) * size));
    doc.line(sx(22), sy(33), sx(25), sy(33));
    doc.line(sx(22), sy(40), sx(25), sy(40));
    doc.line(sx(35), sy(25), sx(38), sy(25));
    doc.line(sx(35), sy(32), sx(38), sy(32));
    doc.line(sx(35), sy(39), sx(38), sy(39));
    doc.line(sx(41), sy(27), sx(44), sy(27));
    doc.line(sx(41), sy(34), sx(44), sy(34));
    doc.line(sx(41), sy(41), sx(44), sy(41));

    doc.setLineCap('butt');
    doc.setLineJoin('miter');
  }

  // ---------------------------------------------------------------------------
  // Mobile layout: compact, table-oriented layout using jsPDF AutoTable.
  // Sections:
  //  1. Apartment and billing header
  //  2. Total maintenance banner (+ compact group summary table)
  //  3. Expense summary table
  //  4. Water meter summary table (when applicable)
  //  5. Calculation notes
  //  6. Flat-wise table
  //  7. Monthly comments (when applicable)
  // Returns the y position where content ends (used to size the page height).
  // ---------------------------------------------------------------------------
  private renderMobilePdf(
    doc: jsPDF,
    autoTable: AutoTableFn,
    model: BillPdfModel,
    paginated = false,
  ): number {
    const {
      textColor,
      brandInkColor,
      mutedColor,
      primaryColor,
      primaryDarkColor,
      borderColor,
      alternateFillColor,
      subtleRowFillColor,
      totalHighlightFillColor,
    } = BILL_PDF_LAYOUT;
    const pageWidth = MOBILE_PDF.pageWidth;
    const left = MOBILE_PDF.margin;
    const right = pageWidth - MOBILE_PDF.margin;
    const width = right - left;
    const bottomMargin = paginated ? 14 : 6;
    const amount = (cents: number, fractionDigits?: number) => formatPdfAmount(cents, fractionDigits);
    const unit = model.waterSummary.unitLabel;
    const tableEnd = () =>
      (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

    const text = (
      value: string | string[],
      x: number,
      y: number,
      size: number,
      style: 'normal' | 'bold',
      color: RgbColor,
      align: 'left' | 'center' | 'right' = 'left',
    ): void => {
      doc.setFont('helvetica', style);
      doc.setFontSize(size);
      doc.setTextColor(...color);
      doc.text(value, x, y, { align });
    };
    const rupeeText = (
      value: string,
      x: number,
      y: number,
      size: number,
      style: 'normal' | 'bold',
      color: RgbColor,
      align: 'left' | 'center' | 'right' = 'right',
    ): void => this.drawTextWithRupee(doc, value, x, y, size, style, color, align);
    const wrap = (value: string, maxWidth: number, size: number, style: 'normal' | 'bold') => {
      doc.setFont('helvetica', style);
      doc.setFontSize(size);
      return doc.splitTextToSize(value, maxWidth) as string[];
    };
    const divider = (y: number, x1 = left, x2 = right): void => {
      doc.setDrawColor(...borderColor);
      doc.setLineWidth(0.2);
      doc.line(x1, y, x2, y);
    };
    const ensureSpace = (currentY: number, needed: number): number => {
      if (!paginated) {
        return currentY;
      }
      const pageHeight = doc.internal.pageSize.getHeight();
      if (currentY + needed > pageHeight - bottomMargin) {
        doc.addPage();
        doc.setFillColor(...primaryColor);
        doc.rect(0, 0, pageWidth, 2.5, 'F');
        return 9;
      }
      return currentY;
    };
    const heading = (title: string, currentY: number, rightLabel = ''): number => {
      const yPos = ensureSpace(currentY, 16);
      doc.setFillColor(...primaryColor);
      doc.roundedRect(left, yPos - 0.3, 1.2, 4.4, 0.4, 0.4, 'F');
      text(title, left + 2.8, yPos + 3.4, 9.2, 'bold', brandInkColor);
      if (rightLabel) {
        rupeeText(rightLabel, right, yPos + 3.3, 7, 'normal', mutedColor);
      }
      return yPos + 5.6;
    };

    const mobileTableBase: UserOptions = {
      margin: { left, right: left, top: 8, bottom: bottomMargin },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.4,
        cellPadding: 1.4,
        textColor,
        lineColor: borderColor,
        lineWidth: 0.18,
        valign: 'middle',
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: primaryColor,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        cellPadding: 1.5,
      },
      footStyles: {
        fillColor: [223, 236, 228],
        textColor: brandInkColor,
        fontStyle: 'bold',
        cellPadding: 1.5,
      },
      showHead: 'everyPage',
      showFoot: 'lastPage',
      rowPageBreak: 'avoid',
    };

    // Top accent strip
    doc.setFillColor(...primaryColor);
    doc.rect(0, 0, pageWidth, 2.5, 'F');

    // ---- 1. Apartment and billing header ---------------------------------
    let y = 8.5;
    text('MAINTENANCE BILL', left, y, 6.8, 'bold', primaryColor);
    text(`Generated ${model.exportDate}`, right, y, 6.8, 'normal', mutedColor, 'right');
    y += 5.2;
    const nameLines = wrap(model.apartmentName, width, 13, 'bold');
    text(nameLines, left, y, 13, 'bold', brandInkColor);
    y += (nameLines.length - 1) * 5.2;
    if (model.apartmentLocation) {
      y += 4.2;
      const locationLines = wrap(model.apartmentLocation, width, 8, 'normal');
      text(locationLines, left, y, 8, 'normal', mutedColor);
      y += (locationLines.length - 1) * 3.6;
    }
    y += 5.6;
    text(model.waterSummary.currentMonth, left, y, 10.5, 'bold', textColor);
    y += 2.8;
    divider(y);
    y += 3.8;

    // ---- 2. Total maintenance --------------------------------------------
    const heroHeight = 14.5;
    doc.setFillColor(...alternateFillColor);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.25);
    doc.roundedRect(left, y, width, heroHeight, 1.8, 1.8, 'FD');
    doc.setFillColor(...primaryColor);
    doc.roundedRect(left, y + 1.4, 1.2, heroHeight - 2.8, 0.4, 0.4, 'F');
    text('TOTAL MAINTENANCE', left + 3.8, y + 4.8, 6.4, 'bold', primaryColor);
    const flatCount = model.flatRows.length;
    text(
      `${flatCount} ${flatCount === 1 ? 'flat' : 'flats'}`,
      right - 3.2,
      y + 4.8,
      7.2,
      'normal',
      mutedColor,
      'right',
    );
    this.drawRupeeAmountLeft(
      doc,
      formatPdfAmount(model.footerTotals.maintenanceCents, 0),
      left + 3.8,
      y + 11.4,
      13.2,
      'bold',
      primaryDarkColor,
    );
    y += heroHeight + 4;

    // ---- 3. Expense summary table ----------------------------------------
    y = heading('Expense summary', y, 'Amounts in ₹');
    const expenseBody: NonNullable<UserOptions['body']> = [];

    for (const group of model.expenseGroupTotals) {
      const rows = model.expenseRows.filter(
        (row) => row.groupId === group.id && row.amountCents !== 0,
      );
      if (rows.length === 0) {
        continue;
      }
      const groupStyle = {
        fontStyle: 'bold' as const,
        fillColor: alternateFillColor,
        textColor: brandInkColor,
      };
      expenseBody.push([
        { content: group.label, styles: groupStyle },
        { content: amount(group.amountCents), styles: { ...groupStyle, halign: 'right' as const } },
      ]);
      for (const row of rows) {
        const details = model.quantityRateRows
          .filter((item) => !row.isCustomColumn && item.categoryLabel === row.categoryLabel)
          .map(
            (item) =>
              `  ${formatPdfReading(item.quantity)} x ${amount(item.unitCostCents)} = ${amount(item.totalCents)}`,
          );
        expenseBody.push([
          [`  ${row.categoryLabel}`, ...details].join('\n'),
          { content: amount(row.amountCents), styles: { halign: 'right' as const } },
        ]);
      }
    }

    if (expenseBody.length === 0) {
      expenseBody.push([
        {
          content: 'No expenses recorded for this month.',
          colSpan: 2,
          styles: { halign: 'center' as const, textColor: mutedColor },
        },
      ]);
    }

    const expenseTotal = model.expenseGroupTotals.reduce(
      (total, group) => total + group.amountCents,
      0,
    );
    const roundOff = model.footerTotals.maintenanceCents - expenseTotal;
    const expenseFoot = [['Total expenses', amount(expenseTotal)]];
    if (roundOff !== 0) {
      expenseFoot.push(
        ['Adjustments (rounding)', amount(roundOff)],
        ['Total maintenance', amount(model.footerTotals.maintenanceCents, 0)],
      );
    }

    autoTable(doc, {
      ...mobileTableBase,
      startY: y,
      head: [['Category / Item', 'Amount']],
      body: expenseBody,
      foot: expenseFoot,
      columnStyles: { 1: { cellWidth: 28, halign: 'right' } },
      didParseCell: ({ cell, column, row, section }) => {
        if (section !== 'body' && column.index === 1) {
          cell.styles.halign = 'right';
        }
        if (section === 'foot' && roundOff !== 0) {
          if (row.index === 0) {
            cell.styles.fillColor = subtleRowFillColor;
            cell.styles.textColor = textColor;
          } else if (row.index === 1) {
            cell.styles.fillColor = subtleRowFillColor;
            cell.styles.textColor = mutedColor;
            cell.styles.fontStyle = 'normal';
          } else if (row.index === 2) {
            cell.styles.fillColor = [215, 232, 222];
            cell.styles.textColor = primaryDarkColor;
            cell.styles.fontSize = 8;
          }
        }
      },
    });
    y = tableEnd() + 4.5;

    // ---- 4. Water meter summary table (when applicable) ------------------
    const hasMeterReadings =
      model.waterSummary.totalPreviousReading > 0 ||
      model.waterSummary.totalCurrentReading > 0 ||
      model.flatRows.some((flat) => flat.previousReading > 0 || flat.currentReading > 0);
    const hasWaterUsage =
      model.waterSummary.totalConsumption > 0 || model.waterSummary.totalChargesCents > 0;

    if (hasMeterReadings || hasWaterUsage) {
      y = heading(hasMeterReadings ? 'Water meter summary' : 'Water usage summary', y);
      const rate = model.waterSummary.effectiveUnitRateCents;
      const rateText = rate === null ? '—' : `₹${amount(rate)} / ${unit}`;
      const waterCurrencyTexts = new Map<string, string>();
      const waterChargeColumn = hasMeterReadings ? 3 : 1;
      const waterRateColumn = hasMeterReadings ? 4 : 2;
      const waterHead = hasMeterReadings
        ? [
            [
              `${model.waterSummary.previousMonth || 'Prev'}`,
              `${model.waterSummary.currentMonth}`,
              `Used (${unit})`,
              'Charges',
              'Unit rate',
            ],
          ]
        : [[`Used (${unit})`, 'Charges', 'Unit rate']];
      const waterBody = hasMeterReadings
        ? [
            [
              formatPdfReading(model.waterSummary.totalPreviousReading),
              formatPdfReading(model.waterSummary.totalCurrentReading),
              formatPdfReading(model.waterSummary.totalConsumption),
              `₹${amount(model.waterSummary.totalChargesCents)}`,
              rateText,
            ],
          ]
        : [
            [
              formatPdfReading(model.waterSummary.totalConsumption),
              `₹${amount(model.waterSummary.totalChargesCents)}`,
              rateText,
            ],
          ];

      autoTable(doc, {
        ...mobileTableBase,
        startY: y,
        head: waterHead,
        body: waterBody,
        styles: { ...mobileTableBase.styles, fontSize: 6.9, cellPadding: 1.2, halign: 'center' },
        headStyles: { ...mobileTableBase.headStyles, fontSize: 6.7, cellPadding: 1.2, halign: 'center' },
        didParseCell: ({ cell, column, row, section }) => {
          if (
            section === 'body' &&
            (column.index === waterChargeColumn ||
              (column.index === waterRateColumn && rate !== null))
          ) {
            const cellText = cell.text.join('\n');
            waterCurrencyTexts.set(`${row.index}:${column.index}`, cellText);
            cell.text = [''];
          }
        },
        didDrawCell: ({ cell, column, row, section }) => {
          if (section !== 'body') {
            return;
          }
          const cellText = waterCurrencyTexts.get(`${row.index}:${column.index}`);
          if (cellText) {
            this.drawTextWithRupee(
              doc,
              cellText,
              cell.x + cell.width / 2,
              cell.y + cell.height / 2 + cell.styles.fontSize * 0.3528 * 0.35,
              cell.styles.fontSize,
              'normal',
              textColor,
              'center',
            );
          }
        },
      });
      y = tableEnd() + 3.5;
    }

    // ---- 5. Calculation notes --------------------------------------------
    const noteParts: string[] = [];
    if (model.commonExpenseTotalCents > 0 && flatCount > 0) {
      noteParts.push(
        `Common share: ₹${amount(model.commonExpenseTotalCents)} / ${flatCount} flats = ₹${amount(model.exactCommonAverageCents)} per flat.`,
      );
    }
    if (noteParts.length > 0) {
      const noteLines = wrap(noteParts.join(' '), width - 7, 7.2, 'normal');
      const noteHeight = noteLines.length * 3.5 + 4;
      y = ensureSpace(y, noteHeight + 3);
      doc.setFillColor(...subtleRowFillColor);
      doc.setDrawColor(...borderColor);
      doc.setLineWidth(0.2);
      doc.roundedRect(left, y, width, noteHeight, 1.4, 1.4, 'FD');
      doc.setFillColor(...primaryColor);
      doc.rect(left, y + 1.2, 0.9, noteHeight - 2.4, 'F');
      noteLines.forEach((line, index) =>
        rupeeText(line, left + 3.2, y + 4.4 + index * 3.5, 7.2, 'normal', mutedColor, 'left'),
      );
      y += noteHeight + 4;
    }

    // ---- 6. Flat-wise table ----------------------------------------------
    const extraColumns = model.additionalColumns.filter((column) =>
      Object.values(column.amountsCents).some((cents) => cents !== 0),
    );
    const showWaterColumn =
      hasMeterReadings || hasWaterUsage || model.footerTotals.waterChargesCents > 0;
    const showCommonColumn =
      model.commonExpenseTotalCents > 0 || model.footerTotals.commonChargesCents > 0;

    const flatHead: string[] = ['Flat'];
    if (hasMeterReadings) {
      flatHead.push('Prev', 'Curr', `Used\n(${unit})`);
    } else if (hasWaterUsage) {
      flatHead.push(`Used\n(${unit})`);
    }
    if (showWaterColumn) {
      flatHead.push('Water');
    }
    if (showCommonColumn) {
      flatHead.push('Common');
    }
    for (const column of extraColumns) {
      flatHead.push(column.label);
    }
    const totalColumnIndex = flatHead.length;
    flatHead.push('Total');

    const totalConsumption = model.flatRows.reduce((total, flat) => total + flat.consumption, 0);
    const flatBody = model.flatRows.map((flat) => {
      const row: string[] = [flat.flatNumber];
      if (hasMeterReadings) {
        row.push(
          formatPdfReading(flat.previousReading),
          formatPdfReading(flat.currentReading),
          formatPdfReading(flat.consumption),
        );
      } else if (hasWaterUsage) {
        row.push(formatPdfReading(flat.consumption));
      }
      if (showWaterColumn) {
        row.push(amount(flat.waterChargesCents));
      }
      if (showCommonColumn) {
        row.push(amount(flat.commonChargesCents));
      }
      for (const column of extraColumns) {
        row.push(amount(column.amountsCents[flat.flatId] ?? 0));
      }
      row.push(amount(flat.displayedMaintenanceCents, 0));
      return row;
    });

    const flatFoot: string[] = ['All flats'];
    if (hasMeterReadings) {
      flatFoot.push('', '', formatPdfReading(totalConsumption));
    } else if (hasWaterUsage) {
      flatFoot.push(formatPdfReading(totalConsumption));
    }
    if (showWaterColumn) {
      flatFoot.push(amount(model.footerTotals.waterChargesCents));
    }
    if (showCommonColumn) {
      flatFoot.push(amount(model.footerTotals.commonChargesCents));
    }
    for (const column of extraColumns) {
      const colSum = Object.values(column.amountsCents).reduce((total, cents) => total + cents, 0);
      flatFoot.push(amount(colSum));
    }
    flatFoot.push(amount(model.footerTotals.maintenanceCents, 0));

    const denseCols = flatHead.length >= 9;
    const compactCols = flatHead.length >= 7;
    const flatFontSize = denseCols ? 5.2 : compactCols ? 5.8 : 6.8;
    const flatTotalSize = denseCols ? 5.8 : compactCols ? 6.4 : 7.4;
    const flatPadding = denseCols ? 0.75 : compactCols ? 0.95 : 1.25;

    y = heading('Flat-wise maintenance', y, 'Amounts in ₹');
    autoTable(doc, {
      ...mobileTableBase,
      startY: y,
      styles: {
        ...mobileTableBase.styles,
        fontSize: flatFontSize,
        cellPadding: flatPadding,
        overflow: 'linebreak',
      },
      headStyles: {
        ...mobileTableBase.headStyles,
        fontSize: flatFontSize,
        cellPadding: flatPadding,
        overflow: 'linebreak',
      },
      footStyles: {
        ...mobileTableBase.footStyles,
        fontSize: flatFontSize,
        cellPadding: flatPadding,
      },
      alternateRowStyles: { fillColor: subtleRowFillColor },
      head: [flatHead],
      body: flatBody,
      foot: [flatFoot],
      columnStyles: { 0: { minCellWidth: 14 } },
      didParseCell: ({ cell, column, section }) => {
        cell.styles.halign = column.index === 0 ? 'left' : 'right';
        if (section === 'body') {
          if (column.index === 0) {
            cell.styles.fontStyle = 'bold';
            cell.styles.textColor = brandInkColor;
          }
          if (column.index === totalColumnIndex) {
            cell.styles.fontStyle = 'bold';
            cell.styles.fontSize = flatTotalSize;
            cell.styles.textColor = primaryDarkColor;
            cell.styles.fillColor = totalHighlightFillColor;
          }
        } else if (section === 'foot') {
          if (column.index === totalColumnIndex) {
            cell.styles.fontSize = flatTotalSize;
            cell.styles.textColor = primaryDarkColor;
            cell.styles.fillColor = [215, 232, 222];
          }
        }
      },
    });
    y = tableEnd() + 4.5;

    // ---- 7. Monthly comments (when applicable) ---------------------------
    if (model.comment) {
      const lines = wrap(model.comment, width - 8, 7.8, 'normal');
      const height = 9 + lines.length * 3.7;
      y = ensureSpace(y, Math.min(height, 24));
      doc.setFillColor(...subtleRowFillColor);
      doc.setDrawColor(...borderColor);
      doc.setLineWidth(0.2);
      doc.roundedRect(left, y, width, height, 1.5, 1.5, 'FD');
      doc.setFillColor(...primaryColor);
      doc.rect(left, y + 1.3, 0.9, height - 2.6, 'F');
      text('Monthly comments', left + 3.5, y + 5, 7.8, 'bold', primaryColor);
      text(lines, left + 3.5, y + 9.2, 7.8, 'normal', textColor);
      y += height + 4;
    }

    // ---- Footer ----------------------------------------------------------
    y = ensureSpace(y, 18);
    y += 1.5;
    divider(y);
    const logoSize = 4.6;
    this.drawAppLogo(doc, left, y + 3.2, logoSize);
    text('flatfolio', left + logoSize + 1.6, y + 6.9, 9.2, 'bold', brandInkColor);
    text(model.waterSummary.currentMonth, right, y + 6.7, 7.4, 'normal', mutedColor, 'right');

    let urlSize = 6.8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(urlSize);
    while (doc.getTextWidth(model.apartmentUrl) > width && urlSize > 5) {
      urlSize -= 0.3;
      doc.setFontSize(urlSize);
    }
    const urlWidth = doc.getTextWidth(model.apartmentUrl);
    text(model.apartmentUrl, left, y + 13.2, urlSize, 'normal', primaryColor);
    doc.link(left, y + 10.2, urlWidth, 4.4, { url: model.apartmentUrl });

    return y + 18;
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
  }

  private async getRupeeFontBase64(): Promise<string> {
    if (this.rupeeFontBase64) {
      return this.rupeeFontBase64;
    }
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
    this.rupeeFontBase64 = btoa(binary);
    return this.rupeeFontBase64;
  }

  private drawTextWithRupee(
    doc: jsPDF,
    text: string,
    x: number,
    y: number,
    fontSize: number,
    fontStyle: 'normal' | 'bold',
    color: RgbColor,
    align: 'left' | 'center' | 'right' = 'left',
  ): void {
    const parts = text.split('₹');
    const gap = 0.5;

    doc.setFont('helvetica', fontStyle);
    doc.setFontSize(fontSize);
    let totalWidth = parts.reduce((width, part) => width + doc.getTextWidth(part), 0);
    doc.setFont('NotoSansRupee', 'normal');
    const rupeeWidth = doc.getTextWidth('₹');
    totalWidth += Math.max(0, parts.length - 1) * (rupeeWidth + gap);

    let cursor = align === 'right' ? x - totalWidth : align === 'center' ? x - totalWidth / 2 : x;
    doc.setTextColor(...color);
    parts.forEach((part, index) => {
      if (part) {
        doc.setFont('helvetica', fontStyle);
        doc.setFontSize(fontSize);
        doc.text(part, cursor, y);
        cursor += doc.getTextWidth(part);
      }
      if (index < parts.length - 1) {
        doc.setFont('NotoSansRupee', 'normal');
        doc.setFontSize(fontSize);
        doc.text('₹', cursor, y);
        cursor += rupeeWidth + gap;
      }
    });
  }

  private drawRupeeAmount(
    doc: jsPDF,
    amount: string,
    right: number,
    y: number,
    fontSize: number,
    fontStyle: 'normal' | 'bold',
    color: RgbColor = BILL_PDF_LAYOUT.textColor,
  ): void {
    doc.setTextColor(...color);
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

  private drawRupeeAmountLeft(
    doc: jsPDF,
    amount: string,
    x: number,
    y: number,
    fontSize: number,
    fontStyle: 'normal' | 'bold',
    color: RgbColor = BILL_PDF_LAYOUT.textColor,
  ): void {
    doc.setTextColor(...color);
    doc.setFont('NotoSansRupee', 'normal');
    doc.setFontSize(fontSize);
    const rupee = '\u20B9';
    const rupeeWidth = doc.getTextWidth(rupee);
    doc.text(rupee, x, y);

    doc.setFont('helvetica', fontStyle);
    doc.text(amount, x + rupeeWidth + 0.5, y);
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

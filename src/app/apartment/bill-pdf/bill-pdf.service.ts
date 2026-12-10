import { Injectable } from '@angular/core';
import type { jsPDF } from 'jspdf';
import type { UserOptions } from 'jspdf-autotable';
import { buildBillPdfModel } from './bill-pdf-data';
import { BILL_PDF_LAYOUT, formatPdfAmount, formatPdfReading } from './bill-pdf-layout';
import { BillPdfModel } from './bill-pdf.model';
import { Apartment, MonthlyBill } from '../../models/models';

export type BillPdfShareResult = 'shared' | 'downloaded' | 'cancelled';

type AutoTableFn = (doc: jsPDF, options: UserOptions) => void;
type RgbColor = [number, number, number];

@Injectable({ providedIn: 'root' })
export class BillPdfService {
  async generateBlob(apartment: Apartment, bill: MonthlyBill): Promise<Blob> {
    const { blob } = await this.buildPdfOutput(apartment, bill);
    return blob;
  }

  async sharePdf(apartment: Apartment, bill: MonthlyBill): Promise<BillPdfShareResult> {
    const { blob, model } = await this.buildPdfOutput(apartment, bill);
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
  ): Promise<{ blob: Blob; model: BillPdfModel }> {
    const [{ jsPDF }, { autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);
    const model = buildBillPdfModel(apartment, bill, new Date(), this.resolveAppOrigin());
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
    return { blob: doc.output('blob'), model };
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
    const amount = (cents: number, fractionDigits = 2) => formatPdfAmount(cents, fractionDigits);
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
    y = this.renderExpenseTable(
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
      y = heading(
        hasMeterReadings ? 'Water meter summary' : 'Water usage summary',
        y,
        '',
        24,
      );
      const rate = model.waterSummary.effectiveUnitRateCents;
      const rateText =
        rate === null ? '—' : `₹${amount(rate)} / ${model.waterSummary.unitLabel}`;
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

    const compactTable = flatHead.length >= 9;
    y = heading('Flat-wise maintenance', y, 'Amounts in ₹', 32);
    autoTable(doc, {
      ...baseTable,
      startY: y,
      styles: {
        ...baseTable.styles,
        fontSize: compactTable ? 7.4 : 8.2,
        cellPadding: compactTable ? 1.25 : 1.55,
      },
      headStyles: {
        ...baseTable.headStyles,
        fontSize: compactTable ? 7.4 : 8.2,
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
            cell.styles.fontSize = compactTable ? 8.6 : 9.4;
            cell.styles.textColor = primaryDarkColor;
            cell.styles.fillColor = totalHighlightFillColor;
          }
        } else if (section === 'foot' && column.index === totalColumnIndex) {
          cell.styles.fontSize = compactTable ? 8.6 : 9.4;
          cell.styles.textColor = primaryDarkColor;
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
      mutedColor,
      primaryColor,
      primaryDarkColor,
      borderColor,
      alternateFillColor,
      subtleRowFillColor,
    } = BILL_PDF_LAYOUT;
    let y = startY;

    // Hero total banner
    doc.setFillColor(...alternateFillColor);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, y, contentWidth, 14, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...primaryColor);
    doc.text('TOTAL MAINTENANCE', margin + 4, y + 5);

    const flatCountLabel = `${model.flatRows.length} ${model.flatRows.length === 1 ? 'flat' : 'flats'}`;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...textColor);
    doc.text(flatCountLabel, margin + 4, y + 10.3);

    this.drawRupeeAmount(
      doc,
      formatPdfAmount(model.footerTotals.maintenanceCents, 0),
      right - 4,
      y + 9.8,
      15,
      'bold',
      primaryDarkColor,
    );
    y += 16.5;

    // Group breakdown strip
    const activeGroups = model.expenseGroupTotals.filter((group) => group.amountCents !== 0);
    if (activeGroups.length > 0) {
      const columns = Math.min(4, activeGroups.length);
      const gap = 2.5;
      const cardWidth = (contentWidth - gap * (columns - 1)) / columns;
      const cardHeight = 11.5;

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
          doc.text(label, cardX + 3, y + 4.3);

          this.drawRupeeAmountLeft(
            doc,
            formatPdfAmount(group.amountCents),
            cardX + 3,
            y + 9.3,
            9.5,
            'bold',
            textColor,
          );
        });
        y += cardHeight + 3.5;
      }
      y += 2;
    } else {
      y += 2.5;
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
    const { mutedColor, alternateFillColor } = BILL_PDF_LAYOUT;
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
        ['Round-off (next rupee)', amount(roundOff)],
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
      didParseCell: ({ cell, column, section }) => {
        if (section !== 'body' && column.index === 1) {
          cell.styles.halign = 'right';
        }
      },
    });

    return startY;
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
    const { mutedColor, borderColor, subtleRowFillColor } = BILL_PDF_LAYOUT;
    const noteParts: string[] = [];

    if (model.commonExpenseTotalCents > 0 && model.flatRows.length > 0) {
      noteParts.push(
        `Common share: ₹${amount(model.commonExpenseTotalCents)} / ${model.flatRows.length} flats = ₹${amount(model.exactCommonAverageCents)} per flat.`,
      );
    }
    noteParts.push("Each flat's total payable is rounded up to the next whole rupee.");

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    const wrapped = doc.splitTextToSize(noteParts.join('  '), contentWidth - 6) as string[];
    const boxHeight = wrapped.length * 3.5 + 4;

    let y = startY;
    if (y + boxHeight > bottom) {
      doc.addPage();
      y = margin + 4;
    }

    doc.setFillColor(...subtleRowFillColor);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.2);
    doc.roundedRect(margin, y, contentWidth, boxHeight, 1.5, 1.5, 'FD');
    wrapped.forEach((line, index) => {
      this.drawTextWithRupee(
        doc,
        line,
        margin + 3,
        y + 4.3 + index * 3.5,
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

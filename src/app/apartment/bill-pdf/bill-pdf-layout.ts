export const BILL_PDF_LAYOUT = {
  appUrl: 'https://flatfolio2.web.app',
  pageFormat: 'a4' as const,
  orientation: 'portrait' as const,
  unit: 'mm' as const,
  margin: 12,
  headerFontSize: 15,
  sectionFontSize: 10,
  tableFontSize: 7,
  footerFontSize: 8,
  textColor: [35, 57, 47] as [number, number, number],
  brandInkColor: [23, 60, 49] as [number, number, number],
  mutedColor: [104, 119, 110] as [number, number, number],
  primaryColor: [31, 111, 92] as [number, number, number],
  primaryDarkColor: [22, 86, 70] as [number, number, number],
  headerFillColor: [31, 111, 92] as [number, number, number],
  alternateFillColor: [240, 246, 242] as [number, number, number],
  subtleRowFillColor: [248, 250, 247] as [number, number, number],
  totalHighlightFillColor: [242, 248, 244] as [number, number, number],
  borderColor: [205, 218, 209] as [number, number, number],
};

export function formatPdfAmount(cents: number, fractionDigits = 2): string {
  const rupees = cents / 100;
  return rupees.toLocaleString('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

export function formatPdfReading(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString('en-IN')
    : rounded.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}

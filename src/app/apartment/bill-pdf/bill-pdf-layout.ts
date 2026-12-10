export const BILL_PDF_LAYOUT = {
  pageFormat: 'a4' as const,
  orientation: 'portrait' as const,
  unit: 'mm' as const,
  margin: 12,
  headerFontSize: 15,
  sectionFontSize: 10,
  tableFontSize: 7,
  footerFontSize: 8,
  textColor: [35, 57, 47] as [number, number, number],
  primaryColor: [31, 111, 92] as [number, number, number],
  headerFillColor: [31, 111, 92] as [number, number, number],
  alternateFillColor: [240, 246, 242] as [number, number, number],
  borderColor: [205, 218, 209] as [number, number, number],
};

export function formatPdfAmount(cents: number, fractionDigits = 2): string {
  const rupees = cents / 100;
  return rupees.toLocaleString('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

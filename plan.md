# Maintenance Sheet PDF Export Plan

## Goal
Implement the **Share** PDF action (`shareBillAsPdf` in `src/app/apartment/apartment.page.ts`, triggered by `BillSummaryComponent`) to generate a shareable, A4 portrait `.pdf` matching the Trinayani Nilayam reference maintenance sheet, using **rounded-up whole-rupee values** in the flat-wise table and supporting mobile/desktop sharing.

---

## Key Decisions & Requirements

1. **Shareable `.pdf` generation (`jsPDF` + `jspdf-autotable`)**
   - Install `jspdf` and `jspdf-autotable` (after running dependency security verification).
   - **Lazy-load** via dynamic `import('jspdf')` and `import('jspdf-autotable')` inside the PDF service so the initial Angular bundle stays within the `800kB` warning / `1MB` error budget in `angular.json`.
   - **Share flow**:
     1. Build a `File([pdfBlob], filename, { type: 'application/pdf' })` named `<apartment-slug>-<YYYY-MM>-maintenance.pdf`.
     2. If `navigator.canShare?.({ files: [file] })` is true, call `navigator.share({ files: [file], title, text })` (enables direct sharing to WhatsApp/email on mobile). Ignore `DOMException` with `name === 'AbortError'`.
     3. Otherwise, fall back to triggering a browser download (`URL.createObjectURL` + `<a download>`) and showing a toast notice.

2. **Rounded-up values**
   - Flat-wise displayed charges are rounded **up** to whole rupees (`Math.ceil(cents / 100)`), matching the reference sheet (`1379.91` -> `1380`).
   - Each flat's **Total Maintenance Amount Rs/-** is the sum of its displayed rounded-up columns so every row's arithmetic adds up visually on the printed page (e.g., `280 + 1380 = 1660`).
   - The **Common Charges Amount** summary cell in the top-right block retains 2-decimal precision (`1379.91`) so residents see the exact average alongside the rounded flat-wise charge (`1380`).
   - Stored `MonthlyBill` values in Firestore and the in-app web tables remain untouched (exact paise).

---

## Layout & Data Mapping (`Apartment` + `MonthlyBill` -> PDF)

### Header
- **Top-right date**: `Date: DD.MM.YYYY` (defaults to the export date in local time).
- **Title banner** (merged top row of Table 1):
  `<APARTMENT NAME> - MAINTENANCE FOR THE MONTH <MMM' YYYY>` (e.g., `TRINAYANI NILAYAM - MAINTENANCE FOR THE MONTH NOV' 2026`).

### Table 1: Expense Summary & Rate Calculation (7-column bordered grid)
| Left Block (Cols 1–3) | Right Block (Cols 4–7) |
| :--- | :--- |
| Header: `S.No` \| `Details` \| `Amount in RS/-` | Header: `Tanker Details` \| `No of Tankers` \| `Each Tanker Amount` \| `Total in Rs/-` |
| Rows `1..N`: All categories & `customColumns` in the `Common` (`equal` / `fixed`) group | `itemizedRates` rows for quantity-rate categories (e.g., `4` \| `650` \| `2600`). Multiple rate tiers render as consecutive rows (or `—` when none). |
| — | Blank separator row |
| — | **Water unit rate row**: `Total water Unit Rate` \| `<waterTotal>` \| `<totalUnits>` \| `<unitRate (2 decimals, e.g. 40.00)>` |
| Footer: `-` \| **Total Amount** \| **`<commonTotal>`** | **Common Charges Amount** \| **`<exactPerFlat (2 decimals, e.g. 1379.91)>`** |

> **Note on Cellar / Sub-meter deduction rows**:
> The reference sheet includes `Cellar Water Meter readings` and `102 Total water meter Readings` rows. `MonthlyBill.meterReadings` currently stores one `{ previous, current }` pair per flat without separate sub-meter deductions.
> - **Phase 1 (this plan)**: Keep the existing `MonthlyBill` schema intact and omit those two sub-meter rows when no adjustment metadata exists.
> - **Phase 2 (optional follow-up)**: Add optional `meterAdjustments` / `billDate` fields to `MonthlyBill` and `BillEditorComponent` if cellar deductions need to be entered in-app.

### Table 2: Flat-wise Breakdown (bordered grid)
When `bill.meterReadings?.['water']` is present, render the 9-column layout from the reference sheet:
1. `S.No` (`1..N`)
2. `Flat No` (`house.number`, bold)
3. `<PREV_MONTH>- Month Water Meter Readings` (derived from `previousMonthId(bill.month)`, e.g., `OCT- Month Water Meter Readings`)
4. `<CurrMonth>- Month Water Meter Readings` (e.g., `Nov- Month Water Meter Readings`)
5. `Actual water meter readings- Difference` (`current - previous`)
6. `Tanker water Unit Rate` (water `unitPriceCents / 100`, formatted cleanly)
7. `Tanker water Unit Charges Rs/-` (`Math.ceil(waterCents / 100)`)
8. `Common Charges Rs/-` (`Math.ceil(commonCents / 100)`)
9. *(Conditional)* `Other Charges Rs/-` — shown only if the apartment has non-zero `Others` / additional group charges so standard Common + Water bills match the 9-column sheet cleanly.
10. `Total Maintenance Amount Rs/-` (sum of the rounded-up columns for the flat, bold)

**Totals footer row**:
- Sums of `Difference` (total units, bold), `Unit Charges`, `Common Charges`, optional `Other Charges`, and `Total Maintenance Amount`.

**Fallback & Footer**:
- If an apartment has no `meterReadings['water']` data, omit the meter columns and render `S.No | Flat No | <Group columns...> | Total Maintenance Amount Rs/-` using rounded-up rupee amounts.
- If `bill.comment?.trim()` is non-empty, render a compact bordered `Note:` block below Table 2.
- `jspdf-autotable` handles automatic page breaks with repeating headers for apartments with many flats.

---

## Implementation Steps (When Approved)

1. **Verify and install dependencies**
   - Check `jspdf` and `jspdf-autotable` with dependency security tooling before adding them to `package.json`.
   - Install `jspdf` and `jspdf-autotable`.

2. **Create pure PDF view-model & rounding helper (`src/app/apartment/bill-pdf-data.ts`)**
   - Define `BillPdfModel` containing header strings, top-left common rows, tanker rate rows, water rate summary, exact average common charge, flat-wise rows (with `Math.ceil` rupee rounding), column totals, and optional comment.
   - Export `roundUpRupees(cents: number): number` (`Math.ceil(Math.max(0, cents) / 100)` or `Math.ceil(cents / 100)`).
   - Ensure zero Angular/DOM imports so it can be unit-tested directly in Vitest.

3. **Create unit tests (`src/app/apartment/bill-pdf-data.spec.ts`)**
   - Test the Trinayani Nilayam reference scenario (11 flats, common total `15179`, average `1379.91` -> `1380` per flat, 4 tankers × 650 = `2600`, `65` units @ `40.00`/unit, row totals `1660`..`1380`).
   - Test multi-tier `itemizedRates`, conditional `Other Charges` column, missing water meter readings, and comments.

4. **Create PDF generator & share service (`src/app/apartment/bill-pdf.service.ts`)**
   - Dynamically import `jspdf` and `jspdf-autotable`.
   - Render A4 portrait (`unit: 'pt'` or `'mm'`), crisp `0.5pt` black/dark-gray table borders, subtle gray header shading (`#e6e6e6`), centered numeric cells, and bold totals matching the reference sheet.
   - Implement `shareOrDownloadPdf(model)` using `navigator.canShare` / `navigator.share` with `<a download>` fallback.

5. **Wire up UI (`apartment.page.ts`, `bill-summary.component.ts/.html`)**
   - Replace the placeholder in `shareBillAsPdf(bill)` in `src/app/apartment/apartment.page.ts` to build `BillPdfModel`, call `BillPdfService`, and manage loading/notice/error signals.
   - Add an optional `pdfGenerating` input to `BillSummaryComponent` to disable/indicate progress on the **Share** button while generating.

---

## Verification
- `npm test`: All unit tests pass, including `bill-pdf-data.spec.ts`.
- `npm run build`: Production build succeeds with no TypeScript errors and keeps initial bundle size under `800kB`/`1MB`.
- Manual check: Open an apartment bill, click **Share**, verify `.pdf` download on desktop and native file share on mobile, and visually compare the PDF against the reference layout.

# Maintenance Bill PDF Export – Implementation Plan

**Repository:** `Gangadhararao29/flatfolio2`

**Feature:** Generate and share monthly apartment maintenance bills as PDF.

**Reference:** Trinayani Nilayam – November 2026 maintenance sheet.

**Primary integration:** `shareBillAsPdf()` in `src/app/apartment/apartment.page.ts`.

---

# 1. Objective

Implement the existing Share PDF functionality to generate a professional, printable A4 portrait PDF that closely matches the supplied Trinayani Nilayam maintenance sheet.

The generated PDF must contain:

1. Apartment name, billing month and export date.
2. Expense summary and common charge calculations.
3. Tanker / quantity-rate details.
4. Water unit-rate summary.
5. Flat-wise previous and current meter readings.
6. Flat-wise water, common and additional charges.
7. Rounded-up whole-rupee amounts.
8. Total maintenance amount for each flat.
9. Optional bill comments.

The PDF must support:

- Native file sharing on supported mobile browsers.
- PDF downloading on desktop browsers.
- Automatic fallback when native sharing is unavailable.
- Multiple pages for apartments with many flats.

**Important:** This is an export feature. Do not modify existing billing calculations, Firestore documents, billing workflows or the existing in-app bill presentation.

# 2. Mandatory Project Rules

Before implementing anything:

1. Inspect the existing repository and understand its Angular architecture.
2. Reuse the existing `Apartment`, `MonthlyBill`, `ChargeCategory`, `ExpenseGroup` and `RateQuantityItem` interfaces.
3. Reuse existing billing calculation functions wherever appropriate.
4. Do not duplicate billing calculation logic unnecessarily.
5. Do not modify the Firestore schema for this feature.
6. Do not change existing billing calculations or saved amounts.
7. Do not introduce unnecessary dependencies.
8. Keep PDF generation isolated from `ApartmentPage`.
9. Do not load PDF libraries into the initial application bundle.
10. Preserve existing text-sharing functionality.
11. Do not introduce hardcoded apartment names, flat numbers, expense amounts or billing months.
12. Support dynamically configured expense groups, categories and custom columns.
13. Follow existing project naming conventions, styling and testing practices.
14. Complete and verify each phase before proceeding to the next.

Do not rewrite unrelated application code.

# 3. Dependency Installation

Use:

- `jspdf`
- `jspdf-autotable`

Before installation:

1. Inspect the existing `package.json` and lockfile.
2. Check current package versions.
3. Review security advisories and dependency compatibility.
4. Check whether existing dependencies already provide PDF functionality.
5. Install compatible stable versions only after verification.

The proposed versions to evaluate are:

- `jspdf@4.2.1`
- `jspdf-autotable@5.0.9`

Verify their current registry availability and security status before installation.

Use dynamic imports inside the PDF service:

- `import('jspdf')`
- `import('jspdf-autotable')`

Do not statically import these libraries into `ApartmentPage` or other eagerly loaded application components.

The existing Angular bundle budgets must be respected:

- Warning: 800 kB.
- Error: 1 MB.

Verify the actual initial bundle size after implementation.

# 4. Proposed File Structure

Create a dedicated PDF feature folder:

```text
src/app/apartment/
│
├── bill-pdf/
│   ├── bill-pdf.model.ts
│   ├── bill-pdf-data.ts
│   ├── bill-pdf-data.spec.ts
│   ├── bill-pdf.service.ts
│   └── bill-pdf-layout.ts
│
├── bill-summary/
│   ├── bill-summary.component.ts
│   ├── bill-summary.component.html
│   └── ...
│
├── apartment.page.ts
└── ...
```

Responsibilities:

### bill-pdf.model.ts

Contains PDF-specific interfaces.

### bill-pdf-data.ts

Contains pure data transformation and calculation functions.

Converts existing `Apartment` and `MonthlyBill` objects into a PDF-ready view model.

Must not contain Angular dependencies, DOM operations, Firebase operations or PDF rendering logic.

### bill-pdf-data.spec.ts

Contains unit tests for the PDF data transformation and rounding calculations.

### bill-pdf.service.ts

Responsible for:

- Lazy-loading PDF dependencies.
- Generating PDF documents.
- Downloading PDF files.
- Sharing PDF files.
- Handling errors and browser compatibility.

### bill-pdf-layout.ts

Contains:

- Page dimensions.
- Margins.
- Table column widths.
- Font settings.
- Header styles.
- Border styles.
- Cell padding.
- Table layout configuration.

Keep layout configuration separate from data preparation.

# 5. PDF Data Model

Create a dedicated `BillPdfModel`.

It should contain the following information:

### Header

- Apartment name.
- Apartment location.
- Billing month.
- Export date.
- PDF filename.
- Document title.

### Expense summary

- Expense rows.
- Category labels.
- Group labels.
- Expense amounts.
- Common expense total.
- Exact average common charge per flat.

### Quantity-rate details

- Category label.
- Quantity.
- Unit cost in cents.
- Calculated total in cents.
- Multiple rate tiers.

### Water summary

- Previous month.
- Current month.
- Total water consumption.
- Total water charges.
- Effective unit rate.
- Unit label.

### Flat-wise information

For every flat:

- Serial number.
- Flat number.
- Previous meter reading.
- Current meter reading.
- Consumption difference.
- Water unit rate.
- Water charges.
- Common charges.
- Additional group charges.
- Final displayed maintenance amount.

### Footer

- Column totals.
- Total maintenance amount.
- Optional comment.

Use TypeScript interfaces rather than untyped objects.

All internal monetary calculations should remain in integer paise (cents). Convert to rupees only for presentation.

# 6. Data Transformation and Calculation Rules

Implement:

```typescript
buildBillPdfModel(
  apartment: Apartment,
  bill: MonthlyBill,
  exportDate: Date
): BillPdfModel;
```

Also implement:

```typescript
roundUpRupees(cents: number): number;
```

Calculation:

```typescript
Math.ceil(cents / 100);
```

Validate input values before calculations. Do not silently convert invalid or missing data into misleading monetary amounts.

## 6.1 Expense groups

The current application supports configurable expense groups.

Default groups include:

- Common
- Water
- Others

The application also supports additional custom groups.

Do not hardcode the entire PDF around only these three groups.

Use the configured apartment groups and their category relationships.

For the reference layout:

- Common group: common expenses.
- Water group: water and tanker expenses.
- Others group: additional charges.
- Additional configured groups: include them dynamically without dropping their amounts.

Include applicable custom columns in their configured groups.

Avoid double-counting categories or custom columns.

## 6.2 Common charges

Calculate the common expense total from the actual saved bill entries and custom columns belonging to the Common group.

Calculate the exact average:

```typescript
exactAverageCommonCents =
  commonTotalCents / apartment.houses.length;
```

For presentation:

```typescript
exactAverageCommonRupees =
  exactAverageCommonCents / 100;
```

Format the average to two decimal places.

Example:

```text
Common expense total = ₹15,179
Number of flats = 11

Exact average = ₹1,379.91
Rounded flat charge = ₹1,380
```

The summary section must show ₹1,379.91.

The flat-wise table must show ₹1,380.

Do not replace the original saved amounts.

## 6.3 Water charges

Read the existing:

```typescript
bill.entries
bill.usage
bill.meterReadings
bill.itemizedRates
```

Use the configured water group and its categories.

Calculate the water charge per flat from the existing saved allocation.

Do not recalculate and overwrite saved allocations using a different algorithm.

Meter consumption:

```typescript
difference = current - previous;
```

Total water consumption:

```typescript
totalUnits = sum(flat-wise consumption);
```

Effective unit rate:

```typescript
effectiveUnitRate =
  totalWaterAmountRupees / totalUnits;
```

Format the unit rate to two decimal places.

Use the existing meter-reading group and category unit labels.

Handle zero consumption without division by zero.

## 6.4 Quantity-rate / tanker details

Use:

```typescript
bill.itemizedRates
```

The existing type is:

```typescript
interface RateQuantityItem {
  quantity: number;
  unitCostCents: number;
}
```

For every applicable quantity-rate category:

```typescript
rowTotalCents =
  Math.round(quantity * unitCostCents);
```

Display multiple rate tiers as separate rows.

Example:

```text
Tanker Details | No of Tankers | Each Tanker Amount | Total

Tanker         | 4             | ₹650               | ₹2,600
```

Do not assume only one tanker rate tier exists.

Use the existing quantity-rate category identification logic.

## 6.5 Rounded-up flat-wise charges

This is a mandatory business rule.

Every flat-wise displayed group charge must be rounded upward to a whole rupee.

```typescript
Math.ceil(amountCents / 100);
```

Example:

```text
Actual common charge = ₹1,379.91
Displayed charge     = ₹1,380
```

Apply the same rule to:

- Water charges.
- Common charges.
- Other charges.
- Additional configured group charges.

The flat's total must be calculated by summing its displayed rounded-up group amounts.

```typescript
flatTotal =
  roundedWater +
  roundedCommon +
  roundedOther +
  roundedAdditionalGroups;
```

This ensures the displayed row arithmetic is correct.

The footer must sum the displayed rounded-up values, not silently substitute the original exact paise totals.

The original `MonthlyBill` values must remain unchanged.

# 7. PDF Layout

Use A4 portrait orientation.

The PDF should closely resemble the uploaded maintenance sheet: simple, formal, readable and table-focused.

Avoid unnecessary decorative elements, oversized headings, colorful backgrounds or dashboard-style cards.

Use:

- White background.
- Black or dark-grey text.
- Thin dark borders.
- Light-grey table headers.
- Bold totals.
- Consistent spacing.
- Readable typography.

Suggested styling:

```text
Page: A4 Portrait
Margins: 25–30 pt
Border width: 0.5 pt
Header background: #E6E6E6
Text: Dark grey / black
Font: Helvetica or another supported readable font
```

Adjust actual dimensions after rendering and visual comparison.

## 7.1 Header

At the top-right:

```text
Date: DD.MM.YYYY
```

Use the export date in local time.

Main title:

```text
<APARTMENT NAME> - MAINTENANCE FOR THE MONTH <MMM' YYYY>
```

Example:

```text
TRINAYANI NILAYAM - MAINTENANCE FOR THE MONTH NOV' 2026
```

The title should span the width of the first table.

## 7.2 Table 1 – Expense Summary and Rate Calculation

Create a bordered seven-column grid.

Left section: three columns.

```text
S.No | Details | Amount in Rs/-
```

Right section: four columns.

```text
Tanker Details | No of Tankers |
Each Tanker Amount | Total in Rs/-
```

The left section should contain applicable common expense categories and custom columns.

Example:

```text
1 | Watchman Salary       | 7000
2 | Manjeera Water Bill   | 4242
3 | Electricity Bill      | 1817
4 | Paid to Garbage       | 1000
5 | Additional Expense   | 1000
6 | Cellar Water Amount  | 120
```

The right section should contain itemized quantity-rate rows.

Include a blank separator row.

Then show the water unit-rate summary:

```text
Total Water Unit Rate | Water Total | Total Units | Unit Rate
```

Use the actual derived values.

The bottom summary should show:

```text
Total Amount             | Common Expense Total
Common Charges Amount    | Exact Average Per Flat
```

The exact average must retain two decimal places.

Important:

- Expense rows must come from the actual saved bill.
- Do not hardcode the example expense labels or amounts.
- Multiple tanker rate tiers must be supported.
- If no rate information exists, show an appropriate dash or omit the empty detail rows.
- Do not invent missing values.

## 7.3 Cellar / Sub-meter adjustments

The reference sheet contains:

- Cellar Water Meter readings.
- Additional total water meter readings.

The current `MonthlyBill.meterReadings` structure stores one previous/current reading pair per flat and does not represent these independent adjustment rows.

For this implementation:

- Do not modify the existing Firestore schema.
- Do not invent cellar adjustments.
- Omit these rows when corresponding adjustment metadata does not exist.

Keep additional cellar/sub-meter adjustment support outside the current scope.

It can be considered as a separate future enhancement if the application later supports entering these values.

## 7.4 Table 2 – Flat-wise Breakdown

When water meter readings are available, render the meter-based table.

The standard layout contains nine columns:

1. S.No.
2. Flat No.
3. Previous Month Water Meter Readings.
4. Current Month Water Meter Readings.
5. Actual Water Meter Readings – Difference.
6. Tanker Water Unit Rate.
7. Tanker Water Unit Charges Rs/-.
8. Common Charges Rs/-.
9. Total Maintenance Amount Rs/-.

When additional charges exist, insert an additional column:

10. Other Charges Rs/-.

Additional configured expense groups must also be represented rather than silently excluded.

The column order should remain consistent across the entire table.

Previous month label must be derived from:

```typescript
previousMonthId(bill.month)
```

Example:

```text
OCT- Month Water Meter Readings
```

Current month label must be derived from the selected bill month.

Example:

```text
Nov- Month Water Meter Readings
```

Use `house.number` for flat numbers and display it in bold.

## 7.5 Other Charges Column

Display the Other Charges column only when additional charges exist and the column is relevant.

Do not create unnecessary empty columns.

If custom groups exist beyond Common, Water and Others, include them dynamically.

The standard Common + Water configuration should remain visually close to the supplied reference sheet.

## 7.6 Table Footer

Add a totals row.

It should include:

- Total consumption difference.
- Total water charges.
- Total common charges.
- Total other charges, when applicable.
- Total additional group charges, when applicable.
- Total displayed maintenance amount.

All amount totals in this footer should equal the sum of the corresponding displayed rounded-up flat values.

Use bold typography.

## 7.7 Fallback when meter readings are unavailable

If the bill does not contain water meter readings:

Do not display empty meter-reading columns.

Render a simpler table:

```text
S.No | Flat No | Group Charges... | Total Maintenance Amount
```

Generate the group columns dynamically from the configured expense groups.

Apply the same whole-rupee rounding rules.

## 7.8 Comments

If:

```typescript
bill.comment?.trim()
```

is non-empty, display:

```text
Note:
<COMMENT>
```

Place it below the flat-wise table.

Use a compact bordered block.

If no comment exists, omit the entire section.

# 8. PDF Generation Service

Implement:

```typescript
@Injectable({
  providedIn: 'root'
})
export class BillPdfService {
  async generatePdf(
    model: BillPdfModel
  ): Promise<Blob>;

  async shareOrDownloadPdf(
    model: BillPdfModel
  ): Promise<void>;
}
```

Adjust method signatures if the existing application conventions require it.

Requirements:

1. Lazy-load jsPDF.
2. Lazy-load jspdf-autotable.
3. Create A4 portrait document.
4. Render the header.
5. Render Table 1.
6. Render Table 2.
7. Render comments when present.
8. Support automatic page breaks.
9. Repeat table headers on subsequent pages.
10. Ensure tables do not overlap.
11. Add page numbers when appropriate.
12. Return a valid PDF Blob.

Use `jspdf-autotable` for the tabular sections.

For the first table, use merged cells / column spans to reproduce the seven-column layout.

For the second table, calculate appropriate widths based on the number of dynamic columns.

Do not let long category names or apartment names overflow cell boundaries.

Use wrapping where necessary.

For large apartments, prioritize readability rather than forcing every column into an unreadably small font.

If necessary, use smaller fonts and carefully adjusted cell padding.

# 9. PDF Filename

Generate filenames using:

```text
<apartment-slug>-<YYYY-MM>-maintenance.pdf
```

Example:

```text
trinayani-nilayam-2026-11-maintenance.pdf
```

Generate the slug dynamically from the apartment name.

Handle empty names and special characters safely.

# 10. Mobile Sharing and Desktop Download

Implement a reliable cross-browser flow.

First generate the PDF Blob.

Then create:

```typescript
const file = new File(
  [pdfBlob],
  filename,
  { type: 'application/pdf' }
);
```

Check whether native file sharing is supported:

```typescript
navigator.canShare?.({
  files: [file]
});
```

If supported:

```typescript
await navigator.share({
  files: [file],
  title: title,
  text: shareMessage
});
```

This should allow users to select WhatsApp, Gmail or another supported sharing application.

If native file sharing is unavailable, trigger a browser download using:

```typescript
URL.createObjectURL(pdfBlob);
```

Create a temporary anchor with the `download` attribute.

Trigger the download and clean up the anchor and object URL safely.

Additional requirements:

- Handle browsers without the Web Share API.
- Handle browsers without `navigator.canShare`.
- Check secure-context and browser API support where appropriate.
- Handle `AbortError` as user cancellation.
- Do not display an error when the user cancels native sharing.
- If sharing fails for another reason, fall back to downloading.
- If `File` construction or file sharing is unsupported, use the Blob download fallback where possible.
- Show an appropriate success notification after downloading.
- Do not report a successful share before the browser confirms it.
- Prevent duplicate concurrent PDF generation.
- Ensure all temporary resources are cleaned up.

# 11. Angular Integration

Inspect the existing:

- `ApartmentPage`
- `BillSummaryComponent`
- `BillSummaryComponent` template.

The existing Share button already triggers the placeholder:

```typescript
shareBillAsPdf()
```

Replace the placeholder with the real implementation.

Keep the integration minimal.

In `ApartmentPage`:

1. Inject `BillPdfService`.
2. Build the PDF model from the currently selected apartment and bill.
3. Call the PDF service.
4. Handle loading, success, cancellation and errors.
5. Keep the existing text-sharing action unchanged.

Add a loading signal:

```typescript
protected readonly pdfGenerating = signal(false);
```

Add an optional input to `BillSummaryComponent`:

```typescript
readonly pdfGenerating = input(false);
```

Update the existing Share button:

- Disable it while PDF generation is running.
- Show a spinner during generation.
- Change its label to something like `Generating PDF...`.
- Restore the original label after completion.
- Preserve existing button styling and responsive behavior.

Do not introduce an additional page or dialog for PDF generation.

# 12. Unit Testing

Create:

```text
bill-pdf-data.spec.ts
```

Use the repository's existing test framework and conventions.

The PDF data transformation must be tested independently of jsPDF.

Use the supplied Trinayani Nilayam November 2026 maintenance sheet as the primary reference fixture.

## 12.1 Reference test scenario

Use 11 flats:

```text
101, 201, 301, 401, 501,
102, 202, 302, 402, 502,
Pent House
```

Common expense total:

```text
₹15,179
```

Common average:

```text
₹15,179 / 11 = ₹1,379.91
```

Displayed common charge:

```text
₹1,380
```

Tanker calculation:

```text
4 × ₹650 = ₹2,600
```

Water consumption:

```text
65 units
```

Water unit rate:

```text
₹40.00
```

Water charges:

```text
65 × ₹40 = ₹2,600
```

Expected flat-wise rows:

| Flat | Water | Common | Total |
|---|---:|---:|---:|
| 101 | 280 | 1380 | 1660 |
| 201 | 240 | 1380 | 1620 |
| 301 | 120 | 1380 | 1500 |
| 401 | 200 | 1380 | 1580 |
| 501 | 320 | 1380 | 1700 |
| 102 | 720 | 1380 | 2100 |
| 202 | 160 | 1380 | 1540 |
| 302 | 160 | 1380 | 1540 |
| 402 | 200 | 1380 | 1580 |
| 502 | 200 | 1380 | 1580 |
| Pent House | 0 | 1380 | 1380 |

Expected totals:

```text
Water charges: ₹2,600
Common displayed charges: ₹15,180
Total displayed maintenance: ₹17,780
Total consumption: 65 units
```

The exact common expense remains ₹15,179.

The difference between ₹15,179 and ₹15,180 is expected because each flat's common amount is rounded up independently.

Do not modify the source expense to eliminate this difference.

## 12.2 Additional tests

Test all of the following:

### Rounding

- ₹1,379.91 becomes ₹1,380.
- Exact whole-rupee amounts remain unchanged.
- Zero remains zero.
- Multiple rounded group amounts sum correctly.

### Quantity rates

- Single tanker rate.
- Multiple tanker rate tiers.
- Zero quantity.
- Missing rate information.
- Invalid quantities.

### Meter readings

- Valid previous/current readings.
- Zero consumption.
- Missing readings.
- Multiple flats.
- Invalid reading values.
- No water meter data.

### Expense groups

- Default Common, Water and Others groups.
- Custom expense groups.
- Custom columns.
- Multiple categories in the same group.
- Missing or empty groups.
- Groups with zero amounts.

### Other scenarios

- Empty comments.
- Non-empty comments.
- Apartment with one flat.
- Apartment with many flats.
- Missing optional fields.
- Zero-value expenses.
- Large amounts.
- Different month/year combinations.

### Data integrity

Verify that building the PDF model does not modify:

- `Apartment`
- `MonthlyBill`
- `bill.entries`
- `bill.totalsCents`
- `bill.usage`
- `bill.meterReadings`
- `bill.itemizedRates`
- `bill.customColumns`

# 13. PDF Rendering and Visual Verification

After the data transformation tests pass, generate actual PDFs.

Compare the output against the supplied Trinayani Nilayam maintenance sheet.

Check:

1. Apartment name and month.
2. Export date.
3. Expense summary alignment.
4. Seven-column first table.
5. Quantity-rate details.
6. Water unit-rate row.
7. Exact common average.
8. Flat-wise meter readings.
9. Rounded-up amounts.
10. Flat-wise total arithmetic.
11. Footer totals.
12. Comments.
13. Multi-page layout.

Test at least:

- Standard 11-flat apartment.
- Apartment with additional charges.
- Apartment with no meter readings.
- Apartment with multiple quantity-rate tiers.
- Apartment with many flats.

The PDF should be printable without clipped text, overlapping borders or unreadable columns.

# 14. Verification Commands

Run the relevant project commands.

At minimum:

```bash
npm test
```

```bash
npm run build
```

Also run:

```bash
npm audit
```

Verify:

- No TypeScript errors.
- No failing unit tests.
- No new unresolved dependency vulnerabilities.
- No initial bundle budget violation.
- No broken existing billing functionality.
- No Firestore data changes.
- No regression in text sharing.

Manually test the Share button on desktop and mobile.

# 15. Implementation Phases

Follow these phases strictly.

## Phase 1 – Repository Inspection and Dependencies

Tasks:

- Inspect package configuration.
- Inspect existing PDF dependencies, if any.
- Inspect Angular bundle budgets.
- Inspect existing models and calculations.
- Verify package security and compatibility.
- Install required dependencies.

Deliverable:

Dependencies installed and repository ready.

Verification:

- Dependency installation succeeds.
- Existing application builds.

## Phase 2 – PDF Data Model

Tasks:

- Create `bill-pdf.model.ts`.
- Create `bill-pdf-data.ts`.
- Implement `buildBillPdfModel()`.
- Implement `roundUpRupees()`.
- Implement dynamic group mapping.
- Implement common and water summaries.
- Implement quantity-rate mapping.
- Implement flat-wise rounded calculations.
- Implement dynamic additional charge columns.
- Implement optional comment mapping.

Deliverable:

A complete PDF-ready model without any PDF rendering dependency.

Verification:

Inspect the generated model using the reference fixture.

Do not start PDF rendering until this phase is correct.

## Phase 3 – Unit Tests

Tasks:

- Create `bill-pdf-data.spec.ts`.
- Add reference-sheet test fixture.
- Test all calculation scenarios.
- Test group mapping.
- Test conditional columns.
- Test missing meter readings.
- Test data immutability.

Deliverable:

Reliable, independently tested PDF data transformation.

Verification:

All tests pass.

## Phase 4 – PDF Generation

Tasks:

- Create `bill-pdf.service.ts`.
- Create `bill-pdf-layout.ts`.
- Implement lazy dependency imports.
- Generate A4 portrait PDF.
- Implement Table 1.
- Implement Table 2.
- Implement conditional columns.
- Implement footer totals.
- Implement optional comments.
- Implement repeating headers and page breaks.
- Implement page numbering.

Deliverable:

A downloadable, correctly formatted PDF Blob.

Verification:

Visually compare generated PDF with the reference sheet.

## Phase 5 – Sharing and Download

Tasks:

- Implement filename generation.
- Implement File creation.
- Implement native sharing.
- Implement download fallback.
- Implement cancellation handling.
- Implement error handling.
- Implement cleanup.

Deliverable:

Working mobile sharing and desktop downloading.

Verification:

Test supported and unsupported browser scenarios.

## Phase 6 – Angular Integration

Tasks:

- Inject `BillPdfService`.
- Replace the existing placeholder.
- Add loading state.
- Update `BillSummaryComponent` input.
- Update Share button loading UI.
- Preserve existing text sharing.
- Handle notices and errors.

Deliverable:

Fully integrated PDF sharing feature.

Verification:

Generate PDF from the actual selected apartment bill.

## Phase 7 – Final Regression and Release Verification

Tasks:

- Run all unit tests.
- Run production build.
- Run dependency audit.
- Verify bundle budgets.
- Test desktop download.
- Test mobile sharing.
- Test multi-page documents.
- Compare output against the reference sheet.
- Verify existing billing functionality.

Deliverable:

Production-ready PDF export feature.

# 16. Acceptance Criteria

The feature is complete only when all the following conditions are satisfied.

- [ ] PDF matches the reference maintenance sheet layout.
- [ ] A4 portrait document.
- [ ] Apartment name and billing month are dynamic.
- [ ] Export date is correct.
- [ ] Expense summary is accurate.
- [ ] Multiple quantity-rate tiers are supported.
- [ ] Water unit rate is calculated correctly.
- [ ] Exact common average is shown with two decimals.
- [ ] Flat-wise charges use ceiling-based whole-rupee rounding.
- [ ] Flat totals equal the sum of their displayed rounded charges.
- [ ] Additional expense columns are conditional.
- [ ] Custom expense groups are supported.
- [ ] Missing meter readings are handled.
- [ ] Comments are included when present.
- [ ] Large apartments support multiple PDF pages.
- [ ] Table headers repeat across pages.
- [ ] Native mobile sharing works where supported.
- [ ] Desktop downloading works.
- [ ] Sharing cancellation does not produce an error.
- [ ] Loading state works correctly.
- [ ] Existing text sharing remains functional.
- [ ] Firestore schema and saved billing values remain unchanged.
- [ ] All relevant unit tests pass.
- [ ] Production build succeeds.
- [ ] Initial bundle remains within existing budgets.

# 17. Out of Scope

Do not implement the following as part of this task:

- Firestore schema changes.
- Cellar/sub-meter adjustment entry functionality.
- New billing categories.
- Changes to existing billing allocation algorithms.
- Changes to in-app bill presentation.
- New sharing screens.
- New backend services.
- Unrelated UI redesigns.
- Changes to existing payment tracking.

These can be discussed separately if required.

# 18. Instructions for the Coding Agent

Work phase by phase.

Before starting each phase:

1. Inspect the relevant existing implementation.
2. Identify the files that need modification.
3. Avoid unrelated refactoring.

After each phase:

1. Summarize files created or modified.
2. Explain the implementation.
3. Report tests and build results.
4. Report any issues or assumptions.
5. Wait for review before moving to the next phase.

Do not mark a phase complete just because the code has been written.

A phase is complete only after its verification criteria pass.

Do not silently change the requirements or introduce additional features.

**Final goal:** A reliable, maintainable, mobile-friendly PDF export that reproduces the supplied apartment maintenance sheet while preserving the application's existing billing data and calculations.
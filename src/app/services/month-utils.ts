export function isValidMonthId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function currentMonthId(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function nextMonthId(date = new Date()): string {
  return currentMonthId(new Date(date.getFullYear(), date.getMonth() + 1, 1));
}

export function previousMonthId(date = new Date()): string {
  return currentMonthId(new Date(date.getFullYear(), date.getMonth() - 1, 1));
}

export function nextBillMonthId(
  existingMonths: readonly string[],
  startMonth: string,
  date = new Date(),
): string {
  const monthsWithBills = new Set(existingMonths);
  const editableMonths = [previousMonthId(date), currentMonthId(date), nextMonthId(date)];
  return editableMonths.find((month) => month >= startMonth && !monthsWithBills.has(month))
    ?? nextMonthId(date);
}

export function isEditableMonthId(month: string, date = new Date()): boolean {
  return isValidMonthId(month)
    && [previousMonthId(date), currentMonthId(date), nextMonthId(date)].includes(month);
}

export function monthRangeDescending(startMonth: string, endMonth: string): string[] {
  if (!isValidMonthId(startMonth) || !isValidMonthId(endMonth) || startMonth > endMonth) {
    return [];
  }

  const [startYear, startNumber] = startMonth.split('-').map(Number);
  const [endYear, endNumber] = endMonth.split('-').map(Number);
  const startIndex = startYear * 12 + startNumber - 1;
  const endIndex = endYear * 12 + endNumber - 1;
  const months: string[] = [];

  for (let index = endIndex; index >= startIndex; index -= 1) {
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
  }
  return months;
}

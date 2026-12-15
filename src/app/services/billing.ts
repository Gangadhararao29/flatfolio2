export function parseCentsInput(
  input: string | number | null | undefined,
  field: string,
): number {
  const normalized = input == null ? '' : String(input).trim();
  if (!normalized) {
    return 0;
  }

  const amount = Number(normalized);
  const cents = Math.round((amount + Number.EPSILON) * 100);
  if (!Number.isFinite(amount) || !Number.isSafeInteger(cents)) {
    throw new Error(`${field} must be a valid amount.`);
  }
  return cents;
}

export function calculateMeterUsage(
  previousInput: string | number | null | undefined,
  currentInput: string | number | null | undefined,
  field: string,
): number {
  const previous = previousInput == null || String(previousInput).trim() === ''
    ? 0
    : Number(previousInput);
  const current = currentInput == null || String(currentInput).trim() === ''
    ? Number.NaN
    : Number(currentInput);

  if (!Number.isFinite(previous) || previous < 0) {
    throw new Error(`${field} previous reading must be a non-negative number.`);
  }
  if (!Number.isFinite(current) || current < 0) {
    throw new Error(`Enter a valid current reading for ${field}.`);
  }
  if (current < previous) {
    throw new Error(`The current reading cannot be less than the previous reading for ${field}.`);
  }
  return current - previous;
}

export function shouldReverseRemainders(month?: string | null): boolean {
  if (!month) {
    return false;
  }
  const match = /^\d{4}-(\d{2})$/.exec(month.trim());
  if (!match) {
    return false;
  }
  const monthNumber = Number(match[1]);
  return Number.isInteger(monthNumber) && monthNumber % 2 === 0;
}

export function allocateEqually(
  totalCents: number,
  houseIds: string[],
  reverseRemainders = false,
): Record<string, number> {
  if (!Number.isSafeInteger(totalCents)) {
    throw new Error('The bill total must be a valid amount.');
  }
  if (houseIds.length === 0) {
    throw new Error('Add at least one flat before entering a monthly bill.');
  }

  const sign = Math.sign(totalCents);
  const absoluteTotal = Math.abs(totalCents);
  const base = Math.floor(absoluteTotal / houseIds.length);
  const remaining = absoluteTotal - base * houseIds.length;
  return Object.fromEntries(
    houseIds.map((houseId, index) => {
      const extra = reverseRemainders ? index >= houseIds.length - remaining : index < remaining;
      const amount = (base + (extra ? 1 : 0)) * sign;
      return [houseId, amount];
    }),
  );
}

export function allocateByUsage(
  totalCents: number,
  usage: Record<string, number>,
  houseIds: string[],
  reverseRemainders = false,
): Record<string, number> {
  if (!Number.isSafeInteger(totalCents)) {
    throw new Error('The bill total must be a valid amount.');
  }
  if (houseIds.length === 0) {
    throw new Error('Add at least one flat before entering a monthly bill.');
  }

  const usageTotal = houseIds.reduce((sum, houseId) => sum + usage[houseId], 0);
  if (!Number.isFinite(usageTotal) || (totalCents !== 0 && usageTotal <= 0)) {
    throw new Error('Enter non-zero usage for at least one flat to allocate this expense.');
  }
  if (usageTotal === 0) {
    return Object.fromEntries(houseIds.map((houseId) => [houseId, 0]));
  }

  const sign = Math.sign(totalCents);
  const absoluteTotal = Math.abs(totalCents);
  const allocations = houseIds.map((houseId, index) => {
    const exact = (absoluteTotal * usage[houseId]) / usageTotal;
    return { houseId, index, amount: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let remaining = absoluteTotal - allocations.reduce((sum, item) => sum + item.amount, 0);
  allocations
    .slice()
    .sort(
      (left, right) =>
        right.fraction - left.fraction
        || (reverseRemainders ? right.index - left.index : left.index - right.index),
    )
    .forEach((item) => {
      if (remaining > 0) {
        const allocation = allocations.find((candidate) => candidate.houseId === item.houseId);
        if (allocation) {
          allocation.amount += 1;
          remaining -= 1;
        }
      }
    });
  return Object.fromEntries(allocations.map((item) => [item.houseId, item.amount * sign]));
}

import { ApartmentFundCharge } from '../models/models';

export function parseRupeesToPaise(input: string | number): number {
  const raw = String(input ?? '').trim().replace(/,/g, '');
  if (!raw) {
    throw new Error('Enter an amount.');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new Error('Enter a valid non-negative amount with up to 2 decimal places.');
  }
  const [rupeesPart, paisePart = ''] = raw.split('.');
  const rupees = Number(rupeesPart);
  const paise = Number(paisePart.padEnd(2, '0'));
  const total = rupees * 100 + paise;
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new Error('Amount is out of range.');
  }
  return total;
}

export function formatPaiseAsRupees(paise: number, options?: { currency?: boolean }): string {
  const safePaise = Number.isSafeInteger(paise) ? paise : Math.round(paise || 0);
  const isNegative = safePaise < 0;
  const abs = Math.abs(safePaise);
  const rupees = Math.floor(abs / 100);
  const remPaise = abs % 100;
  const formattedRupees = new Intl.NumberFormat('en-IN').format(rupees);
  const body = remPaise > 0
    ? `${formattedRupees}.${String(remPaise).padStart(2, '0')}`
    : formattedRupees;
  const prefix = isNegative ? '-' : '';
  return options?.currency ? `${prefix}₹${body}` : `${prefix}${body}`;
}

export function sumFundChargesPaise(charges: ReadonlyArray<Pick<ApartmentFundCharge, 'amountPaise'>>): number {
  return charges.reduce((total, charge) => {
    const amount = Number.isSafeInteger(charge.amountPaise) ? charge.amountPaise : 0;
    return total + amount;
  }, 0);
}

export function calculateRemainingFundPaise(
  totalAmountPaise: number,
  charges: ReadonlyArray<Pick<ApartmentFundCharge, 'amountPaise'>>,
): number {
  const safeTotal = Number.isSafeInteger(totalAmountPaise) ? totalAmountPaise : 0;
  return safeTotal - sumFundChargesPaise(charges);
}

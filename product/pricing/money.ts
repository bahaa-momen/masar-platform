import { formatNumber } from '../../src/lib/format';

/** A price or an amount: whole numbers as they are, otherwise two decimals (16.20 stays 16.20, never rounded to 16). */
export const formatMoney = (n: number, fmt: Parameters<typeof formatNumber>[1]): string => formatNumber(n, fmt, Number.isInteger(n) ? 0 : 2);

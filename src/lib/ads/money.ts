import { APP_FORMAT_LOCALE } from '@/lib/i18n/format-locale'

/** Whole amounts, and coins only where they matter: under ten. */
export function adMoney(currency: string) {
  return (value: number) =>
    new Intl.NumberFormat(APP_FORMAT_LOCALE, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: value > 0 && value < 10 ? 2 : 0,
    }).format(value)
}

export const currencySymbol = (currency: string) =>
  new Intl.NumberFormat(APP_FORMAT_LOCALE, { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')
    ?.value ?? currency

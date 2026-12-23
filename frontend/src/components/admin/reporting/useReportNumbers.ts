import { useI18n } from 'vue-i18n'

/** Numbers the way the reader's language writes them: "2.002" and "75,9 %" in German. */
export function useReportNumbers() {
  const { locale } = useI18n()

  const formatCount = (value: number): string => new Intl.NumberFormat(locale.value).format(value)

  /** A rate the API sends in percent, 0 to 100. */
  const formatRate = (rate: number): string =>
    new Intl.NumberFormat(locale.value, {
      style: 'percent',
      maximumFractionDigits: 1,
    }).format(rate / 100)

  return { formatCount, formatRate }
}

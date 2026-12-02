import { language } from '../../i18n/messages';

/** Always follow the language selected in InFlight. Keep the device's local time zone. */
export const appDateFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, options);
export const appDateString = (ms: number) => new Date(ms).toLocaleDateString(language);
export const appNumberFormat = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat(language, options);

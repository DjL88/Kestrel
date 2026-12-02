import assert from 'node:assert/strict';
import { test } from 'node:test';

test('V3 formatters follow German selected in the app on a device set to US English', async () => {
  const localStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => key === 'kestrel-language' ? 'de' : null } });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'en-US', languages: ['en-US'] } });
    const { language } = await import('../../i18n/messages');
    assert.equal(language, 'de');
    assert.equal(globalThis.navigator.language, 'en-US');

    const { shareSaid } = await import('./Histogram');
    assert.match(shareSaid(0.015), /1,5/, 'histogram fractional clipping');

    const { appDateFormat, appDateString, appNumberFormat } = await import('./displayFormat');
    const local = new Date(2026, 11, 2, 21, 5).getTime();
    const clock = appDateFormat({ hour: '2-digit', minute: '2-digit' });
    assert.equal(clock.format(local), '21:05', 'capture time');
    assert.equal(clock.resolvedOptions().timeZone, new Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.equal(appDateFormat({ dateStyle: 'long' }).format(local), '2. Dezember 2026', 'account date');
    assert.equal(appDateString(local), '2.12.2026', 'consent and client-link dates');
    assert.equal(appNumberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(1.5), '1,5', 'video seconds');
  } finally {
    if (localStorage) Object.defineProperty(globalThis, 'localStorage', localStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

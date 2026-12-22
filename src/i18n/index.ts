/**
 * i18next 国际化配置
 */

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';
import en from './locales/en.json';
import de from './locales/de.json';
import ru from './locales/ru.json';
import vi from './locales/vi.json';
import ko from './locales/ko.json';
import tr from './locales/tr.json';
import errorsDe from './locales/errors.de.json';
import errorsEn from './locales/errors.en.json';
import overviewDe from './locales/overview.de.json';
import overviewEn from './locales/overview.en.json';
import usageDe from './locales/usage.de.json';
import usageEn from './locales/usage.en.json';
import { getInitialLanguage } from '@/utils/language';

i18n.use(initReactI18next).init({
  resources: {
    'zh-CN': { translation: zhCN },
    'zh-TW': { translation: zhTW },
    en: { translation: en, errors: errorsEn, overview: overviewEn, usage: usageEn },
    de: { translation: de, errors: errorsDe, overview: overviewDe, usage: usageDe },
    ru: { translation: ru },
    vi: { translation: vi },
    ko: { translation: ko },
    tr: { translation: tr },
  },
  lng: getInitialLanguage(),
  // The errors, overview and usage texts exist in German and English only.
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false, // React 已经转义
  },
  react: {
    useSuspense: false,
  },
});

export default i18n;

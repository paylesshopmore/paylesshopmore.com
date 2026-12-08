// The locale to write dates in, for the language the visitor picked.
//
// Intl does not know Papiamentu ("pap"): given that code it silently uses the
// computer's own language. Curaçao Dutch is the closest it has.

const LOCALES = { nl: 'nl-NL', en: 'en-GB', pap: 'nl-CW' };

let current = 'nl';

/** Called by LanguageProvider, so helpers outside React follow the choice too. */
export function setDateLanguage(language) {
  current = language;
}

export function dateLocale(language = current) {
  return LOCALES[language] ?? 'nl-NL';
}

/** For pages that give Intl the language code itself: only "pap" needs swapping. */
export function intlLanguage(language) {
  return language === 'pap' ? 'nl-CW' : language;
}

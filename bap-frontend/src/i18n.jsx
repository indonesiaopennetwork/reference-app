import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import id from './locales/id.js'

// Shared with bpp-frontend/src/i18n.jsx: keep the two copies in step,
// except that this buyer copy has no first-visit language chooser: a
// visitor goes straight in, in their browser's language, and switches with
// EN | ID in the header.
//
// English / Bahasa Indonesia. The English text is the key: t('Create Catalog')
// looks it up in locales/id.js and falls back to the English when a string
// has no translation yet. {name} placeholders are filled from vars:
//   t('{count} products', { count: 3 })
// rich() renders <b>…</b> in a translated string as bold, for sentences
// that emphasise a button name:
//   rich(t('Click <b>Publish</b> and confirm.'))

export const LANGS = [
  { code: 'en', label: 'English', short: 'EN', locale: 'en-GB' },
  { code: 'id', label: 'Bahasa Indonesia', short: 'ID', locale: 'id-ID' },
]
const DICTS = { en: {}, id }
const STORAGE_KEY = 'lang'

function storedLang() {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return DICTS[v] ? v : null
  } catch { return null }
}

function translate(lang, text, vars) {
  let s = DICTS[lang]?.[text] ?? text
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m))
  return s
}

// browserLang: Bahasa Indonesia when the browser prefers it, else English.
function browserLang() {
  try {
    const prefs = navigator.languages?.length ? navigator.languages : [navigator.language]
    return prefs.some(l => /^id\b|^in\b/i.test(l || '')) ? 'id' : 'en'
  } catch { return 'en' }
}

const I18nContext = createContext({
  lang: 'en', locale: 'en-GB', setLang: () => {}, t: (s, v) => translate('en', s, v),
})

export function I18nProvider({ children }) {
  // First visit: the browser's language, until EN | ID is used.
  const [lang, setLang] = useState(() => storedLang() || browserLang())

  const chooseLang = useCallback(code => {
    if (!DICTS[code]) return
    setLang(code)
    try { localStorage.setItem(STORAGE_KEY, code) } catch { /* storage blocked */ }
  }, [])

  // Tell the browser (and Chrome's translate offer) which language is shown.
  useEffect(() => { document.documentElement.lang = lang }, [lang])

  const value = useMemo(() => ({
    lang, setLang: chooseLang,
    locale: LANGS.find(l => l.code === lang).locale,
    t: (text, vars) => translate(lang, text, vars),
  }), [lang, chooseLang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export const useI18n = () => useContext(I18nContext)

// For code outside components (formatters, alerts) -- the current choice.
export function currentLang() { return storedLang() || browserLang() }
export function tNow(text, vars) { return translate(currentLang(), text, vars) }
export function localeNow() { return LANGS.find(l => l.code === currentLang()).locale }

export function rich(text) {
  return text.split(/(<b>.*?<\/b>)/g).filter(Boolean).map((part, i) =>
    part.startsWith('<b>') ? <b key={i}>{part.slice(3, -4)}</b> : part)
}

// EN | ID switch for the header / sidebar.
export function LanguageToggle({ className = '' }) {
  const { lang, setLang, t } = useI18n()
  return (
    <fieldset aria-label={t('Language')} data-tour="language"
      className={`inline-flex shrink-0 rounded-lg border border-white/10 overflow-hidden text-[11px] font-bold ${className}`}>
      {LANGS.map(l => (
        <button key={l.code} type="button" onClick={() => setLang(l.code)} aria-pressed={lang === l.code}
          title={l.label}
          className={`px-2 py-1.5 transition-colors ${lang === l.code ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-500 hover:text-slate-200'}`}>
          {l.short}
        </button>
      ))}
    </fieldset>
  )
}

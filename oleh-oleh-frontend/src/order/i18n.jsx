/* eslint-disable react-refresh/only-export-components -- the provider, its hook and LANGS stay together, as in bap-frontend */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import id from './locale-id.js'

// Oleh-oleh's languages (from bap-frontend's i18n.jsx, this page's strings
// only, in locale-id.js): a visitor goes straight in, in their browser's
// language, and switches with EN | ID in the header.
//
// English / Bahasa Indonesia. The English text is the key: t('Create Catalog')
// looks it up in locale-id.js and falls back to the English when a string
// has no translation yet. {name} placeholders are filled from vars:
//   t('{count} products', { count: 3 })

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

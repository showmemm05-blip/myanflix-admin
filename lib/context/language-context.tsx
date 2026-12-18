"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { LANGUAGE_STORAGE_KEY, translations, type Language, type TranslationShape } from "@/lib/i18n/translations";

// Admins already reading this app in English shouldn't have the UI silently
// switch on them — default stays English, Burmese is an opt-in via the
// switcher (unlike userwebsite, which defaults to "mm" for its consumer
// audience).
const DEFAULT_LANGUAGE: Language = "en";

interface LanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  /** Nested translation tree for the active language — e.g. `t.nav.dashboard`, fully typed. */
  t: TranslationShape;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Starts at the real default on both server and client, then syncs to
  // whatever was previously chosen once mounted — avoids a hydration
  // mismatch from reading localStorage during the initial render.
  const [language, setLanguageState] = useState<Language>(DEFAULT_LANGUAGE);

  useEffect(() => {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    // Reading localStorage (an external system) after mount is the point:
    // doing it during render would make the server and client HTML differ.
    // It runs once, on mount, so there is no cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored === "en" || stored === "mm") setLanguageState(stored);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "mm" ? "my" : "en";
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  }, []);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t: translations[language] }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useLanguage must be used within a LanguageProvider");
  return ctx;
}

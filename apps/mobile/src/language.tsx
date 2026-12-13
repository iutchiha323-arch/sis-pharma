// The language of the app (task 3.15.4): loads the remembered choice, applies its direction, and remembers a new one.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { loadLanguage, saveLanguage, shellWords, stateWords, type AppLanguage } from "@sis/ui";
import { Button } from "./components/Button";
import { NoticeCard } from "./auth/Notice";
import { applyLayoutDirection, type LayoutDirection } from "./rtl";
import { deviceStore } from "./secret-store";

interface LanguageValue {
  readonly language: AppLanguage;
  readonly restartNeeded: boolean;
  readonly saveFailed: boolean;
  readonly setLanguage: (language: AppLanguage) => void;
}

const LanguageContext = createContext<LanguageValue | null>(null);

export function LanguageProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<{ language: AppLanguage; direction: LayoutDirection } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void loadLanguage(deviceStore).then((language) => {
      if (active) setState({ language, direction: applyLayoutDirection(language) });
    });
    return () => { active = false; };
  }, []);

  const setLanguage = useCallback((language: AppLanguage) => {
    setState({ language, direction: applyLayoutDirection(language) });
    void saveLanguage(deviceStore, language).then((ok) => setSaveFailed(!ok));
  }, []);

  if (state === null) return null;
  return (
    <LanguageContext.Provider value={{ language: state.language, restartNeeded: state.direction.restartNeeded, saveFailed, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageValue {
  const value = useContext(LanguageContext);
  if (value === null) throw new Error("useLanguage must be used inside LanguageProvider");
  return value;
}

/** The shared words (states, connectivity, lists, feedback) in the current language. */
export function useWords() {
  return stateWords(useLanguage().language);
}

export function LanguageSwitcher() {
  const { language, setLanguage, saveFailed } = useLanguage();
  const words = shellWords(language);
  return (
    <>
      <Button label={words.switchTo} variant="secondary" onPress={() => setLanguage(language === "en" ? "ar" : "en")} fullWidth />
      {saveFailed ? <NoticeCard notice={{ status: "warning", text: words.saveFailed }} /> : null}
    </>
  );
}

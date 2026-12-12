// The appearance mode of the app (task 3.3). The ONLY file of the app that calls getColors.
// It loads the remembered mode before showing anything, gives every screen the colors of the current mode,
// and remembers a new choice. The decisions (default, damaged value, order of saves) are in @sis/ui theme-preference.ts and are tested there.
// The choice is a preference, not a secret: it uses the raw device store, never the secret vault.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StatusBar, View } from "react-native";
import { DEFAULT_THEME_MODE, createThemeSaver, getColors, loadThemeMode, statusBarStyleFor, type ColorTokens, type ThemeMode } from "@sis/ui";
import { deviceStore } from "./secret-store";

export interface ThemeContextValue {
  readonly mode: ThemeMode;
  readonly colors: Readonly<ColorTokens>;
  /** True when the last attempt to remember the choice failed: it applies now but will not survive a restart. */
  readonly saveFailed: boolean;
  readonly setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const saver = createThemeSaver(deviceStore);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [ready, setReady] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const chosen = useRef(false);

  useEffect(() => {
    let active = true;
    void loadThemeMode(deviceStore).then((result) => {
      if (!active) return;
      if (!chosen.current) setModeState(result.mode);
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    chosen.current = true;
    setModeState(next);
    void saver.save(next).then((ok) => setSaveFailed(!ok));
  }, []);

  const colors = useMemo(() => getColors(mode), [mode]);
  const value = useMemo<ThemeContextValue>(() => ({ mode, colors, saveFailed, setMode }), [mode, colors, saveFailed, setMode]);

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar barStyle={statusBarStyleFor(mode)}  />
      {ready ? children : <View style={{ flex: 1, backgroundColor: colors.background }} />}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error("useTheme must be used inside ThemeProvider");
  return value;
}

/** Styles that follow the mode. `make` must be a module-level function, so the styles are rebuilt only when the mode changes. */
export function useThemedStyles<T>(make: (colors: Readonly<ColorTokens>) => T): T {
  const { colors } = useTheme();
  return useMemo(() => make(colors), [make, colors]);
}

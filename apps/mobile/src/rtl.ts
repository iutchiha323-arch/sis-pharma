// Applies the layout direction of the app language (task 3.2). The only file that touches I18nManager.
// Android keeps the direction chosen by forceRTL for the NEXT start of the app, so the very first launch on a phone
// whose system language is not Arabic can still be left to right. `restartNeeded` says so; nothing hides it.
import { I18nManager } from "react-native";
import { isRtlLanguage } from "@sis/ui";

export interface LayoutDirection {
  readonly rtl: boolean;
  readonly restartNeeded: boolean;
}

export function applyLayoutDirection(language: string): LayoutDirection {
  const rtl = isRtlLanguage(language);
  I18nManager.allowRTL(rtl);
  I18nManager.forceRTL(rtl);
  return { rtl, restartNeeded: I18nManager.isRTL !== rtl };
}

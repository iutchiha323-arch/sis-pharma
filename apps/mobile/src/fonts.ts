// Loads the Arabic font (task 3.2). The only file that imports expo-font or the font package.
// The keys are the family names of @sis/ui, so a token and its font file cannot drift apart.
import { useFonts } from "expo-font";
import { Cairo_400Regular, Cairo_500Medium, Cairo_600SemiBold, Cairo_700Bold } from "@expo-google-fonts/cairo";
import { fontFamily } from "@sis/ui";

export type FontState = "loading" | "ready" | "error";

export function useAppFonts(): FontState {
  const [loaded, error] = useFonts({
    [fontFamily.regular]: Cairo_400Regular,
    [fontFamily.medium]: Cairo_500Medium,
    [fontFamily.semibold]: Cairo_600SemiBold,
    [fontFamily.bold]: Cairo_700Bold,
  });
  if (error) return "error";
  return loaded ? "ready" : "loading";
}

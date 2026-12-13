// The platform the app runs on (task 3.16.1). The ONLY file of the app that reads Platform.OS: the rules are in @sis/ui (web-platform.ts).
// An unsupported system gives null, and then the app can provide nothing and shows the limits. Nothing here is a security claim.
import { Platform } from "react-native";
import { capabilitiesOf, needsLimitNotice, platformFromOs, sessionTokenHome, windowsShellOf, type AppPlatform, type Capabilities, type SessionTokenHome } from "@sis/ui";

export const currentPlatform: AppPlatform | null = platformFromOs(Platform.OS, windowsShellOf(globalThis)); // inside the Windows app (3.18.1) a web page is the Windows platform
export const currentCapabilities: Capabilities = capabilitiesOf(currentPlatform);
/** True when the screens must show the limits of this platform (web and unknown systems). */
export const showsLimitNotice: boolean = needsLimitNotice(currentPlatform);
/** Where the session token lives on this platform: the secret store (Android), memory only (web), or nowhere (unknown system). */
export const currentSessionTokenHome: SessionTokenHome = sessionTokenHome(currentPlatform);

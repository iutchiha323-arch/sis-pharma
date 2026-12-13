// The platform the app runs on (task 3.16.1). The ONLY file of the app that reads Platform.OS: the rules are in @sis/ui (web-platform.ts).
// An unsupported system gives null, and then the app can provide nothing and shows the limits. Nothing here is a security claim.
import { Platform } from "react-native";
import { capabilitiesOf, needsLimitNotice, platformFromOs, type AppPlatform, type Capabilities } from "@sis/ui";

export const currentPlatform: AppPlatform | null = platformFromOs(Platform.OS);
export const currentCapabilities: Capabilities = capabilitiesOf(currentPlatform);
/** True when the screens must show the limits of this platform (web and unknown systems). */
export const showsLimitNotice: boolean = needsLimitNotice(currentPlatform);

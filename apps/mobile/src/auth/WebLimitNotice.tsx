// The limits of the web version, shown on the first screens (task 3.16.6): the sign-in and the owner setup, which share AuthLayout.
// The words and the choice of lines are in @sis/ui (web-platform.ts, 3.16.1 to 3.16.5): what the platform cannot provide is said before anyone
// types a password. On Android the notice does not exist (the platform provides everything it lists). It never says the data is encrypted.
import { webLimitLines, webLimitWords } from "@sis/ui";
import { useLanguage } from "../language";
import { currentPlatform, showsLimitNotice } from "../platform";
import { Card, CardText } from "../components/Card";

export function WebLimitNotice() {
  const { language } = useLanguage();
  if (!showsLimitNotice) return null;
  const words = webLimitWords(language);
  return (
    <Card status="warning" elevation="none">
      <CardText role="label">{currentPlatform === "windows" ? words.windowsTitle : words.title}</CardText>
      {webLimitLines(currentPlatform, language).map((line) => (
        <CardText key={line} role="bodySmall">{`• ${line}`}</CardText>
      ))}
    </Card>
  );
}

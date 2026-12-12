// One message of the first screens: a status card whose words say what it is, announced to screen readers when it appears.
import { View } from "react-native";
import type { Notice as NoticeData } from "@sis/ui";
import { Card, CardText } from "../components/Card";

export function NoticeCard({ notice }: { readonly notice: NoticeData | null }) {
  if (notice === null) return null;
  return (
    <View accessibilityLiveRegion="polite">
      <Card status={notice.status} elevation="none"><CardText role="bodySmall">{notice.text}</CardText></Card>
    </View>
  );
}

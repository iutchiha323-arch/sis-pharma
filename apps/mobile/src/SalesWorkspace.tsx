// Task 4.24.4.2. POS and read-only sales-history tabs. POS stays mounted so switching tabs does not discard its in-memory cart.
import { useState } from "react";
import { View } from "react-native";
import { posScreenWords, salesHistoryWords, space } from "@sis/ui";
import type { Storage } from "@sis/db";
import { useLanguage } from "./language";
import { Button } from "./components/Button";
import { PosScreen } from "./PosScreen";
import { SalesHistoryScreen } from "./SalesHistoryScreen";

type Panel = "pos" | "history";

export function SalesWorkspace({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const [panel, setPanel] = useState<Panel>("pos");
  const posWords = posScreenWords(language);
  const historyWords = salesHistoryWords(language);

  return (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        <Button label={panel === "pos" ? `${posWords.title} ✓` : posWords.title}
          variant={panel === "pos" ? "primary" : "secondary"} onPress={() => setPanel("pos")} />
        <Button label={panel === "history" ? `${historyWords.title} ✓` : historyWords.title}
          variant={panel === "history" ? "primary" : "secondary"} onPress={() => setPanel("history")} />
      </View>
      <View style={{ display: panel === "pos" ? "flex" : "none" }}>
        <PosScreen storage={storage} />
      </View>
      {panel === "history" ? <SalesHistoryScreen storage={storage} /> : null}
    </View>
  );
}

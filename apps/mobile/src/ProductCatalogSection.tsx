// Task 4.7.5. The link between ONE product and the medicine catalog, inside the product's edit form (a new product is saved first).
// Linking only sets which catalog entry the product points to: nothing is copied into the product, and stock, prices and units are untouched.
// The core checks the permission (`products.manage`), the stale-copy rule and that the entry is active, and saves in one transaction.
// The picker offers only ACTIVE entries. Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  getProductCatalogLink, linkProductToCatalogEntry, searchDrugCatalog, unlinkProductFromCatalogEntry,
  type DrugPage, type DrugSummary, type ProductCatalogLink,
} from "@sis/core";
import type { Storage } from "@sis/db";
import { drugOptionLabel, drugSourceLabel, errorCodeOf, layout, productCatalogWords } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  readonly productId: string;
  /** The product changed (its version moved): the form reads it again so its next save quotes the new version. */
  readonly onChanged: () => void;
}

type Load =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly link: ProductCatalogLink };

type Scope = { pharmacyId: string; userId: string };

const STEP = 20;
const WAIT_MS = 300; // search after the typing pauses

export function ProductCatalogSection({ storage, productId, onChanged }: Props) {
  const { language } = useLanguage();
  const words = productCatalogWords(language);
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) { if (active) setLoad({ name: "failed" }); return; }
        const link = await getProductCatalogLink(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, productId);
        if (active) setLoad({ name: "ready", link });
      } catch {
        if (active) setLoad({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, productId, attempt]);

  /** `work` returns whether something changed. */
  async function run(success: string, work: (scope: Scope, link: ProductCatalogLink) => Promise<boolean>): Promise<void> {
    if (busy || load.name !== "ready") return;
    const link = load.link;
    setProblem(null);
    setDone(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const changed = await work({ pharmacyId: check.session.pharmacyId, userId: check.session.userId }, link);
      setDone(changed ? success : words.unchanged);
      setPicking(false);
      setAttempt((n) => n + 1);
      if (changed) onChanged();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed"); // fixed words only
    } finally {
      setBusy(false);
    }
  }

  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);
  const entry = load.name === "ready" ? load.link.entry : null;

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall" muted>{words.note}</CardText>
      {load.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {load.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.loadFailed }} />
          <Button label={words.retry} variant="secondary" onPress={() => { setLoad({ name: "loading" }); setAttempt((n) => n + 1); }} fullWidth />
        </>
      ) : null}
      {load.name === "ready" && !load.link.linked ? <CardText role="bodySmall">{words.notLinked}</CardText> : null}
      {load.name === "ready" && load.link.linked ? (
        <Card elevation="none">
          <CardText role="bodySmall" muted>{words.linkedTo}</CardText>
          {entry === null ? <CardText>{words.entryMissing}</CardText> : (
            <>
              <CardText role="label">{entry.brandName}</CardText>
              <CardText role="bodySmall" muted>{drugSourceLabel(language, entry.source)}</CardText>
              {entry.status === "inactive" ? <CardText role="bodySmall">{words.entryInactive}</CardText> : null}
            </>
          )}
        </Card>
      ) : null}
      {done !== null ? <NoticeCard notice={{ status: "success", text: done }} /> : null}
      {message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {load.name === "ready" && !picking ? (
        <>
          <Button label={load.link.linked ? words.change : words.link} variant="secondary" disabled={busy} onPress={() => { setDone(null); setProblem(null); setPicking(true); }} fullWidth />
          {load.link.linked ? (
            <Button label={words.unlink} variant="secondary" loading={busy}
              onPress={() => { void run(words.unlinked, async (scope, link) => (await unlinkProductFromCatalogEntry(storage, scope, productId, link.productVersion)).changed); }} fullWidth />
          ) : null}
        </>
      ) : null}
      {load.name === "ready" && picking ? (
        <CatalogPicker storage={storage} busy={busy} currentEntryId={load.link.catalogEntryId} onCancel={() => setPicking(false)}
          onPick={(picked) => { void run(words.linked, async (scope, link) => (await linkProductToCatalogEntry(storage, scope, productId, picked.id, link.productVersion)).changed); }} />
      ) : null}
    </View>
  );
}

type PickState =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly page: DrugPage; readonly query: string };

/** Search of ACTIVE catalog entries. Tapping one asks the section to link the product to it. */
function CatalogPicker({ storage, busy, currentEntryId, onPick, onCancel }: {
  readonly storage: Storage;
  readonly busy: boolean;
  readonly currentEntryId: string | null;
  readonly onPick: (entry: DrugSummary) => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const words = productCatalogWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [state, setState] = useState<PickState>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: PickState) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchDrugCatalog(storage, { pharmacyId, userId }, { query, status: "active", limit }) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit]);

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.pickTitle}</CardText>
      <TextField label={words.search} value={query} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} disabled={busy} />
      {state.name === "loading" ? <CardText role="bodySmall">{words.pickLoading}</CardText> : null}
      {state.name === "failed" ? <NoticeCard notice={{ status: "danger", text: words.pickFailed }} /> : null}
      {state.name === "ready" && state.page.total === 0 ? <CardText role="bodySmall">{state.query.trim() === "" ? words.pickEmpty : words.pickNoMatch}</CardText> : null}
      {state.name === "ready" ? state.page.items.filter((item) => item.id !== currentEntryId).map((item) => (
        <Card key={item.id} elevation="none" onPress={busy ? undefined : () => onPick(item)} accessibilityLabel={drugOptionLabel(item)}>
          <CardText role="label">{drugOptionLabel(item)}</CardText>
          <CardText role="bodySmall" muted>{drugSourceLabel(language, item.source)}</CardText>
        </Card>
      )) : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.pickMore} variant="secondary" disabled={busy} onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
      <Button label={words.cancel} variant="ghost" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}

// Task 4.4 (list and search) and 4.5 (add and edit). The storage layer checks `products.view` on every read and `products.manage` on every write.
import { useCallback, useEffect, useState } from "react";
import { getProductForEdit, listCategories, searchProducts, type Category, type ProductDetail, type ProductPage, type ProductSummary } from "@sis/core";
import type { Storage } from "@sis/db";
import { errorCodeOf, productFormWords, productWords, type ColumnDef } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { ProductForm } from "./ProductForm";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "loading" | "failed" | "forbidden" }
  | { readonly name: "ready"; readonly page: ProductPage; readonly query: string };

/** `closed`; `loading` while the product and the categories are read; `open` with `product: null` for a new product. */
type Editor =
  | { readonly name: "closed" | "loading" }
  | { readonly name: "failed"; readonly code: string }
  | { readonly name: "open"; readonly product: ProductDetail | null; readonly categories: readonly Category[]; readonly costVisible: boolean };

const STEP = 50;
const WAIT_MS = 300; // search after the typing pauses

export function ProductsScreen({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = productWords(language);
  const formWords = productFormWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ name: "loading" });
  const [canManage, setCanManage] = useState(false);
  const [editor, setEditor] = useState<Editor>({ name: "closed" });
  const [saved, setSaved] = useState<"added" | "updated" | null>(null);
  const retry = useCallback(() => { setState({ name: "loading" }); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return;
        const granted = await storage.permissionsOf(check.session.pharmacyId, check.session.userId);
        if (active) setCanManage(granted.has("products.manage"));
      } catch {
        if (active) setCanManage(false); // no button rather than a button that cannot work
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  async function openEditor(productId: string | null): Promise<void> {
    setSaved(null);
    setEditor({ name: "loading" });
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) return setEditor({ name: "failed", code: "forbidden" });
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const granted = await storage.permissionsOf(scope.pharmacyId, scope.userId);
      if (!granted.has("products.manage")) return setEditor({ name: "failed", code: "forbidden" });
      const categories = await listCategories(storage, scope);
      const product = productId === null ? null : await getProductForEdit(storage, scope, productId);
      setEditor({ name: "open", product, categories, costVisible: granted.has("products.view_cost") });
    } catch (error) {
      setEditor({ name: "failed", code: errorCodeOf(error) ?? "failed" }); // fixed words only
    }
  }

  /** The open product changed without the form saving it (its catalog link). Reads it again and keeps the form, with what was typed, open. */
  async function refreshOpenProduct(): Promise<void> {
    if (editor.name !== "open" || editor.product === null) return;
    const { categories, costVisible } = editor;
    const productId = editor.product.id;
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) return;
      const product = await getProductForEdit(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, productId);
      setEditor({ name: "open", product, categories, costVisible });
    } catch {
      // the form stays as it is: if its copy is stale, the next save says so (conflict) and saves nothing
    }
  }

  function finished(): void {
    setSaved(editor.name === "open" && editor.product === null ? "added" : "updated");
    setEditor({ name: "closed" });
    retry();
  }

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: State) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "forbidden" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchProducts(storage, { pharmacyId, userId }, query, limit) });
        } catch (error) {
          show({ name: errorCodeOf(error) === "forbidden" ? "forbidden" : "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit, attempt]);

  const columns: readonly ColumnDef<ProductSummary>[] = [
    { id: "name", header: words.name, kind: "text", value: (p) => p.name, sortable: true, primary: true, weight: 2 },
    { id: "sku", header: words.sku, kind: "code", value: (p) => p.sku, sortable: true },
    { id: "category", header: words.category, kind: "text", value: (p) => p.category, sortable: true },
    { id: "unit", header: words.unit, kind: "text", value: (p) => p.baseUnit },
    { id: "status", header: words.status, kind: "text", value: (p) => words.statuses[p.status] ?? p.status, sortable: true },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      {state.name === "forbidden" ? <NoticeCard notice={{ status: "danger", text: words.forbidden }} /> : (
        <TextField label={words.search} value={query} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      )}
      {saved !== null ? <NoticeCard notice={{ status: "success", text: saved === "added" ? formWords.added : formWords.updated }} /> : null}
      {canManage && editor.name === "closed" ? <Button label={formWords.open} variant="secondary" onPress={() => { void openEditor(null); }} fullWidth /> : null}
      {editor.name === "loading" ? <CardText role="bodySmall">{formWords.loading}</CardText> : null}
      {editor.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: editor.code === "forbidden" ? (formWords.errors["forbidden"] ?? formWords.loadFailed) : formWords.loadFailed }} />
          <Button label={formWords.cancel} variant="secondary" onPress={() => setEditor({ name: "closed" })} fullWidth />
        </>
      ) : null}
      {editor.name === "open" ? (
        <ProductForm key={editor.product?.id ?? "new"} storage={storage} product={editor.product} categories={editor.categories}
          costVisible={editor.costVisible} onSaved={finished} onProductChanged={() => { void refreshOpenProduct(); }} onCancel={() => setEditor({ name: "closed" })} />
      ) : null}
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {state.name === "ready" && state.page.total === 0 ? <CardText role="bodySmall">{state.query.trim() === "" ? words.empty : words.noMatch}</CardText> : null}
      {state.name === "ready" && state.page.total > 0 ? <DataList embedded columns={columns} rows={state.page.items} keyOf={(p) => p.id}
        onPressRow={canManage ? (p) => { void openEditor(p.id); } : undefined} /> : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
    </Card>
  );
}

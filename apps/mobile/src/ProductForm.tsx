// Task 4.5. The add and edit product form (task 4.6 adds the units and barcodes section for an existing product). The core checks every field and the permissions again and saves in one transaction.
// The purchase price field exists only for a person who holds `products.view_cost`; for everyone else it is never shown, read or sent.
import { useState } from "react";
import { View } from "react-native";
import { createProduct, updateProduct, type Category, type ProductDetail } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  EMPTY_PRODUCT_FORM, errorCodeOf, layout, parseProductForm, productErrorField, productFormFrom, productFormWords, type ProductFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { ProductCatalogSection } from "./ProductCatalogSection";
import { ProductUnitsSection } from "./ProductUnitsSection";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  /** null: a new product. */
  readonly product: ProductDetail | null;
  /** Every category; the form offers the active ones, and the product's own even if it was deactivated since. */
  readonly categories: readonly Category[];
  /** Whether the person holds `products.view_cost`. */
  readonly costVisible: boolean;
  readonly onSaved: () => void;
  /** The product changed without this form saving it (task 4.7.5: its catalog link): the screen reads it again so the next save quotes the new version. */
  readonly onProductChanged: () => void;
  readonly onCancel: () => void;
}

export function ProductForm({ storage, product, categories, costVisible, onSaved, onProductChanged, onCancel }: Props) {
  const words = productFormWords(useLanguage().language);
  const [values, setValues] = useState<ProductFormValues>(() => (product === null ? EMPTY_PRODUCT_FORM(costVisible) : productFormFrom(product)));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = problem === null ? undefined : productErrorField(problem);
  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);
  const shown = (name: NonNullable<typeof field>): string | undefined => (field === name ? message : undefined);
  const change = (patch: Partial<ProductFormValues>) => setValues((v) => ({ ...v, ...patch }));
  const offered = categories.filter((c) => c.status === "active" || c.id === product?.categoryId);

  async function run(work: (scope: { pharmacyId: string; userId: string }) => Promise<void>): Promise<void> {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      await work({ pharmacyId: check.session.pharmacyId, userId: check.session.userId });
      onSaved();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed"); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  async function submit(): Promise<void> {
    const parsed = parseProductForm(values);
    if (!parsed.ok) { setProblem(parsed.code); return; }
    await run(async (scope) => {
      if (product === null) await createProduct(storage, scope, parsed.value);
      else await updateProduct(storage, scope, product.id, { ...parsed.value, expectedVersion: product.version });
    });
  }

  async function toggleStatus(): Promise<void> {
    if (product === null) return;
    await run(async (scope) => {
      await updateProduct(storage, scope, product.id, { status: product.status === "active" ? "inactive" : "active", expectedVersion: product.version });
    });
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{product === null ? words.open : words.edit}</CardText>
      <TextField label={words.name} value={values.name} onChangeText={(name) => change({ name })} disabled={busy} error={shown("name")} />
      <TextField label={words.sku} value={values.sku} onChangeText={(sku) => change({ sku })} disabled={busy} contentLanguage="en"
        hint={words.skuHint} error={shown("sku")} />
      <TextField label={words.unit} value={values.baseUnit} onChangeText={(baseUnit) => change({ baseUnit })} disabled={busy}
        hint={words.unitHint} error={shown("baseUnit")} />
      <CardText role="label">{words.category}</CardText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        <Button label={values.categoryId === null ? `${words.noCategory} ✓` : words.noCategory} variant={values.categoryId === null ? "primary" : "secondary"}
          disabled={busy} onPress={() => change({ categoryId: null })} />
        {offered.map((c) => (
          <Button key={c.id} label={values.categoryId === c.id ? `${c.name} ✓` : c.name} variant={values.categoryId === c.id ? "primary" : "secondary"}
            disabled={busy} onPress={() => change({ categoryId: c.id })} />
        ))}
      </View>
      {field === "category" && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <TextField label={words.sellingPrice} value={values.sellingPrice} onChangeText={(sellingPrice) => change({ sellingPrice })} disabled={busy}
        kind="integer" hint={words.moneyHint} error={shown("sellingPrice")} />
      {values.purchasePrice !== null ? (
        <TextField label={words.purchasePrice} value={values.purchasePrice} onChangeText={(purchasePrice) => change({ purchasePrice })} disabled={busy}
          kind="integer" hint={words.moneyHint} error={shown("purchasePrice")} />
      ) : null}
      <TextField label={words.minStock} value={values.minStock} onChangeText={(minStock) => change({ minStock })} disabled={busy}
        kind="integer" error={shown("minStock")} />
      <TextField label={words.maxStock} value={values.maxStock} onChangeText={(maxStock) => change({ maxStock })} disabled={busy}
        kind="integer" error={shown("maxStock")} />
      {problem !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={product === null ? words.save : words.saveChanges} onPress={() => { void submit(); }} loading={busy} fullWidth />
      {product !== null ? (
        <Button label={product.status === "active" ? words.disable : words.enable} variant="secondary" disabled={busy}
          onPress={() => { void toggleStatus(); }} fullWidth />
      ) : null}
      {product !== null ? <ProductUnitsSection key={product.id} storage={storage} productId={product.id} /> : null}
      {product !== null ? <ProductCatalogSection key={`catalog-${product.id}`} storage={storage} productId={product.id} onChanged={onProductChanged} /> : null}
      <Button label={words.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}

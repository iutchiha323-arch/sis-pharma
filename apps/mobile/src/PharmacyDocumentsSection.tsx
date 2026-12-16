// Task 5.1: manage pharmacy identity and document-template preferences. PDF generation is deliberately later (5.2+).
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import {
  DOCUMENT_PAPER_SIZES, DOCUMENT_TEMPLATE_IDS, DOCUMENT_TEMPLATE_STYLES,
  defaultDocumentTemplates, getDocumentTemplateSettings, getPharmacyIdentity,
  saveDocumentTemplateSettings, updatePharmacyIdentity,
  type DocumentPaperSize, type DocumentTemplateId, type DocumentTemplateStyle,
  type DocumentTemplates, type PharmacyIdentity,
} from "@sis/core";
import type { Storage } from "@sis/db";
import { layout } from "@sis/ui";
import { pharmacyDocumentsWords, pharmacyIdentityFormFrom, type PharmacyIdentityForm } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State = { name: "hidden" } | { name: "loading" } | { name: "failed" } | { name: "ready"; identity: PharmacyIdentity };
const errorCodeOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "failed";
};
function cloneTemplates(value: DocumentTemplates): DocumentTemplates {
  return { version: 1, templates: Object.fromEntries(DOCUMENT_TEMPLATE_IDS.map((id) => [id, { ...value.templates[id] }])) as DocumentTemplates["templates"] };
}
export function PharmacyDocumentsSection({ storage }: { readonly storage: Storage }) {
  const language = useLanguage().language;
  const words = pharmacyDocumentsWords(language);
  const [state, setState] = useState<State>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [canManage, setCanManage] = useState(false);
  const [identityValues, setIdentityValues] = useState<PharmacyIdentityForm>({ name: "", address: "", phone: "" });
  const [identityVersion, setIdentityVersion] = useState(1);
  const [templateValues, setTemplateValues] = useState<DocumentTemplates>(defaultDocumentTemplates());
  const [templateVersion, setTemplateVersion] = useState<number | null>(null);
  const [identityBusy, setIdentityBusy] = useState(false);
  const [templatesBusy, setTemplatesBusy] = useState(false);
  const [identityProblem, setIdentityProblem] = useState<string | null>(null);
  const [templatesProblem, setTemplatesProblem] = useState<string | null>(null);
  const [identityNotice, setIdentityNotice] = useState<string | null>(null);
  const [templatesNotice, setTemplatesNotice] = useState<string | null>(null);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    const show = (next: State) => { if (active) setState(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "hidden" });
        const { pharmacyId, userId } = check.session;
        const permissions = await storage.permissionsOf(pharmacyId, userId);
        if (!permissions.has("settings.view") && !permissions.has("settings.manage")) return show({ name: "hidden" });
        if (active) setCanManage(permissions.has("settings.manage"));
        show({ name: "loading" });
        const scope = { pharmacyId, userId };
        const [identity, templates] = await Promise.all([
          getPharmacyIdentity(storage, scope), getDocumentTemplateSettings(storage, scope),
        ]);
        if (!active) return;
        setIdentityValues(pharmacyIdentityFormFrom(identity));
        setIdentityVersion(identity.version);
        setTemplateValues(cloneTemplates(templates.value));
        setTemplateVersion(templates.rowVersion);
        show({ name: "ready", identity });
      } catch {
        show({ name: "failed" }); // fixed words only; never render exception text
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  async function saveIdentity(): Promise<void> {
    if (!canManage || identityBusy) return;
    setIdentityBusy(true); setIdentityProblem(null); setIdentityNotice(null);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setIdentityProblem("forbidden"); return; }
      const result = await updatePharmacyIdentity(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, identityValues, identityVersion);
      setIdentityValues(pharmacyIdentityFormFrom(result.identity));
      setIdentityVersion(result.identity.version);
      setState((current) => current.name === "ready" ? { ...current, identity: result.identity } : current);
      setIdentityNotice(result.changed ? words.identitySaved : words.unchanged);
    } catch (error) { setIdentityProblem(errorCodeOf(error)); }
    finally { setIdentityBusy(false); }
  }
  async function saveTemplates(): Promise<void> {
    if (!canManage || templatesBusy) return;
    setTemplatesBusy(true); setTemplatesProblem(null); setTemplatesNotice(null);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setTemplatesProblem("forbidden"); return; }
      const result = await saveDocumentTemplateSettings(
        storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, templateValues, templateVersion,
      );
      setTemplateValues(cloneTemplates(result.state.value));
      setTemplateVersion(result.state.rowVersion);
      setTemplatesNotice(result.changed ? words.templatesSaved : words.unchanged);
    } catch (error) { setTemplatesProblem(errorCodeOf(error)); }
    finally { setTemplatesBusy(false); }
  }
  function patchTemplate(id: DocumentTemplateId, patch: Partial<DocumentTemplates["templates"][DocumentTemplateId]>): void {
    setTemplateValues((current) => ({ ...current, templates: { ...current.templates, [id]: { ...current.templates[id], ...patch } } }));
  }

  if (state.name === "hidden") return null;
  if (state.name === "loading") return <Card><CardText role="label">{words.title}</CardText><CardText role="bodySmall">{words.loading}</CardText></Card>;
  if (state.name === "failed") return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <NoticeCard notice={{ status: "danger", text: words.failed }} />
      <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
    </Card>
  );
  return (
    <View style={{ gap: layout.itemGap }}>
      <Card>
        <CardText role="label">{words.identityTitle}</CardText>
        {!canManage ? <CardText role="bodySmall" muted>{words.readOnly}</CardText> : null}
        <TextField label={words.pharmacyName} value={identityValues.name} onChangeText={(name) => setIdentityValues((v) => ({ ...v, name }))} disabled={!canManage || identityBusy} maxLength={120} />
        <TextField label={words.address} value={identityValues.address} onChangeText={(address) => setIdentityValues((v) => ({ ...v, address }))} disabled={!canManage || identityBusy} maxLength={200} />
        <TextField label={words.phone} value={identityValues.phone} onChangeText={(phone) => setIdentityValues((v) => ({ ...v, phone }))} disabled={!canManage || identityBusy} kind="phone" maxLength={30} />
        <CardText role="bodySmall">{words.currency}: {state.identity.currencyCode}</CardText>
        <CardText role="caption" muted>{words.currencyLocked}</CardText>
        {identityProblem !== null ? <NoticeCard notice={{ status: "danger", text: words.errors[identityProblem] ?? words.errors.failed }} /> : null}
        {identityNotice !== null ? <NoticeCard notice={{ status: "success", text: identityNotice }} /> : null}
        {canManage ? <Button label={words.saveIdentity} onPress={() => { void saveIdentity(); }} loading={identityBusy} fullWidth /> : null}
      </Card>
      <Card>
        <CardText role="label">{words.templatesTitle}</CardText>
        {!canManage ? <CardText role="bodySmall" muted>{words.readOnly}</CardText> : null}
        {DOCUMENT_TEMPLATE_IDS.map((id) => {
          const template = templateValues.templates[id];
          return (
            <Card key={id}>
              <CardText role="label">{words.documents[id]}</CardText>
              <CardText role="bodySmall" muted>{words.style}</CardText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
                {DOCUMENT_TEMPLATE_STYLES.map((style) => (
                  <Button key={style} label={`${words.styles[style]}${template.style === style ? " ✓" : ""}`} variant={template.style === style ? "primary" : "secondary"}
                    disabled={!canManage || templatesBusy} onPress={() => patchTemplate(id, { style: style as DocumentTemplateStyle })} />
                ))}
              </View>
              <CardText role="bodySmall" muted>{words.paper}</CardText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
                {DOCUMENT_PAPER_SIZES.map((paper) => (
                  <Button key={paper} label={`${words.papers[paper]}${template.paperSize === paper ? " ✓" : ""}`} variant={template.paperSize === paper ? "primary" : "secondary"}
                    disabled={!canManage || templatesBusy} onPress={() => patchTemplate(id, { paperSize: paper as DocumentPaperSize })} />
                ))}
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
                <Button label={template.showAddress ? words.hideAddress : words.showAddress} variant="secondary" disabled={!canManage || templatesBusy}
                  onPress={() => patchTemplate(id, { showAddress: !template.showAddress })} />
                <Button label={template.showPhone ? words.hidePhone : words.showPhone} variant="secondary" disabled={!canManage || templatesBusy}
                  onPress={() => patchTemplate(id, { showPhone: !template.showPhone })} />
              </View>
              <TextField label={words.footer} value={template.footerText ?? ""} onChangeText={(footerText) => patchTemplate(id, { footerText })}
                disabled={!canManage || templatesBusy} kind="multiline" maxLength={240} />
              <CardText role="caption" muted>{words.templatePreview}: {words.styles[template.style]} · {words.papers[template.paperSize]}</CardText>
            </Card>
          );
        })}
        {templatesProblem !== null ? <NoticeCard notice={{ status: "danger", text: words.errors[templatesProblem] ?? words.errors.failed }} /> : null}
        {templatesNotice !== null ? <NoticeCard notice={{ status: "success", text: templatesNotice }} /> : null}
        {canManage ? <Button label={words.saveTemplates} onPress={() => { void saveTemplates(); }} loading={templatesBusy} fullWidth /> : null}
      </Card>
    </View>
  );
}

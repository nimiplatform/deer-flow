"use client";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";

import { SettingsSection } from "./settings-section";

export function openNimiSettings(page: "link" | "account" | "models") {
  const root = document.documentElement;
  const params = new URLSearchParams({
    lang: root.lang,
    scheme: root.classList.contains("dark") ? "dark" : "light",
  });
  window.location.assign(`/_nimi/${page}?${params.toString()}`);
}

export function NimiAccountSection() {
  const { t } = useI18n();
  const text = t.settings.nimi;
  return (
    <SettingsSection title={text.account} description={text.linkDescription}>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => openNimiSettings("link")}>
          {text.link}
        </Button>
        <Button variant="outline" onClick={() => openNimiSettings("account")}>
          {text.account}
        </Button>
      </div>
    </SettingsSection>
  );
}

export function NimiModelSection() {
  const { t } = useI18n();
  return (
    <SettingsSection
      title={t.settings.sections.models}
      description={t.settings.nimi.modelDescription}
    >
      <Button variant="outline" onClick={() => openNimiSettings("models")}>
        {t.settings.nimi.configure}
      </Button>
    </SettingsSection>
  );
}

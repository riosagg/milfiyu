import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import type { I18nKey } from "../i18n/ja";
import { canSpecifyReasoningEffort, matchingProviderApiKey, providerDestination, updateProviderPreviewField } from "../lib/appPreferences";
import { REASONING_EFFORTS } from "../types/ui";
import type { PersistedProviderModeSettings, ProviderPreviewSettings, ProviderSettingsMode } from "../types/ui";

type ApiProfileFormProps = {
  onProviderModeChange: (providerMode: ProviderSettingsMode) => void;
  onSettingsChange: (updater: (current: ProviderPreviewSettings) => ProviderPreviewSettings) => void;
  settings: ProviderPreviewSettings;
};

type ProviderPreset = {
  baseUrl?: string;
  group: "local" | "hosted";
  labelKey: I18nKey;
  mode: ProviderSettingsMode;
};

const commonLocalProviderDefaults = {
  temperature: "0.2",
  timeoutMs: "300000",
  contextBudget: "8192"
};

const localProviderPresets: ProviderPreset[] = [
  {
    mode: "lm_studio",
    labelKey: "apiSettings.preset.lmStudio",
    group: "local",
    baseUrl: "http://127.0.0.1:1234/v1"
  },
  {
    mode: "ollama",
    labelKey: "apiSettings.preset.ollama",
    group: "local",
    baseUrl: "http://127.0.0.1:11434/v1"
  },
  {
    mode: "llama_cpp",
    labelKey: "apiSettings.preset.llamaCpp",
    group: "local",
    baseUrl: "http://127.0.0.1:8080/v1"
  },
  {
    mode: "vllm",
    labelKey: "apiSettings.preset.vllm",
    group: "local",
    baseUrl: "http://127.0.0.1:8000/v1"
  },
  {
    mode: "custom_openai_compatible",
    labelKey: "apiSettings.preset.custom",
    group: "local"
  }
];

const hostedProviderPresets: ProviderPreset[] = [
  {
    mode: "openai",
    labelKey: "apiSettings.preset.openai",
    group: "hosted",
    baseUrl: "https://api.openai.com/v1"
  },
  {
    mode: "anthropic_claude",
    labelKey: "apiSettings.preset.anthropicClaude",
    group: "hosted",
    baseUrl: "https://api.anthropic.com"
  }
];

const providerPresets = [...localProviderPresets, ...hostedProviderPresets];

const modelPlaceholderKeys: Record<ProviderSettingsMode, I18nKey> = {
  lm_studio: "apiSettings.placeholder.model.lmStudio",
  ollama: "apiSettings.placeholder.model.ollama",
  llama_cpp: "apiSettings.placeholder.model.llamaCpp",
  vllm: "apiSettings.placeholder.model.vllm",
  custom_openai_compatible: "apiSettings.placeholder.model.customOpenAiCompatible",
  openai: "apiSettings.placeholder.model.openai",
  anthropic_claude: "apiSettings.placeholder.model.anthropicClaude"
};

export function ApiProfileForm({ onProviderModeChange, onSettingsChange, settings }: ApiProfileFormProps) {
  const { t } = useI18n();
  const [activePreset, setActivePreset] = useState<ProviderSettingsMode>(settings.providerMode);
  const selectedPreset = providerPresets.find((preset) => preset.mode === activePreset) ?? localProviderPresets[0];
  const selectedPresetLabel = t(selectedPreset.labelKey);
  const selectedPresetIsHosted = selectedPreset.group === "hosted";
  const selectedPresetIsClaude = selectedPreset.mode === "anthropic_claude";
  const modelHelpKey: I18nKey =
    selectedPreset.mode === "openai"
      ? "apiSettings.help.model.openai"
      : selectedPresetIsClaude
        ? "apiSettings.help.model.anthropicClaude"
        : "apiSettings.help.model.local";

  useEffect(() => {
    setActivePreset(settings.providerMode);
  }, [settings.providerMode]);

  const [effortCleared, setEffortCleared] = useState(false);
  const updateField = (field: keyof PersistedProviderModeSettings | "apiKey") => (value: string) => {
    if (field === "reasoningEffort") setEffortCleared(false);
    if (settings.reasoningEffort && (field === "baseUrl" || field === "model") && settings[field].trim() !== value.trim()) {
      setEffortCleared(true);
    }
    onSettingsChange((current) => updateProviderPreviewField(current, field, value));
  };
  const destination = providerDestination(settings);
  const canEnterApiKey = destination.origin !== null;

  const selectPreset = (preset: ProviderPreset) => {
    setEffortCleared(false);
    setActivePreset(preset.mode);
    onProviderModeChange(preset.mode);
  };

  const applySelectedPresetDefaults = () => {
    if (selectedPreset.baseUrl) updateField("baseUrl")(selectedPreset.baseUrl);
    onSettingsChange((current) => ({
      ...current,
      providerMode: selectedPreset.mode,
      model: current.model,
      temperature: current.temperature.trim() || commonLocalProviderDefaults.temperature,
      timeoutMs: current.timeoutMs.trim() || commonLocalProviderDefaults.timeoutMs,
      contextBudget: current.contextBudget.trim() || commonLocalProviderDefaults.contextBudget,
      apiKey: null
    }));
  };

  return (
    <>
      <div className="provider-tabs">
        {localProviderPresets.map((preset) => (
          <button
            className={`provider-tab ${activePreset === preset.mode ? "active" : ""}`}
            key={preset.mode}
            onClick={() => selectPreset(preset)}
            type="button"
          >
            {t(preset.labelKey)}
          </button>
        ))}
      </div>
      <div className="provider-tabs">
        {hostedProviderPresets.map((preset) => (
          <button
            className={`provider-tab ${activePreset === preset.mode ? "active" : ""}`}
            key={preset.mode}
            onClick={() => selectPreset(preset)}
            type="button"
          >
            {t(preset.labelKey)}
          </button>
        ))}
      </div>
      <div className="context-card provider-tab-note">
        <strong>
          {destination.origin
            ? t(destination.external ? "apiSettings.externalDestination" : "apiSettings.localDestination", { origin: destination.origin })
            : selectedPresetLabel}
        </strong>
        {destination.error && settings.baseUrl.trim() ? <span role="alert">{t(destination.error)}</span> : null}
        {destination.external ? <span>{t("apiSettings.externalNotice")}</span> : null}
        <span>{t(selectedPresetIsHosted ? "apiSettings.providerSummary.hosted" : "apiSettings.providerSummary.local", { preset: selectedPresetLabel })}</span>
        {selectedPresetIsClaude ? <span>{t("apiSettings.hostedPresets.claudeNote")}</span> : null}
        <details className="review-details provider-technical-notes">
          <summary>{t("apiSettings.technicalNotes.title")}</summary>
          <p className="small">
            {selectedPresetIsHosted
              ? t("apiSettings.technicalNotes.hostedAdapter")
              : t("apiSettings.technicalNotes.openAiCompatible")}
          </p>
          <p className="small">{t("apiSettings.technicalNotes.apiKeys")}</p>
          {destination.external ? <p className="small">{t("apiSettings.technicalNotes.cloudText")}</p> : null}
        </details>
      </div>
      <div className="field-grid settings-fields">
        <label className="field-label" htmlFor="provider-base-url">{t("apiSettings.field.baseUrl")}</label>
        <input
          className="input"
          id="provider-base-url"
          onChange={(event) => updateField("baseUrl")(event.target.value)}
          placeholder={selectedPreset.baseUrl ?? t("apiSettings.placeholder.baseUrl")}
          value={settings.baseUrl}
        />
        <label className="field-label" htmlFor="provider-model">{t("apiSettings.field.model")}</label>
        <input
          className="input"
          id="provider-model"
          onChange={(event) => updateField("model")(event.target.value)}
          placeholder={t(modelPlaceholderKeys[selectedPreset.mode])}
          value={settings.model}
        />
        <span className="field-label" />
        <span className="muted small">{t(modelHelpKey)}</span>
        <label className="field-label" htmlFor="provider-temperature">temperature</label>
        <input
          className="input"
          id="provider-temperature"
          inputMode="decimal"
          onChange={(event) => updateField("temperature")(event.target.value)}
          value={settings.temperature}
        />
        {settings.providerMode === "llama_cpp" ? (
          <>
            <label className="field-label" htmlFor="provider-reasoning-effort">{t("apiSettings.effort.label")}</label>
            <select
              className="input"
              id="provider-reasoning-effort"
              aria-describedby="provider-effort-help"
              disabled={!canSpecifyReasoningEffort(settings)}
              value={settings.reasoningEffort ?? ""}
              onChange={(event) => updateField("reasoningEffort")(event.target.value)}
            >
              <option value="">{t("apiSettings.effort.default")}</option>
              {REASONING_EFFORTS.map(level => <option key={level} value={level}>{level}</option>)}
            </select>
            <span className="field-label" />
            <span className="muted small" id="provider-effort-help" role="status">
              {effortCleared && !settings.reasoningEffort ? <>{t("apiSettings.effort.cleared")} </> : null}
              {t(canSpecifyReasoningEffort(settings) ? "apiSettings.effort.help" : "apiSettings.effort.needsModel")}
            </span>
          </>
        ) : null}
        <label className="field-label" htmlFor="provider-timeout">{t("apiSettings.field.timeout")}</label>
        <input
          className="input"
          id="provider-timeout"
          inputMode="numeric"
          onChange={(event) => updateField("timeoutMs")(event.target.value)}
          value={settings.timeoutMs}
        />
        <span className="field-label" />
        <span className="muted small">{t("apiSettings.help.timeout")}</span>
        <label className="field-label" htmlFor="provider-context-budget">{t("apiSettings.field.contextBudget")}</label>
        <input
          className="input"
          id="provider-context-budget"
          inputMode="numeric"
          onChange={(event) => updateField("contextBudget")(event.target.value)}
          placeholder={commonLocalProviderDefaults.contextBudget}
          value={settings.contextBudget}
        />
        <span className="field-label" />
        <span className="muted small">{t("apiSettings.help.contextBudget")}</span>
        <label className="field-label" htmlFor="provider-api-key">
          {selectedPresetIsHosted ? t("apiSettings.field.apiKeyRequired") : t("apiSettings.field.apiKeyOptional")}
        </label>
        <input
          autoComplete="off"
          className="input"
          disabled={!canEnterApiKey}
          id="provider-api-key"
          onChange={(event) => updateField("apiKey")(event.target.value)}
          placeholder={selectedPresetIsHosted ? t("apiSettings.placeholder.apiKeyHosted") : t("apiSettings.placeholder.apiKey")}
          type="password"
          value={matchingProviderApiKey(settings)?.value ?? ""}
        />
        <span className="field-label" />
        <span className="muted small">{t(canEnterApiKey ? "apiSettings.help.apiKeyNotSaved" : "apiSettings.help.apiKeyNeedsUrl")}</span>
      </div>
      <div className="inline-toolbar lower-toolbar">
        <button onClick={applySelectedPresetDefaults} type="button">
          {t("apiSettings.action.applySelectedPresetDefaults")}
        </button>
        <span className="muted small">{t("apiSettings.help.apiKeyCleared")}</span>
      </div>
      <p className="muted small">
        {t("apiSettings.privacy.persistedFields")}
      </p>
    </>
  );
}

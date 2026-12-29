import type { CoreTranslationRunProviderConfig } from "../api/coreClient";
import { REASONING_EFFORTS, type ReasoningEffort } from "../types/ui";
import type {
  AppPreferences,
  PersistedProviderModeSettings,
  PersistedProviderSettings,
  ProviderPreviewSettings,
  ProviderSettingsMode
} from "../types/ui";
import { createDefaultSegmentTablePreferences, normalizeSegmentTablePreferences } from "./segmentTableColumns";

const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 900_000;
const MIN_CONTEXT_BUDGET = 1_024;
const MAX_CONTEXT_BUDGET = 262_144;

export const PROVIDER_MODES = [
  "lm_studio",
  "ollama",
  "llama_cpp",
  "vllm",
  "custom_openai_compatible",
  "openai",
  "anthropic_claude"
] as const satisfies readonly ProviderSettingsMode[];

const providerModeDefaultSettings: Record<ProviderSettingsMode, PersistedProviderModeSettings> = {
  lm_studio: {
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  },
  ollama: {
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  },
  llama_cpp: {
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  },
  vllm: {
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  },
  custom_openai_compatible: {
    baseUrl: "",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  },
  anthropic_claude: {
    baseUrl: "https://api.anthropic.com",
    model: "",
    temperature: "0.2",
    timeoutMs: "300000",
    contextBudget: "8192"
  }
};

export const defaultProviderSettings: PersistedProviderSettings = {
  selectedProviderMode: "lm_studio",
  providerSettingsByMode: createDefaultProviderSettingsByMode()
};

export const defaultAppPreferences: AppPreferences = {
  language: "ja",
  appearance: "system",
  fontSize: "standard",
  density: "standard",
  providerSettings: defaultProviderSettings,
  segmentTable: createDefaultSegmentTablePreferences()
};

export const defaultProviderPreviewSettings: ProviderPreviewSettings = providerPreviewSettingsFromPersisted(defaultProviderSettings);

export function providerSettingsFromPreview(
  settings: ProviderPreviewSettings,
  currentSettings: PersistedProviderSettings = defaultProviderSettings
): PersistedProviderSettings {
  const normalizedCurrentSettings = normalizePersistedProviderSettings(currentSettings);
  const providerMode = normalizeProviderMode(settings.providerMode);

  return normalizePersistedProviderSettings({
    selectedProviderMode: providerMode,
    providerSettingsByMode: {
      ...normalizedCurrentSettings.providerSettingsByMode,
      [providerMode]: providerModeSettingsFromPreview(settings, providerMode)
    }
  });
}

export function providerSettingsWithSelectedMode(
  settings: PersistedProviderSettings,
  providerMode: ProviderSettingsMode
): PersistedProviderSettings {
  const normalizedSettings = normalizePersistedProviderSettings(settings);

  return {
    ...normalizedSettings,
    selectedProviderMode: normalizeProviderMode(providerMode)
  };
}

export function providerPreviewSettingsFromPersisted(
  settings: PersistedProviderSettings,
  current?: ProviderPreviewSettings
): ProviderPreviewSettings {
  const normalizedSettings = normalizePersistedProviderSettings(settings);
  const modeSettings = normalizedSettings.providerSettingsByMode[normalizedSettings.selectedProviderMode];

  const restored = {
    providerMode: normalizedSettings.selectedProviderMode,
    ...modeSettings,
    apiKey: current?.apiKey ?? null
  };
  return { ...restored, apiKey: matchingProviderApiKey(restored) };
}

function providerOrigin(baseUrl: string): string | null {
  const value = baseUrl.trim();
  if (!/^https?:\/\//i.test(value) || /[\s\\?#]/u.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url.origin;
  } catch {
    return null;
  }
}

export function providerDestination(settings: Pick<ProviderPreviewSettings, "baseUrl" | "providerMode">) {
  const origin = providerOrigin(settings.baseUrl);
  if (!origin) {
    return { origin: null, error: "apiSettings.message.invalidBaseUrl" } as const;
  }
  const url = new URL(origin);
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    return { origin, external: false } as const;
  }
  if (!["custom_openai_compatible", "openai", "anthropic_claude"].includes(settings.providerMode)) {
    return { origin: null, error: "apiSettings.message.localOnly" } as const;
  }
  if (url.protocol !== "https:") {
    return { origin: null, error: "apiSettings.message.externalHttps" } as const;
  }
  return { origin, external: true } as const;
}

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return REASONING_EFFORTS.some(effort => effort === value);
}

export function canSpecifyReasoningEffort(settings: Pick<ProviderPreviewSettings, "providerMode" | "baseUrl" | "model">) {
  return settings.providerMode === "llama_cpp" && Boolean(settings.model.trim()) && providerDestination(settings).origin !== null;
}

export function translationProviderConfig(
  settings: ProviderPreviewSettings,
  confirmedExternalOrigin?: string
): CoreTranslationRunProviderConfig {
  const common = {
    baseUrl: settings.baseUrl.trim(),
    model: settings.model.trim(),
    apiKey: matchingProviderApiKey(settings)?.value,
    timeoutMs: Number(settings.timeoutMs)
  };
  if (settings.providerMode === "llama_cpp" && settings.reasoningEffort !== undefined) {
    if (!canSpecifyReasoningEffort(settings) || !isReasoningEffort(settings.reasoningEffort) || confirmedExternalOrigin !== undefined) {
      throw new Error("Invalid llama.cpp reasoning settings");
    }
    return { ...common, kind: "llama_cpp_chat_template", reasoningEffort: settings.reasoningEffort };
  }
  const mode = settings.providerMode;
  return { ...common, kind: mode === "openai" || mode === "anthropic_claude" ? mode : "openai_compatible", confirmedExternalOrigin };
}

export function matchingProviderApiKey(settings: ProviderPreviewSettings): ProviderPreviewSettings["apiKey"] {
  const key = settings.apiKey;
  return key && key.providerMode === settings.providerMode && key.origin === providerDestination(settings).origin
    ? key
    : null;
}

export function updateProviderPreviewField(
  current: ProviderPreviewSettings,
  field: keyof PersistedProviderModeSettings | "apiKey",
  value: string
): ProviderPreviewSettings {
  if (field === "apiKey") {
    const { origin } = providerDestination(current);
    const apiKey = origin && value ? { origin, providerMode: current.providerMode, value } : null;
    return { ...current, apiKey };
  }
  if (field === "reasoningEffort") {
    const next = { ...current };
    if (canSpecifyReasoningEffort(current) && isReasoningEffort(value)) next.reasoningEffort = value;
    else delete next.reasoningEffort;
    return next;
  }
  const next = { ...current, [field]: value };
  if ((field === "baseUrl" || field === "model") && current[field].trim() !== value.trim()) {
    delete next.reasoningEffort;
  }
  return { ...next, apiKey: matchingProviderApiKey(next) };
}

export function normalizeAppPreferences(preferences: AppPreferences): AppPreferences {
  const candidate = preferences as Partial<AppPreferences>;

  return {
    ...preferences,
    fontSize: preferences.fontSize === "extraLarge" ? "maximum" : preferences.fontSize,
    providerSettings: normalizePersistedProviderSettings(candidate.providerSettings ?? defaultProviderSettings),
    segmentTable: normalizeSegmentTablePreferences(candidate.segmentTable)
  };
}

export function normalizePersistedProviderSettings(settings: unknown): PersistedProviderSettings {
  const candidate = isRecord(settings) ? settings : {};
  const selectedProviderMode = normalizeProviderMode(candidate.selectedProviderMode ?? candidate.providerMode);
  const rawSettingsByMode = isRecord(candidate.providerSettingsByMode) ? candidate.providerSettingsByMode : {};
  const providerSettingsByMode = createDefaultProviderSettingsByMode();

  for (const providerMode of PROVIDER_MODES) {
    providerSettingsByMode[providerMode] = normalizePersistedProviderModeSettings(
      rawSettingsByMode[providerMode],
      providerMode
    );
  }

  if (hasLegacyProviderModeSettings(candidate)) {
    providerSettingsByMode[selectedProviderMode] = normalizePersistedProviderModeSettings(
      candidate,
      selectedProviderMode,
      true
    );
  }

  return {
    selectedProviderMode,
    providerSettingsByMode
  };
}

function createDefaultProviderSettingsByMode(): Record<ProviderSettingsMode, PersistedProviderModeSettings> {
  return PROVIDER_MODES.reduce(
    (settingsByMode, providerMode) => ({
      ...settingsByMode,
      [providerMode]: { ...providerModeDefaultSettings[providerMode] }
    }),
    {} as Record<ProviderSettingsMode, PersistedProviderModeSettings>
  );
}

function providerModeSettingsFromPreview(
  settings: ProviderPreviewSettings,
  providerMode: ProviderSettingsMode
): PersistedProviderModeSettings {
  return normalizePersistedProviderModeSettings(settings, providerMode);
}

function normalizePersistedProviderModeSettings(
  settings: unknown,
  providerMode: ProviderSettingsMode,
  legacy = false
): PersistedProviderModeSettings {
  const candidate = isRecord(settings) ? settings : {};
  const fallback = providerModeDefaultSettings[providerMode];
  const baseUrl = normalizeTextSetting(candidate.baseUrl, fallback.baseUrl);
  const model = normalizeTextSetting(candidate.model, fallback.model);

  return {
    baseUrl,
    model,
    ...(!legacy && typeof candidate.baseUrl === "string" && canSpecifyReasoningEffort({ providerMode, baseUrl, model }) &&
      isReasoningEffort(candidate.reasoningEffort) ? { reasoningEffort: candidate.reasoningEffort } : {}),
    temperature: normalizeDecimalString(
      normalizeTextSetting(candidate.temperature, fallback.temperature),
      fallback.temperature,
      0,
      2
    ),
    timeoutMs: normalizeIntegerString(
      normalizeTextSetting(candidate.timeoutMs, fallback.timeoutMs),
      fallback.timeoutMs,
      MIN_TIMEOUT_MS,
      MAX_TIMEOUT_MS
    ),
    contextBudget: normalizeIntegerString(
      normalizeTextSetting(candidate.contextBudget, fallback.contextBudget),
      fallback.contextBudget,
      MIN_CONTEXT_BUDGET,
      MAX_CONTEXT_BUDGET
    )
  };
}

function normalizeProviderMode(value: unknown): ProviderSettingsMode {
  if (value === "openai_compatible") {
    return "custom_openai_compatible";
  }

  return PROVIDER_MODES.includes(value as ProviderSettingsMode) ? value as ProviderSettingsMode : "lm_studio";
}

function hasLegacyProviderModeSettings(candidate: Record<string, unknown>): boolean {
  return (
    "providerMode" in candidate ||
    "baseUrl" in candidate ||
    "model" in candidate ||
    "temperature" in candidate ||
    "timeoutMs" in candidate ||
    "contextBudget" in candidate
  );
}

function normalizeTextSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function normalizeIntegerString(value: string, fallback: string, minimum: number, maximum: number): string {
  const parsed = Number(value.trim());

  if (!Number.isInteger(parsed)) {
    return fallback;
  }

  return String(Math.min(maximum, Math.max(minimum, parsed)));
}

function normalizeDecimalString(value: string, fallback: string, minimum: number, maximum: number): string {
  const parsed = Number(value.trim());

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return String(Math.min(maximum, Math.max(minimum, parsed)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

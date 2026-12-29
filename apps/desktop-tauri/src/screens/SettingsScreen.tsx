import { useRef, useState } from "react";
import { getHealth } from "../api/coreClient";
import { ApiProfileForm } from "../components/ApiProfileForm";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { useI18n, type I18nKey } from "../i18n";
import { providerDestination } from "../lib/appPreferences";
import { isTauriRuntime } from "../tauriCore";
import type { CoreConnectionState, ProviderPreviewSettings, ProviderSettingsMode } from "../types/ui";

type SettingsScreenProps = {
  coreConnection: CoreConnectionState;
  reasoningEffortReset: boolean;
  onManualTokenChange: (token: string) => void;
  onProviderModeChange: (providerMode: ProviderSettingsMode) => void;
  onProviderPreviewSettingsChange: (updater: (current: ProviderPreviewSettings) => ProviderPreviewSettings) => void;
  onResetProviderSettings: () => Promise<void>;
  onSaveProviderSettings: (settings: ProviderPreviewSettings) => Promise<void>;
  providerPreviewSettings: ProviderPreviewSettings;
};

type TestMessage = {
  kind: "idle" | "success" | "error";
  textKey?: I18nKey;
  rawText?: string;
};

export function SettingsScreen({
  coreConnection,
  reasoningEffortReset,
  onManualTokenChange,
  onProviderModeChange,
  onProviderPreviewSettingsChange,
  onResetProviderSettings,
  onSaveProviderSettings,
  providerPreviewSettings
}: SettingsScreenProps) {
  const { t } = useI18n();
  const [testMessage, setTestMessage] = useState<TestMessage>({
    kind: "idle",
    textKey: "apiSettings.message.testIdle"
  });
  const [settingsMessage, setSettingsMessage] = useState<TestMessage>({
    kind: "idle",
    textKey: "apiSettings.message.settingsLoaded"
  });
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const editSequence = useRef(0);
  const markEdited = () => {
    editSequence.current++;
    setSettingsMessage({ kind: "idle", textKey: "apiSettings.message.unsaved" });
  };
  const [manualToken, setManualToken] = useState(coreConnection.managedByTauri ? "" : coreConnection.token);
  const [testing, setTesting] = useState(false);

  const testConnection = async () => {
    setTesting(true);
    setTestMessage({ kind: "idle", textKey: "apiSettings.message.testing" });

    try {
      const token = coreConnection.managedByTauri ? coreConnection.token : manualToken.trim();
      await getHealth({ ...coreConnection, token });
      if (!coreConnection.managedByTauri) onManualTokenChange(token);
      setTestMessage({ kind: "success", textKey: "apiSettings.message.testSuccess" });
    } catch (error) {
      setTestMessage({ kind: "error", rawText: error instanceof Error ? error.message : t("apiSettings.message.testFailed") });
    } finally {
      setTesting(false);
    }
  };

  const messageClass =
    testMessage.kind === "error" ? "connection-error" : testMessage.kind === "success" ? "connection-connected" : "connection-unchecked";
  const messageText = testMessage.textKey ? t(testMessage.textKey) : testMessage.rawText;
  const settingsMessageClass =
    settingsMessage.kind === "error" ? "connection-error" : settingsMessage.kind === "success" ? "connection-connected" : "connection-unchecked";
  const settingsMessageText = settingsMessage.textKey ? t(settingsMessage.textKey) : settingsMessage.rawText;

  const saveProviderSettings = async () => {
    const sequence = editSequence.current;
    const destination = providerDestination(providerPreviewSettings);
    if (providerPreviewSettings.baseUrl.trim() && destination.error) {
      setSettingsMessage({ kind: "error", textKey: destination.error });
      return;
    }
    setIsSavingSettings(true);
    setSettingsMessage({ kind: "idle", textKey: "apiSettings.message.savingSettings" });

    try {
      await onSaveProviderSettings(providerPreviewSettings);
      if (sequence === editSequence.current) {
        setSettingsMessage(isTauriRuntime()
          ? { kind: "success", textKey: "apiSettings.message.settingsSaved" }
          : { kind: "idle", textKey: "apiSettings.message.sessionOnly" });
      }
    } catch (error) {
      setSettingsMessage({
        kind: "error",
        rawText: error instanceof Error ? error.message : t("apiSettings.message.settingsSaveFailed")
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const resetProviderSettings = async () => {
    setIsSavingSettings(true);
    setSettingsMessage({ kind: "idle", textKey: "apiSettings.message.resettingSettings" });

    try {
      await onResetProviderSettings();
      setSettingsMessage({ kind: "success", textKey: "apiSettings.message.settingsReset" });
    } catch (error) {
      setSettingsMessage({
        kind: "error",
        rawText: error instanceof Error ? error.message : t("apiSettings.message.settingsResetFailed")
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  return (
    <>
      <ScreenHeader
        title={t("apiSettings.title")}
        copy={t("apiSettings.copy")}
        actions={
          <button onClick={testConnection} type="button" disabled={testing}>
            {t("apiSettings.action.testConnection")}
          </button>
        }
      />
      {!coreConnection.managedByTauri && (
        <label className="core-read-bar">
          {t("apiSettings.field.manualToken")}
          <input className="input" type="password" autoComplete="off" value={manualToken} disabled={testing}
            onChange={(event) => {
              setManualToken(event.target.value);
              setTestMessage({ kind: "idle", textKey: "apiSettings.message.testIdle" });
              if (coreConnection.token) onManualTokenChange("");
            }} />
        </label>
      )}
      <div className="core-read-bar settings-status-bar">
        <span className={`connection-pill ${messageClass}`}>
          {testMessage.kind === "error"
            ? t("apiSettings.status.error")
            : testMessage.kind === "success"
              ? t("apiSettings.status.verified")
              : t("apiSettings.status.standby")}
        </span>
        <span className="small">{messageText}</span>
      </div>
      <div className="layout-grid grid-2">
        <Panel title={t("apiSettings.panel.engineSettings")}>
          {reasoningEffortReset ? <p role="alert" className="small">{t("apiSettings.effort.recovered")}</p> : null}
          <ApiProfileForm
            onProviderModeChange={mode => {
              editSequence.current++;
              setSettingsMessage({ kind: "idle", textKey: "apiSettings.message.settingsLoaded" });
              onProviderModeChange(mode);
            }}
            onSettingsChange={update => { markEdited(); onProviderPreviewSettingsChange(update); }}
            settings={providerPreviewSettings}
          />
          <div className="core-read-bar settings-status-bar">
            <span className={`connection-pill ${settingsMessageClass}`}>
              {settingsMessage.kind === "error"
                ? t("apiSettings.status.error")
                : settingsMessage.kind === "success"
                  ? t("apiSettings.status.saved")
                  : t("apiSettings.status.standby")}
            </span>
            <span className="small">{settingsMessageText}</span>
          </div>
          <div className="button-row">
            <button className="primary-button" disabled={isSavingSettings} onClick={saveProviderSettings} type="button">
              {isSavingSettings ? "..." : t("apiSettings.action.saveSettings")}
            </button>
            <button disabled={isSavingSettings} onClick={resetProviderSettings} type="button">
              {t("apiSettings.action.resetSavedSettings")}
            </button>
          </div>
        </Panel>
        <Panel title={t("apiSettings.panel.availableEngines")}>
          <div className="compact-row">
            <span>LM Studio local</span>
            <span>http://127.0.0.1:1234/v1</span>
          </div>
          <div className="compact-row">
            <span>{t("apiSettings.provider.openAiCompatible")}</span>
            <span>{t("apiSettings.provider.advancedSettings")}</span>
          </div>
          <div className="compact-row">
            <span>{t("apiSettings.provider.openAi")}</span>
            <span>https://api.openai.com/v1</span>
          </div>
          <div className="compact-row">
            <span>{t("apiSettings.provider.anthropicClaude")}</span>
            <span>https://api.anthropic.com</span>
          </div>
          <div className="context-card">
            <strong>{t("apiSettings.privacy.notSavedTitle")}</strong>
            <span>{t("apiSettings.privacy.notSavedBody")}</span>
          </div>
        </Panel>
      </div>
    </>
  );
}

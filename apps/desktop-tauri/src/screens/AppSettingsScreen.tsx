import { useEffect, useState } from "react";
import { appSettingsText } from "../i18n";
import { normalizeSegmentPageSize, SEGMENT_PAGE_SIZES } from "../lib/segmentTableColumns";
import type { TauriAppInfo } from "../tauriCore";
import type { AppPreferences, CoreConnectionState } from "../types/ui";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";

type AppSettingsScreenProps = {
  appInfo: TauriAppInfo | null;
  coreConnection: CoreConnectionState;
  onResetPreferences: () => Promise<void>;
  onSavePreferences: (preferences: AppPreferences) => Promise<void>;
  persistenceAvailable: boolean;
  persistenceMessage: string;
  preferences: AppPreferences;
};

export function AppSettingsScreen({
  appInfo,
  coreConnection,
  onResetPreferences,
  onSavePreferences,
  persistenceAvailable,
  persistenceMessage,
  preferences
}: AppSettingsScreenProps) {
  const [draft, setDraft] = useState<AppPreferences>(preferences);
  const [message, setMessage] = useState(persistenceMessage);
  const [isSaving, setIsSaving] = useState(false);
  const text = appSettingsText(draft.language);
  const visibleFontSize = draft.fontSize === "extraLarge" ? "maximum" : draft.fontSize;
  const coreStatusMessage =
    coreConnection.status === "connected"
      ? `${text.appReady}${coreConnection.baseUrl ? ` / ${coreConnection.baseUrl}` : ""}`
      : coreConnection.message || coreConnection.status;

  useEffect(() => {
    setDraft(preferences);
  }, [preferences]);

  useEffect(() => {
    setMessage(persistenceMessage);
  }, [persistenceMessage]);

  const save = async () => {
    setIsSaving(true);
    try {
      await onSavePreferences(draft);
      setMessage(text.saved);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : text.saveFailed);
    } finally {
      setIsSaving(false);
    }
  };

  const reset = async () => {
    setIsSaving(true);
    try {
      await onResetPreferences();
      setMessage(text.resetDone);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : text.resetFailed);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <ScreenHeader
        title={text.title}
        copy={text.copy}
        actions={
          <button className="primary-button" disabled={isSaving} onClick={save} type="button">
            {isSaving ? "..." : text.save}
          </button>
        }
      />
      <div className="core-read-bar settings-status-bar">
        <span className={`connection-pill ${persistenceAvailable ? "connection-connected" : "connection-unchecked"}`}>
          {persistenceAvailable ? "Tauri" : "Session"}
        </span>
        <span className="small">{message || (persistenceAvailable ? text.saved : text.persistenceUnavailable)}</span>
      </div>
      <div className="layout-grid settings-layout">
        <Panel title={text.displayPanel}>
          <div className="settings-preference-list">
            <label className="settings-preference-row">
              <span>
                <strong>{text.language}</strong>
                <small>{text.languageHelp}</small>
              </span>
              <select
                className="select"
                value={draft.language}
                onChange={(event) => setDraft((current) => ({ ...current, language: event.target.value as AppPreferences["language"] }))}
              >
                <option value="ja">{text.ja}</option>
                <option value="en">{text.en}</option>
              </select>
            </label>
            <label className="settings-preference-row">
              <span>
                <strong>{text.appearance}</strong>
              </span>
              <select
                className="select"
                value={draft.appearance}
                onChange={(event) => setDraft((current) => ({ ...current, appearance: event.target.value as AppPreferences["appearance"] }))}
              >
                <option value="light">{text.light}</option>
                <option value="dark">{text.dark}</option>
                <option value="system">{text.system}</option>
              </select>
            </label>
            <label className="settings-preference-row">
              <span>
                <strong>{text.fontSize}</strong>
              </span>
              <select
                className="select"
                value={visibleFontSize}
                onChange={(event) => setDraft((current) => ({ ...current, fontSize: event.target.value as AppPreferences["fontSize"] }))}
              >
                <option value="standard">{text.standard}</option>
                <option value="large">{text.large}</option>
                <option value="maximum">{text.maximum}</option>
              </select>
            </label>
            <label className="settings-preference-row">
              <span>
                <strong>{text.density}</strong>
              </span>
              <select
                className="select"
                value={draft.density}
                onChange={(event) => setDraft((current) => ({ ...current, density: event.target.value as AppPreferences["density"] }))}
              >
                <option value="standard">{text.standard}</option>
                <option value="compact">{text.compact}</option>
              </select>
            </label>
            <label className="settings-preference-row">
              <span>
                <strong>{text.segmentPageSize}</strong>
                <small>{text.segmentPageSizeHelp}</small>
              </span>
              <select
                className="select"
                value={draft.segmentTable.pageSize}
                onChange={(event) => setDraft((current) => ({
                  ...current,
                  segmentTable: { ...current.segmentTable, pageSize: normalizeSegmentPageSize(Number(event.target.value)) }
                }))}
              >
                {SEGMENT_PAGE_SIZES.map((size) => <option key={size} value={size}>{text.segmentPageSizeOption(size)}</option>)}
              </select>
            </label>
          </div>
        </Panel>
        <Panel title={text.appInfo}>
          <div className="settings-info-list">
            <div className="compact-row">
              <span>{text.coreStatus}</span>
              <span>{coreStatusMessage}</span>
            </div>
            <div className="compact-row">
              <span>{text.appVersion}</span>
              <span>{appInfo ? `${appInfo.appVersion} / ${appInfo.buildProfile}` : text.buildInfoUnavailable}</span>
            </div>
            <div className="context-card">
              <strong>{text.noProviderFields}</strong>
              <span>{text.phaseNote}</span>
            </div>
            {!persistenceAvailable ? (
              <div className="context-card">
                <strong>Session</strong>
                <span>{text.persistenceUnavailable}</span>
              </div>
            ) : null}
            <details className="review-details">
              <summary>{text.diagnostics}</summary>
              <p className="small">{text.diagnosticsCopy}</p>
            </details>
            <div className="button-row">
              <button disabled={isSaving} onClick={reset} type="button">
                {text.reset}
              </button>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}

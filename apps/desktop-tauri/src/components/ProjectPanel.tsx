import { useEffect, useRef, useState } from "react";
import { localizeKnownErrorMessage, useI18n } from "../i18n";
import { isLanguagePresetCode, languagePresetLabel } from "../lib/languagePresets";
import type { CoreProjectCreateRequest } from "../api/coreClient";
import type { DashboardScreenProps } from "../screens/DashboardScreen";
import { isTauriRuntime, selectProjectFolderFromTauri, type ProjectLanguages } from "../tauriCore";
import { Panel } from "./Panel";
import { BackupActions } from "./BackupActions";
import { NewProjectDialog, ProjectDialog, projectPathKey } from "./ProjectDialog";

function dateLabel(timestamp: string, language: string) {
  const date = new Date(Number(timestamp) * 1000);
  return timestamp && Number.isFinite(date.getTime())
    ? date.toLocaleDateString(language, { month: "short", day: "numeric" }) : "";
}

function LanguagePair({ source, target }: ProjectLanguages) {
  const { t, language } = useI18n();
  const name = (code: string) => isLanguagePresetCode(code) ? languagePresetLabel(code, language) : code;
  const from = name(source);
  const to = name(target);
  const description = [t("dashboard.project.sourceLanguage"), from, "→", t("dashboard.project.targetLanguage"), to].join(" ");
  return (
    <span className="project-language-pair" title={description} role="img" aria-label={description}>
      <bdi>{from}</bdi>
      <span className="project-language-arrow">→</span>
      <bdi>{to}</bdi>
    </span>
  );
}

export function ProjectPanel({
  coreConnection, currentProject, history, onHistoryChange, lastProjectState,
  action, onActionHandled, onOpenProject, onCreateProject
}: DashboardScreenProps) {
  const { t, language } = useI18n();
  const [dialog, setDialog] = useState<"new" | "paste" | "clear" | null>(null);
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"pick" | "open" | "create" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [options, setOptions] = useState("");
  const [copied, setCopied] = useState("");
  const locked = useRef(false);
  const native = isTauriRuntime();
  const loading = lastProjectState.status === "loading";
  const offline = coreConnection.managedByTauri && coreConnection.status !== "connected";
  const disabled = Boolean(busy || offline || loading);
  const current = currentProject?.projectPath === coreConnection.projectPath.trim() ? currentProject.projectPath : "";
  const activeLanguages = currentProject && current
    ? { source: currentProject.sourceLanguage, target: currentProject.targetLanguage }
    : null;
  const selected = (value: string) => Boolean(current && projectPathKey(current) === projectPathKey(value));
  const entries = history.recent;
  const showCurrent = current && !entries.slice(0, expanded ? 10 : 5).some(row => selected(row.projectPath));

  function close() {
    setDialog(null);
    setError("");
  }

  function describeFailure(reason: unknown, creating: boolean) {
    const code = (reason as { code?: string } | null)?.code;
    switch (code) {
      case "folder_exists": case "project_exists": return t("projects.exists");
      case "folder_not_empty": return t("projects.notEmpty");
      case "folder_unavailable": return t("projects.access");
      case "unsupported_schema_version": return t("projects.old");
      case "project_not_found": case "invalid_project": return t("projects.missing");
      case "not_found": if (creating) return t("projects.oldCore"); break;
      case "network_error": case "invalid_response": if (creating) return t("projects.unknown"); break;
    }
    return reason instanceof Error
      ? localizeKnownErrorMessage(language, reason.message)
      : t(creating ? "dashboard.project.createFailed" : "projects.missing");
  }

  async function run(value?: string | CoreProjectCreateRequest) {
    if (locked.current || disabled) return;
    locked.current = true;
    setError("");
    const creating = typeof value === "object";
    try {
      if (creating) {
        setBusy("create");
        await onCreateProject(value);
      } else {
        let chosen = value;
        if (chosen === undefined) {
          setBusy("pick");
          try {
            chosen = await selectProjectFolderFromTauri("open", language, current || entries[0]?.projectPath) ?? undefined;
          } catch {
            setError(t("projects.pickFallback"));
            return;
          }
        }
        if (!chosen?.trim()) return;
        if (!selected(chosen)) {
          setBusy("open");
          await onOpenProject(chosen);
        }
      }
      setOptions("");
      close();
    } catch (reason) {
      setError(describeFailure(reason, creating));
    } finally {
      locked.current = false;
      setBusy(null);
    }
  }

  function start(next: "new" | "paste" | "open") {
    if (disabled || locked.current) return;
    setError("");
    if (next === "open" && native) void run();
    else setDialog(next === "new" ? "new" : "paste");
  }

  useEffect(() => {
    if (!action || disabled) return;
    onActionHandled();
    start(action);
  }, [action, disabled]);

  const manualInput = (
    <form className="project-actions" onSubmit={event => { event.preventDefault(); if (path.trim()) void run(path.trim()); }}>
      <input aria-label={t("projects.folder")} className="input" value={path} disabled={disabled}
        onChange={e => setPath(e.target.value)} placeholder={t("projects.folder")} />
      <button className="primary-button" disabled={disabled || !path.trim()}>{t(busy === "open" ? "dashboard.project.opening" : "projects.open")}</button>
    </form>
  );
  const message = error && <div className="project-problem" role="alert">{error}</div>;
  return (
    <Panel title={t("dashboard.panel.project")}>
      <div data-project-busy={Boolean(busy)} className="project-manager" aria-busy={Boolean(busy)}>
        {offline && <div role="status" className="muted small">
          {t(coreConnection.status === "initializing" ? "dashboard.project.coreStarting" : "dashboard.project.coreUnavailable")}
        </div>}
        {showCurrent && <div className="project-preview">
          <div className="project-actions">
            <strong>{currentProject?.displayName}</strong>
            {activeLanguages && <LanguagePair {...activeLanguages} />}
            <span className="connection-pill connection-connected">{t("projects.current")}</span>
          </div>
          <div className="small muted">{current}</div>
        </div>}
        <div className="project-actions">
          {native && <button disabled={disabled} className={!current && entries.length ? "primary-button" : ""}
            onClick={() => start("open")} aria-keyshortcuts="Control+O Meta+O">{t("dashboard.project.open")}</button>}
          <button disabled={disabled} className={!current && !entries.length ? "primary-button" : ""}
            aria-keyshortcuts="Control+N Meta+N" onClick={() => start("new")}>
            <span aria-hidden="true">＋ </span>{t("projects.fresh")}
          </button>
          {native && <button className="compact-secondary-button" disabled={disabled} onClick={() => start("paste")}>{t("projects.paste")}</button>}
        </div>
        {!native && manualInput}
        <BackupActions config={coreConnection} current={current} disabled={disabled}
          name={currentProject?.displayName} onOpen={onOpenProject} />
        {!dialog && message}
        {!dialog && error && native && <button disabled={disabled} onClick={() => start("open")}>{t("projects.choose")}</button>}
        <div className="project-actions project-history-heading">
          <strong>{t("projects.recent")}</strong>
          <button className="compact-secondary-button"
            disabled={disabled || (!entries.length && !history.lastCreateParent && lastProjectState.status !== "error")}
            onClick={() => setDialog("clear")}>{t("projects.clear")}</button>
        </div>
        {lastProjectState.status === "error" && <div className="project-problem" role="alert">{t("projects.historyError")}</div>}
        {loading ? <div className="small muted" role="status">{t("dashboard.status.loading")}</div>
          : entries.length === 0 && <div className="small muted">{t("projects.empty")}</div>}
        <div>
          {entries.slice(0, expanded ? 10 : 5).map(({ projectPath, updatedAt, languages }) => {
            const active = selected(projectPath);
            const pair = active ? activeLanguages : languages;
            const name = active ? currentProject!.displayName : projectPathKey(projectPath).split("/").pop() || projectPath;
            return <div className="recent-entry" key={projectPath}>
              <div className="project-actions">
                <button className="recent-open" onClick={() => { if (!active) void run(projectPath); }} aria-current={active || undefined} disabled={disabled} title={projectPath}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18Z" /></svg>
                  <span className="recent-project-info">
                    <span className="recent-project-title">
                      <strong>{name}</strong>
                      {pair && <LanguagePair {...pair} />}
                    </span>
                    <span className="muted small">{projectPath}</span>
                  </span>
                </button>
                {active ? <span className="connection-pill connection-connected">{t("projects.current")}</span>
                  : <span className="muted small">{dateLabel(updatedAt, language)}</span>}
                <button className="compact-secondary-button" disabled={disabled} aria-label={t("projects.options") + " " + name}
                  aria-expanded={options === projectPath} onClick={() => { setOptions(options === projectPath ? "" : projectPath); setCopied(""); }}>…</button>
              </div>
              {options === projectPath && <div className="project-preview">
                <div className="small">{projectPath}</div>
                <div className="project-actions">
                  <button className="compact-secondary-button" onClick={async () => {
                    try { await navigator.clipboard.writeText(projectPath); setCopied(t("projects.copied")); }
                    catch { setCopied(t("projects.copyError")); }
                  }}>{t("projects.copy")}</button>
                  <button className="compact-secondary-button" disabled={disabled} onClick={() => {
                    setOptions(""); void onHistoryChange({ action: "remove", path: projectPath });
                  }}>{t("projects.remove")}</button>
                  <span className="muted small" role="status">{copied}</span>
                </div>
              </div>}
            </div>;
          })}
        </div>
        {entries.length > 5 && <button className="compact-secondary-button" onClick={() => setExpanded(!expanded)}>
          {t(expanded ? "projects.less" : "projects.more")}
        </button>}
        {dialog === "new" && <NewProjectDialog initial={history.lastCreateParent ?? history.defaultParent ?? ""}
          cancel={close} submit={request => void run(request)} busy={Boolean(busy)} error={error} />}
        {dialog === "paste" && <ProjectDialog title={t("projects.paste")} cancel={close} busy={Boolean(busy)}>
          {manualInput}{message}
          <div className="project-actions project-footer"><button disabled={disabled} onClick={close}>{t("projects.cancel")}</button></div>
        </ProjectDialog>}
        {dialog === "clear" && <ProjectDialog title={t("projects.clear")} busy={false} cancel={close}>
          <p>{t("projects.confirm")}</p>
          <div className="project-actions project-footer">
            <button onClick={close}>{t("projects.cancel")}</button>
            <button onClick={() => { close(); void onHistoryChange({ action: "clear" }); }}>{t("projects.clear")}</button>
          </div>
        </ProjectDialog>}
        {!dialog && busy && <ProjectDialog title={t(busy === "pick" ? "dashboard.project.selectingFolder" : "dashboard.project.opening")}
          busy cancel={close}><progress /></ProjectDialog>}
      </div>
    </Panel>
  );
}

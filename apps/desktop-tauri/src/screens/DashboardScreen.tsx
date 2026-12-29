import { useEffect, useRef, useState } from "react";
import {
  getDashboardSummary,
  type CoreProjectCreateRequest,
  type CoreProjectDto,
  type CoreProjectResponse
} from "../api/coreClient";
import type { CoreConnectionState, LastProjectDevState, ScreenId } from "../types/ui";
import { Field } from "../components/FormControls";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { localizeKnownErrorMessage, useI18n, type I18nContextValue } from "../i18n";
import {
  isLanguagePresetCode,
  languagePresetLabel,
  languagePresets,
  type LanguagePresetCode
} from "../lib/languagePresets";
import { logDiagnostic, safeErrorDetails, safePathLabel, safeUrlHostPort, warnDiagnostic } from "../lib/safeDiagnostics";
import { selectProjectFolderFromTauri } from "../tauriCore";

type DashboardScreenProps = {
  coreConnection: CoreConnectionState;
  currentProject: CoreProjectDto | null;
  lastProjectState: LastProjectDevState;
  onCreateProject: (request: CoreProjectCreateRequest) => Promise<CoreProjectResponse>;
  onClearLastProjectPath: () => Promise<void>;
  onNavigate: (screen: ScreenId) => void;
  onOpenProject: (projectPath: string) => Promise<CoreProjectResponse>;
};

type DashboardCoreSummary = {
  totalSegments: number;
  untranslated: number;
  machineTranslated: number;
  needsReview: number;
  reviewed: number;
  manualFixed: number;
  error: number;
  characters: number;
  glossary: number;
  relations: number;
  workContexts: number;
  imports: number;
  latestImportName: string | null;
  latestImportSegments: number | null;
};

const emptySummary: DashboardCoreSummary = {
  totalSegments: 0,
  untranslated: 0,
  machineTranslated: 0,
  needsReview: 0,
  reviewed: 0,
  manualFixed: 0,
  error: 0,
  characters: 0,
  glossary: 0,
  relations: 0,
  workContexts: 0,
  imports: 0,
  latestImportName: null,
  latestImportSegments: null
};

const showDevDiagnostics = import.meta.env?.DEV === true;
const customLanguageSelectValue = "custom";

export function DashboardScreen({
  coreConnection,
  currentProject,
  lastProjectState,
  onCreateProject,
  onClearLastProjectPath,
  onNavigate,
  onOpenProject
}: DashboardScreenProps) {
  const i18n = useI18n();
  const { language, t } = i18n;
  const [displayName, setDisplayName] = useState("");
  const [projectPath, setProjectPath] = useState(coreConnection.projectPath);
  const [sourceLanguage, setSourceLanguage] = useState("ja");
  const [targetLanguage, setTargetLanguage] = useState("en");
  const [isProjectBusy, setIsProjectBusy] = useState(false);
  const [isSelectingFolder, setIsSelectingFolder] = useState(false);
  const [projectMessage, setProjectMessage] = useState(t("topbar.noProject"));
  const [projectStatus, setProjectStatus] = useState<"idle" | "success" | "error">("idle");
  const [summary, setSummary] = useState<DashboardCoreSummary>(emptySummary);
  const [summaryStatus, setSummaryStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [summaryMessage, setSummaryMessage] = useState(t("dashboard.summary.message"));
  const summaryRequestSequenceRef = useRef(0);
  const summaryAutoLoadedProjectRef = useRef<string | null>(null);
  const summaryActiveRequestIdRef = useRef<number | null>(null);
  const latestProjectPathRef = useRef(coreConnection.projectPath.trim());
  const isCurrentProjectOpen = Boolean(currentProject && currentProject.projectPath === coreConnection.projectPath.trim());
  const isTauriCoreInitializing = Boolean(coreConnection.managedByTauri && coreConnection.status === "initializing");
  const isTauriCoreUnavailable = Boolean(
    coreConnection.managedByTauri &&
      coreConnection.status !== "initializing" &&
      coreConnection.status !== "connected"
  );
  const isProjectActionDisabled = isProjectBusy || isTauriCoreInitializing || isTauriCoreUnavailable;
  const formatCount = (count: number) => t("common.count", { count });

  useEffect(() => {
    setProjectPath(coreConnection.projectPath);
    latestProjectPathRef.current = coreConnection.projectPath.trim();
  }, [coreConnection.projectPath]);

  useEffect(() => {
    if (!currentProject) {
      setProjectStatus(isTauriCoreUnavailable ? "error" : "idle");
      setProjectMessage(
        isTauriCoreInitializing
          ? t("dashboard.project.coreStarting")
          : isTauriCoreUnavailable
            ? t("dashboard.project.coreUnavailable")
            : coreConnection.projectPath.trim()
          ? t("dashboard.project.previousOpenPrompt")
          : t("topbar.noProject")
      );
      return;
    }

    setDisplayName(currentProject.displayName);
    setProjectPath(currentProject.projectPath);
    setSourceLanguage(currentProject.sourceLanguage);
    setTargetLanguage(currentProject.targetLanguage);
    setProjectStatus("success");
    setProjectMessage(t("dashboard.project.openProject", { title: currentProject.displayName }));
  }, [
    currentProject?.displayName,
    currentProject?.projectPath,
    currentProject?.sourceLanguage,
    currentProject?.targetLanguage,
    coreConnection.projectPath,
    coreConnection.status,
    coreConnection.managedByTauri,
    t
  ]);

  const loadDashboardSummary = async (
    successMessage?: string,
    projectPathOverride?: string,
    ignoreIfLoading = true
  ) => {
    if (summaryActiveRequestIdRef.current !== null && ignoreIfLoading) {
      logDiagnostic("dashboard.summary.ignored_already_loading", {
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel((projectPathOverride ?? coreConnection.projectPath).trim())
      });
      return;
    }

    const requestId = ++summaryRequestSequenceRef.current;
    const activeProjectPath = (projectPathOverride ?? coreConnection.projectPath).trim();

    if (!activeProjectPath) {
      setSummary(emptySummary);
      setSummaryStatus("idle");
      setSummaryMessage(t("dashboard.summary.noProjectPath"));
      return;
    }

    if (!projectPathOverride && !isCurrentProjectOpen) {
      setSummary(emptySummary);
      setSummaryStatus("idle");
      setSummaryMessage(
        lastProjectState.path
          ? t("dashboard.summary.previousOpenPrompt")
          : t("dashboard.summary.message")
      );
      return;
    }

    summaryActiveRequestIdRef.current = requestId;
    setSummaryStatus("loading");
    setSummaryMessage(t("dashboard.summary.loading"));
    logDiagnostic("dashboard.summary.start", {
      requestId,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      project: safePathLabel(activeProjectPath)
    });

    try {
      const response = await getDashboardSummary(coreConnection, { projectPath: activeProjectPath });

      if (
        requestId !== summaryRequestSequenceRef.current ||
        latestProjectPathRef.current !== activeProjectPath
      ) {
        warnDiagnostic("dashboard.summary.ignored_stale", {
          requestId,
          endpoint: safeUrlHostPort(coreConnection.baseUrl),
          project: safePathLabel(activeProjectPath)
        });
        return;
      }

      setSummary({
        totalSegments: response.segmentCount,
        untranslated: response.translationStatusCounts.untranslated ?? 0,
        machineTranslated: response.translationStatusCounts.machine_translated ?? 0,
        needsReview: response.translationStatusCounts.needs_review ?? 0,
        reviewed: response.translationStatusCounts.reviewed ?? 0,
        manualFixed: response.translationStatusCounts.manual_fixed ?? 0,
        error: response.translationStatusCounts.error ?? 0,
        characters: response.characterCount,
        glossary: response.glossaryCount,
        relations: response.relationCount,
        workContexts: response.workContextCount,
        imports: response.importCount,
        latestImportName: response.latestImportName,
        latestImportSegments: response.latestImportSegments
      });
      setSummaryStatus("success");
      setSummaryMessage(successMessage ?? t("dashboard.summary.calculated"));
      logDiagnostic("dashboard.summary.success", {
        requestId,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel(activeProjectPath)
      });
    } catch (error) {
      warnDiagnostic("dashboard.summary.failure", {
        requestId,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel(activeProjectPath),
        error: safeErrorDetails(error)
      });
      if (latestProjectPathRef.current === activeProjectPath) {
        setSummaryStatus("error");
        const detail = isDashboardInvalidResponseError(error)
          ? t("dashboard.summary.invalidResponse")
          : t("dashboard.summary.failed");
        setSummaryMessage(t("dashboard.summary.projectOpenPrefix", { detail }));
      }
    } finally {
      if (summaryActiveRequestIdRef.current === requestId) {
        summaryActiveRequestIdRef.current = null;
      }
    }
  };

  useEffect(() => {
    if (!isCurrentProjectOpen) {
      summaryAutoLoadedProjectRef.current = null;
      setSummary(emptySummary);
      setSummaryStatus("idle");
      setSummaryMessage(
        lastProjectState.path
          ? t("dashboard.summary.previousOpenPrompt")
          : t("dashboard.summary.message")
      );
      return;
    }

    const activeProjectPath = coreConnection.projectPath.trim();

    if (summaryAutoLoadedProjectRef.current === activeProjectPath) {
      return;
    }

    summaryAutoLoadedProjectRef.current = activeProjectPath;
    void loadDashboardSummary(t("dashboard.summary.loaded"), undefined, false);
  }, [coreConnection.projectPath, currentProject?.projectPath, lastProjectState.path, t]);

  const createProject = async () => {
    logDiagnostic("dashboard.project_create.clicked", {
      ready: !isProjectActionDisabled,
      status: coreConnection.status,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      project: safePathLabel(projectPath)
    });

    const normalizedSourceLanguage = sourceLanguage.trim();
    const normalizedTargetLanguage = targetLanguage.trim();

    if (!displayName.trim() || !projectPath.trim() || !normalizedSourceLanguage || !normalizedTargetLanguage) {
      setProjectStatus("error");
      setProjectMessage(t("dashboard.validation.requiredFields"));
      return;
    }

    setIsProjectBusy(true);
    setProjectStatus("idle");
    setProjectMessage(t("dashboard.project.creating"));

    try {
      const response = await onCreateProject({
        displayName: displayName.trim(),
        projectPath: projectPath.trim(),
        sourceLanguage: normalizedSourceLanguage,
        targetLanguage: normalizedTargetLanguage
      });
      setProjectPath(response.project.projectPath);
      setDisplayName(response.project.displayName);
      setSourceLanguage(response.project.sourceLanguage);
      setTargetLanguage(response.project.targetLanguage);
      setProjectStatus("success");
      setProjectMessage(t("dashboard.project.createdLoading"));
    } catch (error) {
      warnDiagnostic("dashboard.project_create.failure", {
        status: coreConnection.status,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel(projectPath),
        error: safeErrorDetails(error)
      });
      setProjectStatus("error");
      setProjectMessage(error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("dashboard.project.createFailed"));
    } finally {
      setIsProjectBusy(false);
    }
  };

  const openProject = async () => {
    logDiagnostic("dashboard.project_open.clicked", {
      ready: !isProjectActionDisabled,
      status: coreConnection.status,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      project: safePathLabel(projectPath)
    });

    if (!projectPath.trim()) {
      setProjectStatus("error");
      setProjectMessage(t("dashboard.validation.projectFolderRequired"));
      return;
    }

    setIsProjectBusy(true);
    setProjectStatus("idle");
    setProjectMessage(t("dashboard.project.opening"));

    try {
      const response = await onOpenProject(projectPath.trim());
      setProjectPath(response.project.projectPath);
      setDisplayName(response.project.displayName);
      setSourceLanguage(response.project.sourceLanguage);
      setTargetLanguage(response.project.targetLanguage);
      setProjectStatus("success");
      setProjectMessage(t("dashboard.project.openedLoading"));
    } catch (error) {
      warnDiagnostic("dashboard.project_open.failure", {
        status: coreConnection.status,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel(projectPath),
        error: safeErrorDetails(error)
      });
      setProjectStatus("error");
      setProjectMessage(
        error instanceof Error
          ? t("dashboard.project.openFailedWithDetail", { detail: localizeKnownErrorMessage(language, error.message) })
          : t("dashboard.project.openFailed")
      );
    } finally {
      setIsProjectBusy(false);
    }
  };

  const selectProjectFolder = async (useTitleSubfolder = false) => {
    setIsSelectingFolder(true);
    setProjectStatus("idle");
    setProjectMessage(t("dashboard.project.selectingFolder"));

    try {
      const selectedFolder = await selectProjectFolderFromTauri();

      if (!selectedFolder) {
        setProjectMessage(
          t("dashboard.project.folderPickerUnavailable"),
        );
        return;
      }

      const nextProjectPath = useTitleSubfolder && displayName.trim()
        ? joinPath(selectedFolder, safeProjectFolderName(displayName))
        : selectedFolder;
      setProjectPath(nextProjectPath);
      setProjectMessage(
        useTitleSubfolder && displayName.trim()
          ? t("dashboard.project.folderSetWithTitle")
          : t("dashboard.project.folderSet")
      );
    } catch (error) {
      setProjectStatus("error");
      setProjectMessage(error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("dashboard.project.folderSelectFailed"));
    } finally {
      setIsSelectingFolder(false);
    }
  };

  return (
    <>
      <ScreenHeader
        title={t("dashboard.title")}
        copy={t("dashboard.copy")}
        actions={
          <>
            <button onClick={() => onNavigate("import")} type="button">
              {t("dashboard.action.import")}
            </button>
            <button className="primary-button" onClick={() => onNavigate("review")} type="button">
              {t("dashboard.action.startTranslation")}
            </button>
            <button disabled={summaryStatus === "loading"} onClick={() => loadDashboardSummary(t("dashboard.summary.reloaded"))} type="button">
              {summaryStatus === "loading" ? t("dashboard.action.recounting") : t("dashboard.action.recount")}
            </button>
          </>
        }
      />
      <div className="layout-grid grid-2 dashboard-grid">
        <Panel
          title={t("dashboard.panel.project")}
          meta={<span className={`connection-pill connection-${projectStatus === "success" ? "connected" : projectStatus === "error" ? "error" : "unchecked"}`}>
            {projectStatus === "success" ? t("dashboard.status.done") : projectStatus === "error" ? t("dashboard.status.error") : t("dashboard.status.notRun")}
          </span>}
        >
          <div className="human-note-copy">
            {isTauriCoreInitializing
              ? t("dashboard.project.coreStarting")
              : t("dashboard.project.help")}
          </div>
          {showDevDiagnostics ? (
            <div className="muted small">
              {t("dashboard.project.diagnostic")}: Core {coreConnection.status} / {safeUrlHostPort(coreConnection.baseUrl)}
            </div>
          ) : null}
          <div className="field-grid">
            <Field label={t("dashboard.project.name")} onChange={setDisplayName} value={displayName} />
            <div className="field-label">{t("dashboard.project.folder")}</div>
            <div className="path-input-row">
              <input
                aria-label={t("dashboard.project.folder")}
                className="input"
                onChange={(event) => setProjectPath(event.target.value)}
                placeholder={t("dashboard.project.folderPlaceholder")}
                value={projectPath}
              />
              <button disabled={isProjectBusy || isSelectingFolder} onClick={() => selectProjectFolder()} type="button">
                {isSelectingFolder ? t("dashboard.project.selectingFolder") : t("dashboard.project.selectFolder")}
              </button>
              <span className="muted small path-input-help">
                {t("dashboard.project.folderHelp")}
              </span>
              <div className="path-input-help">
                <button
                  disabled={isProjectBusy || isSelectingFolder || !displayName.trim()}
                  onClick={() => selectProjectFolder(true)}
                  type="button"
                >
                  {isSelectingFolder ? t("dashboard.project.selectingFolder") : t("dashboard.project.selectNewLocation")}
                </button>
              </div>
            </div>
            <LanguageCodeField
              code={sourceLanguage}
              label={t("dashboard.project.sourceLanguage")}
              onChange={setSourceLanguage}
              t={t}
              language={language}
            />
            <LanguageCodeField
              code={targetLanguage}
              label={t("dashboard.project.targetLanguage")}
              onChange={setTargetLanguage}
              t={t}
              language={language}
            />
          </div>
          <div className="inline-toolbar lower-toolbar">
            <button disabled={isProjectActionDisabled} onClick={createProject} type="button">
              {t("dashboard.project.create")}
            </button>
            <button disabled={isProjectActionDisabled} onClick={openProject} type="button">
              {t("dashboard.project.open")}
            </button>
            <button disabled={isProjectBusy || lastProjectState.status === "loading"} onClick={onClearLastProjectPath} type="button">
              {t("dashboard.project.clearSavedPath")}
            </button>
          </div>
          <div className={`context-card import-result import-result-${lastProjectState.status === "error" ? "error" : lastProjectState.status === "saved" || lastProjectState.status === "restored" || lastProjectState.status === "cleared" ? "success" : "idle"}`}>
            <strong>{t("dashboard.previousProject")}</strong>
            <span>{lastProjectStatusMessage(lastProjectState, i18n)}</span>
            {lastProjectState.path ? (
              <span className="muted small text-wrap-anywhere">{t("dashboard.previousProject.candidate")}: {lastProjectState.path}</span>
            ) : (
              <span className="muted small">{t("dashboard.previousProject.none")}</span>
            )}
          </div>
          <div className={`context-card import-result import-result-${projectStatus}`}>
            <strong>{projectStatus === "success" ? t("dashboard.panel.project") : projectStatus === "error" ? t("dashboard.status.error") : t("dashboard.project.state")}</strong>
            <span>{projectMessage}</span>
            {currentProject ? (
              <span className="muted small text-wrap-anywhere">
                {t("dashboard.project.current")}: {currentProject.displayName} / {currentProject.sourceLanguage} -&gt; {currentProject.targetLanguage} / {currentProject.projectPath}
              </span>
            ) : (
              <span className="muted small">{t("dashboard.project.noOpen")}</span>
            )}
          </div>
        </Panel>
        <Panel
          title={t("dashboard.panel.next")}
          meta={<span className={`connection-pill connection-${summaryStatus === "success" ? "connected" : summaryStatus === "error" ? "error" : "unchecked"}`}>
            {summaryStatus === "loading" ? t("dashboard.status.loading") : summaryStatus === "success" ? t("dashboard.status.realData") : summaryStatus === "error" ? t("dashboard.status.error") : t("dashboard.status.notLoaded")}
          </span>}
        >
          <p className="muted small dashboard-summary-message">{summaryMessage}</p>
          {buildNextSteps(summary, i18n, formatCount).map((step, index) => (
            <button className="step-button" key={step.label} onClick={() => onNavigate(step.target)} type="button">
              <span className="step-number">{index + 1}</span>
              <span>{step.label}</span>
              <strong>{step.count}</strong>
            </button>
          ))}
        </Panel>
        <Panel title={t("dashboard.panel.progress")}>
          {[
            [t("dashboard.metric.segments"), formatCount(summary.totalSegments)],
            [t("dashboard.metric.untranslated"), formatCount(summary.untranslated)],
            [t("dashboard.metric.machineTranslated"), formatCount(summary.machineTranslated)],
            [t("dashboard.metric.reviewedManual"), formatCount(summary.reviewed + summary.manualFixed)],
            [t("dashboard.metric.needsReviewError"), formatCount(summary.needsReview + summary.error)]
          ].map(([label, value]) => (
            <div className="metric-row" key={label}>
              <span>{label}</span>
              <span className="metric-value">{value}</span>
            </div>
          ))}
        </Panel>
        <Panel title={t("dashboard.panel.context")}>
          {[
            [t("dashboard.context.characters"), formatCount(summary.characters)],
            [t("dashboard.context.glossary"), formatCount(summary.glossary)],
            [t("dashboard.context.relations"), formatCount(summary.relations)],
            [t("dashboard.context.workContexts"), formatCount(summary.workContexts)],
            [t("dashboard.context.imports"), formatCount(summary.imports)]
          ].map(([label, value]) => (
            <div className="compact-row" key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
          <div className="layer-list">
            <span>{t("dashboard.context.check")}</span>
            <span>{t("dashboard.context.aiUses")}</span>
          </div>
        </Panel>
        <Panel title={t("dashboard.panel.latestImport")}>
          {summary.latestImportName ? (
            <div className="compact-row">
              <span className="text-wrap-anywhere">{summary.latestImportName}</span>
              <strong>{formatCount(summary.latestImportSegments ?? 0)}</strong>
            </div>
          ) : (
            <div className="human-note-copy">{t("dashboard.import.none")}</div>
          )}
          <button className="step-button" onClick={() => onNavigate("import")} type="button">
            <span className="step-number">TXT</span>
            <span>{t("dashboard.import.go")}</span>
            <strong>{formatCount(summary.imports)}</strong>
          </button>
        </Panel>
      </div>
    </>
  );
}

function joinPath(parent: string, child: string): string {
  const normalizedParent = parent.replace(/[\\/]+$/, "");
  const separator = normalizedParent.includes("\\") && !normalizedParent.includes("/") ? "\\" : "/";
  return `${normalizedParent}${separator}${child}`;
}

function safeProjectFolderName(value: string): string {
  const sanitized = value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/[. ]+$/g, "")
    .slice(0, 80);

  return sanitized || "milfiyu-project";
}

function LanguageCodeField({
  code,
  label,
  language,
  onChange,
  t
}: {
  code: string;
  label: string;
  language: I18nContextValue["language"];
  onChange: (value: string) => void;
  t: I18nContextValue["t"];
}) {
  const trimmedCode = code.trim();
  const selectValue = isLanguagePresetCode(trimmedCode) ? trimmedCode : customLanguageSelectValue;
  const isCustom = selectValue === customLanguageSelectValue;

  const handleSelectChange = (nextValue: string) => {
    if (nextValue === customLanguageSelectValue) {
      onChange(isLanguagePresetCode(trimmedCode) ? "" : trimmedCode);
      return;
    }
    onChange(nextValue);
  };

  return (
    <>
      <div className="field-label">{label}</div>
      <div className="language-code-control">
        <select
          aria-label={label}
          className="select"
          onChange={(event) => handleSelectChange(event.target.value)}
          value={selectValue}
        >
          {languagePresets.map((preset) => (
            <option key={preset.code} value={preset.code}>
              {languagePresetOptionLabel(preset.code, language)}
            </option>
          ))}
          <option value={customLanguageSelectValue}>{t("dashboard.language.custom")}</option>
        </select>
        {isCustom ? (
          <label className="language-custom-field">
            <span className="field-label">{t("dashboard.language.customCode")}</span>
            <input
              className="input"
              onChange={(event) => onChange(event.target.value)}
              placeholder={t("dashboard.language.customPlaceholder")}
              value={code}
            />
            <span className="muted small">{t("dashboard.language.customHelp")}</span>
          </label>
        ) : null}
      </div>
    </>
  );
}

function languagePresetOptionLabel(code: LanguagePresetCode, language: I18nContextValue["language"]): string {
  return `${languagePresetLabel(code, language)} (${code})`;
}

function buildNextSteps(
  summary: DashboardCoreSummary,
  i18n: I18nContextValue,
  formatCount: (count: number) => string
): Array<{ label: string; count: string; target: ScreenId }> {
  const { t } = i18n;

  if (summary.totalSegments === 0) {
    return [
      { label: t("dashboard.next.importTxt"), count: t("dashboard.count.notImported"), target: "import" },
      { label: t("dashboard.next.prepareContext"), count: formatCount(summary.workContexts), target: "contextScopes" },
      { label: t("dashboard.next.registerCharacters"), count: formatCount(summary.characters), target: "characters" }
    ];
  }

  return [
    { label: t("dashboard.next.reviewSegments"), count: `${summary.untranslated}${t("dashboard.count.untranslated")}`, target: "segments" },
    {
      label: t("dashboard.next.reviewAi"),
      count: formatCount(summary.machineTranslated + summary.needsReview + summary.error),
      target: "review"
    },
    { label: t("dashboard.next.refineContext"), count: formatCount(summary.workContexts), target: "contextScopes" },
    { label: t("dashboard.next.exportCsv"), count: formatCount(summary.reviewed + summary.manualFixed), target: "export" }
  ];
}

function isDashboardInvalidResponseError(error: unknown): boolean {
  return error instanceof Error && (error.message.includes("\u5fdc\u7b54\u5f62\u5f0f") || error.message.includes("invalid_response"));
}

function lastProjectStatusMessage(state: LastProjectDevState, i18n: I18nContextValue): string {
  const { t } = i18n;

  switch (state.status) {
    case "idle":
      return t("dashboard.previousProject.idle");
    case "loading":
      return t("dashboard.previousProject.loading");
    case "restored":
      return t("dashboard.previousProject.loaded");
    case "empty":
      return t("dashboard.previousProject.empty");
    case "saved":
      return t("dashboard.previousProject.saved");
    case "cleared":
      return t("dashboard.previousProject.cleared");
    case "error":
      return state.message;
    default:
      return state.message;
  }
}

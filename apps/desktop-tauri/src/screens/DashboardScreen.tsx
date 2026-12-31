import { useEffect, useRef, useState } from "react";
import {
  getDashboardSummary,
  type CoreProjectCreateRequest,
  type CoreProjectDto,
  type CoreProjectResponse
} from "../api/coreClient";
import type { CoreConnectionState, LastProjectDevState, ScreenId } from "../types/ui";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { useI18n, type I18nContextValue } from "../i18n";
import { ProjectPanel } from "../components/ProjectPanel";
import { logDiagnostic, safeErrorDetails, safePathLabel, safeUrlHostPort, warnDiagnostic } from "../lib/safeDiagnostics";
import type { ProjectHistory, HistoryRequest } from "../tauriCore";

export type DashboardScreenProps = {
  coreConnection: CoreConnectionState;
  currentProject: CoreProjectDto | null;
  lastProjectState: LastProjectDevState;
  onCreateProject: (request: CoreProjectCreateRequest) => Promise<CoreProjectResponse>;
  history: ProjectHistory;
  onHistoryChange: (request: HistoryRequest) => Promise<void>;
  action: "new" | "open" | null;
  onActionHandled: () => void;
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

export function DashboardScreen(props: DashboardScreenProps) {
  const { coreConnection, currentProject, lastProjectState, onNavigate } = props;
  const i18n = useI18n();
  const { t } = i18n;
  const [summary, setSummary] = useState<DashboardCoreSummary>(emptySummary);
  const [summaryStatus, setSummaryStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [summaryMessage, setSummaryMessage] = useState(t("dashboard.summary.message"));
  const summaryRequestSequenceRef = useRef(0);
  const summaryAutoLoadedProjectRef = useRef<string | null>(null);
  const summaryActiveRequestIdRef = useRef<number | null>(null);
  const latestProjectPathRef = useRef(coreConnection.projectPath.trim());
  const isCurrentProjectOpen = Boolean(currentProject && currentProject.projectPath === coreConnection.projectPath.trim());
  const formatCount = (count: number) => t("common.count", { count });

  useEffect(() => {
    latestProjectPathRef.current = coreConnection.projectPath.trim();
  }, [coreConnection.projectPath]);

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
        <ProjectPanel {...props} />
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

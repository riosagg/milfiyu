import { useEffect, useRef, useState } from "react";
import { AutomaticBackupProvider } from "./components/AutomaticBackup";
import {
  clearLastProject,
  createProject,
  getLastProject,
  listSegments,
  openProject,
  setLastProject,
  type CoreProjectCreateRequest,
  type CoreProjectDto,
  type CoreProjectResponse,
  type CoreSegmentDto,
  type CoreSegmentListFilters,
  type CoreSegmentListResponse
} from "./api/coreClient";
import { AppShell } from "./components/AppShell";
import { I18nProvider, getNavigationItems, localizeKnownErrorMessage, translate } from "./i18n";
import {
  defaultAppPreferences,
  defaultProviderPreviewSettings,
  normalizeAppPreferences,
  providerPreviewSettingsFromPersisted,
  providerSettingsFromPreview,
  providerSettingsWithSelectedMode
} from "./lib/appPreferences";
import { DEFAULT_SEGMENT_PAGE_SIZE, normalizeSegmentTableVisibleColumnKeys } from "./lib/segmentTableColumns";
import { coreSegmentToRow, segmentRowKey } from "./lib/segmentRows";
import { logDiagnostic, safeErrorDetails, safePathLabel, safeUrlHostPort, warnDiagnostic } from "./lib/safeDiagnostics";
import { segments as mockSegments } from "./mock/fixtures";
import { AppSettingsScreen } from "./screens/AppSettingsScreen";
import { DashboardScreen } from "./screens/DashboardScreen";
import { ImportScreen } from "./screens/ImportScreen";
import { SegmentWorkspaceScreen } from "./screens/SegmentWorkspaceScreen";
import { SpeakerTaggingScreen } from "./screens/SpeakerTaggingScreen";
import { ListenerTaggingScreen } from "./screens/ListenerTaggingScreen";
import { ChapterSceneContextScreen } from "./screens/ChapterSceneContextScreen";
import { CharacterScreen } from "./screens/CharacterScreen";
import { RelationshipScreen } from "./screens/RelationshipScreen";
import { GlossaryScreen } from "./screens/GlossaryScreen";
import { ReviewScreen, type ReviewScreenHandle } from "./screens/ReviewScreen";
import { ExportScreen } from "./screens/ExportScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import {
  updateProjectHistory,
  type ProjectHistory,
  type HistoryRequest,
  isTauriRuntime,
  readTauriAppInfo,
  readTauriAppPreferences,
  readTauriCoreConnection,
  saveTauriAppPreferences,
  type TauriAppInfo
} from "./tauriCore";
import type {
  AppPreferences,
  CoreConnectionState,
  LastProjectDevState,
  ProviderPreviewSettings,
  ProviderSettingsMode,
  ScreenId,
  SegmentDisplayState,
  SegmentTableColumnKey
} from "./types/ui";

type TaggingShortcutMap = Record<string, string>;
type ProjectTaggingShortcuts = {
  speaker: TaggingShortcutMap;
  speakerAdvanceToNextUnset: boolean;
  listener: TaggingShortcutMap;
  listenerAdvanceToNextUnset: boolean;
};

const emptyProjectTaggingShortcuts: ProjectTaggingShortcuts = {
  speaker: {},
  speakerAdvanceToNextUnset: true,
  listener: {},
  listenerAdvanceToNextUnset: true
};

const initialLastProjectState: LastProjectDevState = {
  status: "idle",
  message: "前回のプロジェクト保存場所はまだ読込していません",
  path: null,
  updatedAt: null
};

export default function App() {
  const [isTauriCoreRuntime] = useState(() => isTauriRuntime());
  const [activeScreen, setActiveScreen] = useState<ScreenId>("dashboard");
  const reviewRef = useRef<ReviewScreenHandle>(null);
  const [appPreferences, setAppPreferences] = useState<AppPreferences>(defaultAppPreferences);
  const segmentPageSize = appPreferences.segmentTable.pageSize;
  const segmentPageSizeRef = useRef(segmentPageSize);
  segmentPageSizeRef.current = segmentPageSize;
  const [appPreferencesPersistence, setAppPreferencesPersistence] = useState({
    available: isTauriCoreRuntime,
    message: isTauriCoreRuntime ? "アプリ設定を読み込み中" : "ブラウザ単体ではUI設定は現在のセッションだけに適用されます"
  });
  const [appInfo, setAppInfo] = useState<TauriAppInfo | null>(null);
  const [coreConnection, setCoreConnection] = useState<CoreConnectionState>({
    baseUrl: isTauriCoreRuntime ? "" : "http://127.0.0.1:4517",
    token: "",
    projectPath: "",
    managedByTauri: isTauriCoreRuntime,
    status: isTauriCoreRuntime ? "initializing" : "unchecked",
    message: isTauriCoreRuntime ? "Core起動中です" : "未接続"
  });
  const [currentProject, setCurrentProject] = useState<CoreProjectDto | null>(null);
  const [segmentDisplay, setSegmentDisplay] = useState<SegmentDisplayState>({
    rows: [],
    selectedRowId: undefined,
    selectedNo: 0,
    dataSource: "core",
    loadMessage: "プロジェクトを開くとセグメントを読み込みできます",
    total: 0,
    projectTotal: 0,
    limit: DEFAULT_SEGMENT_PAGE_SIZE,
    offset: 0
  });
  const [taggingShortcutsByProjectPath, setTaggingShortcutsByProjectPath] = useState<Record<string, ProjectTaggingShortcuts>>({});
  const [providerPreviewSettings, setProviderPreviewSettings] = useState<ProviderPreviewSettings>(defaultProviderPreviewSettings);
  const [reasoningEffortReset, setReasoningEffortReset] = useState(false);
  const [lastProjectState, setLastProjectState] = useState<LastProjectDevState>(initialLastProjectState);
  const coreConnectionRef = useRef(coreConnection);
  const lastProjectPathRef = useRef(coreConnection.projectPath);
  const [history, setHistory] = useState<ProjectHistory>({ recent: [], lastCreateParent: null, defaultParent: null });
  const [projectAction, setProjectAction] = useState<"new" | "open" | null>(null);
  const nextProjectResetMessageRef = useRef<string | null>(null);
  const lastProjectRequestSequenceRef = useRef(0);
  const projectRequestSequenceRef = useRef(0);
  const segmentRequestSequenceRef = useRef(0);
  const segmentRequestProjectRef = useRef("");
  const currentProjectPathKey = coreConnection.projectPath.trim();
  const navItems = getNavigationItems(appPreferences.language);
  const currentTaggingShortcuts = currentProjectPathKey
    ? taggingShortcutsByProjectPath[currentProjectPathKey] ?? emptyProjectTaggingShortcuts
    : emptyProjectTaggingShortcuts;

  const resetProjectScopedSegmentState = (loadMessage: string, preserveCurrentProjectRequest = false) => {
    // A child screen may already have started loading the newly selected project.
    if (!preserveCurrentProjectRequest || segmentRequestProjectRef.current !== coreConnection.projectPath.trim()) {
      segmentRequestSequenceRef.current += 1;
    }
    setSegmentDisplay({
      rows: [],
      selectedRowId: undefined,
      selectedNo: 0,
      dataSource: "core",
      loadMessage,
      total: 0,
      projectTotal: 0,
      limit: segmentPageSize,
      offset: 0
    });
  };

  useEffect(() => {
    logDiagnostic("core.runtime.detected", {
      runtime: isTauriCoreRuntime ? "tauri" : "browser",
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      status: coreConnection.status
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = appPreferences.language === "en" ? "en" : "ja";
    document.documentElement.dataset.appearance = appPreferences.appearance;
    document.documentElement.dataset.fontSize = appPreferences.fontSize;
    document.documentElement.dataset.density = appPreferences.density;
  }, [appPreferences]);

  useEffect(() => {
    let isCancelled = false;

    readTauriAppPreferences()
      .then((response) => {
        if (isCancelled) {
          return;
        }

        if (!response) {
          setAppPreferencesPersistence({
            available: false,
            message: translate(appPreferences.language, "settings.persistenceUnavailable")
          });
          return;
        }

        const normalizedPreferences = normalizeAppPreferences(response.preferences);
        setAppPreferences(normalizedPreferences);
        setReasoningEffortReset(response.reasoningEffortReset === true);
        setProviderPreviewSettings((current) => current === defaultProviderPreviewSettings
          ? providerPreviewSettingsFromPersisted(normalizedPreferences.providerSettings)
          : current);
        setAppPreferencesPersistence({
          available: response.persistenceAvailable,
          message: translate(normalizedPreferences.language, response.persistenceAvailable ? "settings.loaded" : "settings.loadDefault")
        });
      })
      .catch((error) => {
        if (isCancelled) {
          return;
        }

        warnDiagnostic("tauri.app_preferences.load_failed", safeErrorDetails(error));
        setAppPreferencesPersistence({
          available: false,
          message: translate(appPreferences.language, "settings.loadDefault")
        });
      });

    readTauriAppInfo()
      .then((response) => {
        if (!isCancelled) {
          setAppInfo(response);
        }
      })
      .catch((error) => {
        if (!isCancelled) {
          warnDiagnostic("tauri.app_info.load_failed", safeErrorDetails(error));
        }
      });

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    logDiagnostic("core.connection.transition", {
      runtime: coreConnection.managedByTauri ? "tauri" : "browser",
      status: coreConnection.status,
      endpoint: safeUrlHostPort(coreConnection.baseUrl)
    });
  }, [coreConnection.baseUrl, coreConnection.managedByTauri, coreConnection.status]);

  useEffect(() => {
    coreConnectionRef.current = coreConnection;
  }, [coreConnection]);

  useEffect(() => () => {
    segmentRequestSequenceRef.current += 1;
  }, [coreConnection.baseUrl, coreConnection.token, coreConnection.managedByTauri]);

  useEffect(() => {
    if (!isTauriCoreRuntime) {
      return;
    }

    let isCancelled = false;

    readTauriCoreConnection()
      .then((connection) => {
        if (isCancelled) {
          return;
        }

        if (!connection) {
          warnDiagnostic("tauri.core_connection.unavailable", { runtime: "tauri" });
          setCoreConnection((current) => ({
            ...current,
            baseUrl: "",
            token: "",
            managedByTauri: true,
            status: "unavailable",
            message: "Tauri Core sidecar connection is unavailable"
          }));
          return;
        }

        logDiagnostic("tauri.core_connection.apply", {
          status: connection.status,
          endpoint: safeUrlHostPort(connection.baseUrl),
          managedByTauri: connection.managedByTauri
        });
        setCoreConnection((current) => ({
          ...current,
          baseUrl: connection.baseUrl,
          token: connection.token,
          managedByTauri: connection.managedByTauri,
          status: connection.status === "connected" ? "connected" : "unavailable",
          message:
            connection.status === "connected"
              ? `${translate(appPreferences.language, "settings.appReady")} / ${connection.baseUrl}`
              : connection.message
        }));
      })
      .catch((error) => {
        if (isCancelled) {
          return;
        }

        warnDiagnostic("tauri.core_connection.failed", safeErrorDetails(error));
        setCoreConnection((current) => ({
          ...current,
          baseUrl: "",
          token: "",
          managedByTauri: true,
          status: "unavailable",
          message: error instanceof Error
            ? localizeKnownErrorMessage(appPreferences.language, error.message)
            : translate(appPreferences.language, "shared.error.tauriCoreConnectionFailed")
        }));
      });

    return () => {
      isCancelled = true;
    };
  }, [appPreferences.language, isTauriCoreRuntime]);

  useEffect(() => {
    const previousProjectPath = lastProjectPathRef.current;

    if (previousProjectPath === coreConnection.projectPath) {
      return;
    }

    lastProjectPathRef.current = coreConnection.projectPath;
    setCurrentProject((current) => current?.projectPath === coreConnection.projectPath ? current : null);
    resetProjectScopedSegmentState(
      nextProjectResetMessageRef.current ?? "プロジェクトが切り替わりました。インポートまたはセグメント再読み込みを実行してください",
      true
    );
    nextProjectResetMessageRef.current = null;
  }, [coreConnection.projectPath]);

  const updateHistory = async (request: HistoryRequest) => {
    const id = ++lastProjectRequestSequenceRef.current;
    setLastProjectState(current => ({ ...current, status: "loading" }));
    try {
      let next: ProjectHistory;
      if (isTauriCoreRuntime) {
        next = await updateProjectHistory(request);
      } else {
        const response = request.action === "opened"
          ? await setLastProject(coreConnection, { projectPath: request.path })
          : request.action === "read" ? await getLastProject(coreConnection) : await clearLastProject(coreConnection);
        next = {
          recent: response.lastProjectPath ? [{ projectPath: response.lastProjectPath, updatedAt: response.updatedAt ?? "" }] : [],
          defaultParent: null,
          lastCreateParent: null
        };
      }
      if (id !== lastProjectRequestSequenceRef.current) return;
      setHistory(next);
      const first = next.recent[0];
      setLastProjectState({ status: first ? "restored" : "empty", path: first?.projectPath ?? null, updatedAt: first?.updatedAt ?? null, message: "" });
    } catch {
      if (id === lastProjectRequestSequenceRef.current) {
        setLastProjectState(current => ({ ...current, status: "error" }));
      }
    }
  };

  useEffect(() => {
    if (coreConnection.baseUrl.trim() && coreConnection.token.trim() &&
        (!coreConnection.managedByTauri || coreConnection.status === "connected")) {
      void updateHistory({ action: "read" });
    }
    return () => { lastProjectRequestSequenceRef.current += 1; };
  }, [coreConnection.baseUrl, coreConnection.token, coreConnection.status, coreConnection.managedByTauri]);

  useEffect(() => {
    if (!isTauriCoreRuntime || (activeScreen !== "dashboard" && activeScreen !== "review")) return;
    const shortcut = (event: KeyboardEvent) => {
      const mac = /Mac/.test(navigator.platform);
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey ||
          (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) ||
          document.querySelector("dialog[open], [aria-modal=true], [data-project-busy=true]")) return;
      const key = event.key.toLowerCase();
      if (key !== "n" && key !== "o") return;
      event.preventDefault();
      if (coreConnection.status !== "connected" || lastProjectState.status === "loading") return;
      const proceed = () => {
        setActiveScreen("dashboard");
        setProjectAction(key === "o" ? "open" : "new");
      };
      if (reviewRef.current) reviewRef.current.requestLeave(proceed);
      else proceed();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [activeScreen, isTauriCoreRuntime, coreConnection.status, lastProjectState.status]);

  const loadCoreSegments = async (
    successMessage?: string,
    offsetOverride?: number,
    filters?: CoreSegmentListFilters
  ): Promise<CoreSegmentListResponse> => {
    const requestSequence = ++segmentRequestSequenceRef.current;
    const requestConnectionKey = coreConnectionKey(coreConnection);
    const requestedProjectPath = coreConnection.projectPath.trim();
    const requestedPageSize = segmentPageSize;
    segmentRequestProjectRef.current = requestedProjectPath;
    const isCurrentRequest = () =>
      requestSequence === segmentRequestSequenceRef.current &&
      requestedProjectPath === coreConnectionRef.current.projectPath.trim() &&
      requestConnectionKey === coreConnectionKey(coreConnectionRef.current) &&
      requestedPageSize === segmentPageSizeRef.current;
    const requestedOffset = Math.max(0, offsetOverride ?? (segmentDisplay.dataSource === "core" ? segmentDisplay.offset : 0));
    const response = await listSegments(coreConnection, {
      projectPath: requestedProjectPath,
      limit: requestedPageSize,
      offset: requestedOffset,
      filters
    });

    if (!isCurrentRequest()) {
      return response;
    }

    const rows = response.segments.map((segment, index) => coreSegmentToRow(segment, index, response.offset + index + 1));
    setSegmentDisplay((current) => {
      if (!isCurrentRequest()) {
        return current;
      }

      const currentSelectedSegmentId =
        current.rows.find((row) => row.uiRowId === current.selectedRowId)?.segmentId ??
        current.rows.find((row) => segmentRowKey(row) === current.selectedRowId)?.segmentId;
      const nextSelectedRow =
        rows.find((row) => row.segmentId && row.segmentId === currentSelectedSegmentId) ??
        rows[0];

      return {
        rows,
        selectedRowId: nextSelectedRow ? segmentRowKey(nextSelectedRow) : undefined,
        selectedNo: nextSelectedRow?.no ?? 0,
        dataSource: "core",
        loadMessage: successMessage ?? (rows.length ? `${response.total}件中 ${rows.length}件を読み込みました` : "セグメントがありません"),
        total: response.total,
        projectTotal: response.projectTotal,
        limit: response.limit,
        offset: response.offset
      };
    });

    return response;
  };

  const restoreMockSegments = () => {
    segmentRequestSequenceRef.current += 1;
    setSegmentDisplay({
      rows: mockSegments,
      selectedRowId: mockSegments[0] ? segmentRowKey(mockSegments[0]) : undefined,
      selectedNo: mockSegments[0]?.no ?? 0,
      dataSource: "mock",
      loadMessage: "サンプルデータを表示中",
      total: mockSegments.length,
      projectTotal: mockSegments.length,
      limit: mockSegments.length,
      offset: 0
    });
  };

  const applyOpenedProject = (project: CoreProjectDto, created: boolean) => {
    const actionLabel = created ? "プロジェクトを作成しました" : "プロジェクトを開きました";
    logDiagnostic("project.apply_opened", {
      project: safePathLabel(project.projectPath),
      action: actionLabel
    });
    const resetMessage = `${actionLabel}。インポートまたはセグメント再読み込みを実行してください`;
    nextProjectResetMessageRef.current = resetMessage;
    setCurrentProject(project);
    setCoreConnection((current) => ({
      ...current,
      projectPath: project.projectPath,
      status: "connected",
      message: `${actionLabel}: ${project.displayName}`
    }));
    resetProjectScopedSegmentState(resetMessage);
    void updateHistory({
      action: "opened",
      path: project.projectPath,
      created,
      languages: { source: project.sourceLanguage, target: project.targetLanguage }
    });
  };

  const createCoreProject = async (request: CoreProjectCreateRequest): Promise<CoreProjectResponse> => {
    ensureCoreReadyForProjectAction(coreConnection);
    const requestId = ++projectRequestSequenceRef.current;
    const requestConnectionKey = coreConnectionKey(coreConnection);
    logDiagnostic("project.create.start", {
      requestId,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      ready: coreConnection.status === "connected",
      project: safePathLabel(request.projectPath)
    });
    let response: CoreProjectResponse;
    try {
      response = await createProject(coreConnection, request);
    } catch (error) {
      warnDiagnostic("project.create.failure", {
        requestId,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel(request.projectPath),
        error: safeErrorDetails(error)
      });
      throw error;
    }
    if (requestId !== projectRequestSequenceRef.current || requestConnectionKey !== coreConnectionKey(coreConnectionRef.current)) {
      warnDiagnostic("project.create.ignored_stale_connection", {
        requestId,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        currentEndpoint: safeUrlHostPort(coreConnectionRef.current.baseUrl),
        project: safePathLabel(request.projectPath)
      });
      throw new Error("Core接続が切り替わりました。もう一度実行してください。");
    }
    logDiagnostic("project.create.success", {
      requestId,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      project: safePathLabel(response.project.projectPath)
    });
    applyOpenedProject(response.project, true);
    return response;
  };

  const openCoreProject = async (projectPath: string): Promise<CoreProjectResponse> => {
    ensureCoreReadyForProjectAction(coreConnection);
    const requestId = ++projectRequestSequenceRef.current;
    const requestConnectionKey = coreConnectionKey(coreConnection);
    logDiagnostic("project.open.start", {
      requestId,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      ready: coreConnection.status === "connected",
      project: safePathLabel(projectPath)
    });
    let response: CoreProjectResponse;
    try {
      response = await openProject(coreConnection, { projectPath });
    } catch (error) {
      warnDiagnostic("project.open.failure", {
        requestId,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        project: safePathLabel(projectPath),
        error: safeErrorDetails(error)
      });
      throw error;
    }
    if (requestId !== projectRequestSequenceRef.current || requestConnectionKey !== coreConnectionKey(coreConnectionRef.current)) {
      warnDiagnostic("project.open.ignored_stale_connection", {
        requestId,
        endpoint: safeUrlHostPort(coreConnection.baseUrl),
        currentEndpoint: safeUrlHostPort(coreConnectionRef.current.baseUrl),
        project: safePathLabel(projectPath)
      });
      throw new Error("Core接続が切り替わりました。もう一度実行してください。");
    }
    logDiagnostic("project.open.success", {
      requestId,
      endpoint: safeUrlHostPort(coreConnection.baseUrl),
      project: safePathLabel(response.project.projectPath)
    });
    applyOpenedProject(response.project, false);
    return response;
  };

  const applyUpdatedCoreSegment = (segment: CoreSegmentDto) => {
    setSegmentDisplay((current) => {
      const rowIndex = current.rows.findIndex((row) => row.segmentId === segment.id);

      if (rowIndex === -1) {
        return {
          ...current,
          loadMessage: "保存しました。手動更新で再読込してください"
        };
      }

      const nextRow = coreSegmentToRow(segment, rowIndex, current.rows[rowIndex].no);
      const rows = current.rows.map((row, index) => (index === rowIndex ? nextRow : row));

      return {
        ...current,
        rows,
        selectedRowId: segmentRowKey(nextRow),
        selectedNo: nextRow.no,
        dataSource: "core",
        loadMessage: "保存しました"
      };
    });
  };

  const updateTaggingShortcuts = (kind: "speaker" | "listener", shortcutMap: TaggingShortcutMap) => {
    const projectPath = coreConnection.projectPath.trim();

    if (!projectPath) {
      return;
    }

    setTaggingShortcutsByProjectPath((current) => {
      const currentProjectShortcuts = current[projectPath] ?? emptyProjectTaggingShortcuts;

      return {
        ...current,
        [projectPath]: {
          ...currentProjectShortcuts,
          [kind]: shortcutMap
        }
      };
    });
  };

  const updateTaggingAdvanceMode = (
    kind: "speakerAdvanceToNextUnset" | "listenerAdvanceToNextUnset",
    enabled: boolean
  ) => {
    const projectPath = coreConnection.projectPath.trim();

    if (!projectPath) {
      return;
    }

    setTaggingShortcutsByProjectPath((current) => {
      const currentProjectShortcuts = current[projectPath] ?? emptyProjectTaggingShortcuts;

      return {
        ...current,
        [projectPath]: {
          ...currentProjectShortcuts,
          [kind]: enabled
        }
      };
    });
  };

  const saveAppPreferences = async (preferences: AppPreferences) => {
    const nextPreferences = normalizeAppPreferences(preferences);
    const response = await saveTauriAppPreferences(nextPreferences);

    if (!response) {
      setAppPreferences(nextPreferences);
      setAppPreferencesPersistence({
        available: false,
        message: translate(nextPreferences.language, "settings.persistenceSessionApplied")
      });
      return;
    }

    const normalizedPreferences = normalizeAppPreferences(response.preferences);
    setAppPreferences(normalizedPreferences);
    setAppPreferencesPersistence({
      available: response.persistenceAvailable,
      message: translate(normalizedPreferences.language, "settings.saved")
    });
  };

  const saveSegmentTableVisibleColumns = async (visibleColumns: SegmentTableColumnKey[]) => {
    const nextPreferences = normalizeAppPreferences({
      ...appPreferences,
      segmentTable: {
        ...appPreferences.segmentTable,
        visibleColumns: normalizeSegmentTableVisibleColumnKeys(visibleColumns)
      }
    });

    setAppPreferences(nextPreferences);

    try {
      const response = await saveTauriAppPreferences(nextPreferences);

      if (!response) {
        setAppPreferencesPersistence({
          available: false,
          message: translate(nextPreferences.language, "settings.persistenceSessionApplied")
        });
        return;
      }

      const normalizedPreferences = normalizeAppPreferences(response.preferences);
      setAppPreferences(normalizedPreferences);
      setAppPreferencesPersistence({
        available: response.persistenceAvailable,
        message: translate(normalizedPreferences.language, "settings.saved")
      });
    } catch (error) {
      warnDiagnostic("tauri.app_preferences.segment_table_save_failed", safeErrorDetails(error));
      setAppPreferencesPersistence({
        available: false,
        message: error instanceof Error
          ? localizeKnownErrorMessage(nextPreferences.language, error.message)
          : translate(nextPreferences.language, "settings.saveFailed")
      });
      throw error;
    }
  };

  const resetAppPreferences = async () => {
    const nextPreferences = normalizeAppPreferences({
      ...defaultAppPreferences,
      providerSettings: appPreferences.providerSettings
    });
    const response = await saveTauriAppPreferences(nextPreferences);

    if (!response) {
      setAppPreferences(nextPreferences);
      setAppPreferencesPersistence({
        available: false,
        message: translate(nextPreferences.language, "settings.persistenceSessionReset")
      });
      return;
    }

    const normalizedPreferences = normalizeAppPreferences(response.preferences);
    setAppPreferences(normalizedPreferences);
    setAppPreferencesPersistence({
      available: response.persistenceAvailable,
      message: translate(normalizedPreferences.language, "settings.resetDone")
    });
  };

  const saveProviderSettings = async (settings: ProviderPreviewSettings) => {
    const providerSettings = providerSettingsFromPreview(settings, appPreferences.providerSettings);
    if (providerSettings.providerSettingsByMode[settings.providerMode].reasoningEffort !== settings.reasoningEffort) {
      throw new Error(translate(appPreferences.language, "apiSettings.effort.saveFailed"));
    }
    const nextPreferences = normalizeAppPreferences({
      ...appPreferences,
      providerSettings
    });
    const response = await saveTauriAppPreferences(nextPreferences);

    const saved = response ? normalizeAppPreferences(response.preferences) : nextPreferences;
    if (saved.providerSettings.providerSettingsByMode[settings.providerMode].reasoningEffort !== settings.reasoningEffort) {
      throw new Error(translate(appPreferences.language, "apiSettings.effort.saveFailed"));
    }
    setReasoningEffortReset(false);
    setAppPreferences((current) => current === appPreferences ? saved : {
      ...current,
      providerSettings: providerSettingsWithSelectedMode(saved.providerSettings, current.providerSettings.selectedProviderMode)
    });
    setProviderPreviewSettings((current) => current === settings
      ? providerPreviewSettingsFromPersisted(saved.providerSettings, current)
      : current);
  };

  const selectProviderMode = (providerMode: ProviderSettingsMode) => {
    const providerSettings = providerSettingsWithSelectedMode(appPreferences.providerSettings, providerMode);
    const nextPreferences = normalizeAppPreferences({
      ...appPreferences,
      providerSettings
    });

    setAppPreferences(nextPreferences);
    setProviderPreviewSettings(providerPreviewSettingsFromPersisted(nextPreferences.providerSettings));
  };

  const resetProviderSettings = async () => {
    const nextPreferences = normalizeAppPreferences({
      ...appPreferences,
      providerSettings: defaultAppPreferences.providerSettings
    });
    const response = await saveTauriAppPreferences(nextPreferences);
    setReasoningEffortReset(false);

    if (!response) {
      setAppPreferences(nextPreferences);
      setProviderPreviewSettings(defaultProviderPreviewSettings);
      return;
    }

    const normalizedPreferences = normalizeAppPreferences(response.preferences);
    setAppPreferences(normalizedPreferences);
    setProviderPreviewSettings(providerPreviewSettingsFromPersisted(normalizedPreferences.providerSettings));
  };

  const screen = {
    dashboard: (
      <DashboardScreen
        coreConnection={coreConnection}
        currentProject={currentProject}
        lastProjectState={lastProjectState}
        onCreateProject={createCoreProject}
        history={history}
        onHistoryChange={updateHistory}
        action={projectAction}
        onActionHandled={() => setProjectAction(null)}
        onNavigate={setActiveScreen}
        onOpenProject={openCoreProject}
      />
    ),
    import: (
      <ImportScreen
        coreConnection={coreConnection}
        onReloadCoreSegments={loadCoreSegments}
      />
    ),
    segments: (
      <SegmentWorkspaceScreen
        coreConnection={coreConnection}
        currentProject={currentProject}
        display={segmentDisplay}
        onApplyUpdatedCoreSegment={applyUpdatedCoreSegment}
        onDisplayChange={setSegmentDisplay}
        onLoadCoreSegments={loadCoreSegments}
        onRestoreMockSegments={restoreMockSegments}
        onSegmentTableVisibleColumnsChange={saveSegmentTableVisibleColumns}
        providerPreviewSettings={providerPreviewSettings}
        segmentTableVisibleColumns={appPreferences.segmentTable.visibleColumns}
        segmentPageSize={segmentPageSize}
      />
    ),
    speaker: (
      <SpeakerTaggingScreen
        advanceToNextUnset={currentTaggingShortcuts.speakerAdvanceToNextUnset}
        coreConnection={coreConnection}
        currentProject={currentProject}
        onAdvanceToNextUnsetChange={(enabled) => updateTaggingAdvanceMode("speakerAdvanceToNextUnset", enabled)}
        onNavigate={setActiveScreen}
        onShortcutMapChange={(shortcutMap) => updateTaggingShortcuts("speaker", shortcutMap)}
        shortcutMap={currentTaggingShortcuts.speaker}
        segmentPageSize={segmentPageSize}
      />
    ),
    listener: (
      <ListenerTaggingScreen
        advanceToNextUnset={currentTaggingShortcuts.listenerAdvanceToNextUnset}
        coreConnection={coreConnection}
        currentProject={currentProject}
        onAdvanceToNextUnsetChange={(enabled) => updateTaggingAdvanceMode("listenerAdvanceToNextUnset", enabled)}
        onNavigate={setActiveScreen}
        onShortcutMapChange={(shortcutMap) => updateTaggingShortcuts("listener", shortcutMap)}
        shortcutMap={currentTaggingShortcuts.listener}
        segmentPageSize={segmentPageSize}
      />
    ),
    contextScopes: (
      <ChapterSceneContextScreen
        coreConnection={coreConnection}
        currentProject={currentProject}
        onReloadCoreSegments={loadCoreSegments}
      />
    ),
    characters: <CharacterScreen coreConnection={coreConnection} currentProject={currentProject} />,
    relations: <RelationshipScreen coreConnection={coreConnection} currentProject={currentProject} />,
    glossary: <GlossaryScreen coreConnection={coreConnection} currentProject={currentProject} />,
    review: <ReviewScreen ref={reviewRef} coreConnection={coreConnection} currentProject={currentProject} />,
    export: <ExportScreen coreConnection={coreConnection} currentProject={currentProject} />,
    appSettings: (
      <AppSettingsScreen
        appInfo={appInfo}
        coreConnection={coreConnection}
        onResetPreferences={resetAppPreferences}
        onSavePreferences={saveAppPreferences}
        persistenceAvailable={appPreferencesPersistence.available}
        persistenceMessage={appPreferencesPersistence.message}
        preferences={appPreferences}
      />
    ),
    settings: (
      <SettingsScreen
        coreConnection={coreConnection}
        reasoningEffortReset={reasoningEffortReset}
        onManualTokenChange={(token) => setCoreConnection((current) => ({ ...current, token, status: token ? "connected" : "unchecked" }))}
        onProviderModeChange={selectProviderMode}
        onProviderPreviewSettingsChange={setProviderPreviewSettings}
        onResetProviderSettings={resetProviderSettings}
        onSaveProviderSettings={saveProviderSettings}
        providerPreviewSettings={providerPreviewSettings}
      />
    )
  }[activeScreen];

  return (
    <I18nProvider language={appPreferences.language}>
      <AppShell
        activeScreen={activeScreen}
        coreStatus={coreConnection.status}
        currentProject={currentProject}
        navItems={navItems}
        onNavigate={(next) => {
          if (next === activeScreen) return;
          if (reviewRef.current) reviewRef.current.requestLeave(() => setActiveScreen(next));
          else setActiveScreen(next);
        }}
      >
        <AutomaticBackupProvider config={coreConnection} project={currentProject}>
          {screen}
        </AutomaticBackupProvider>
      </AppShell>
    </I18nProvider>
  );
}

function coreConnectionKey(coreConnection: CoreConnectionState): string {
  return `${coreConnection.baseUrl.trim()}|${coreConnection.token.trim()}|${coreConnection.managedByTauri ? "tauri" : "manual"}`;
}

function ensureCoreReadyForProjectAction(coreConnection: CoreConnectionState): void {
  if (!coreConnection.managedByTauri) {
    return;
  }

  if (coreConnection.status === "initializing") {
    throw new Error("Core起動中です。少し待ってから再実行してください。");
  }

  if (coreConnection.status !== "connected" || !coreConnection.baseUrl.trim() || !coreConnection.token.trim()) {
    throw new Error("Core接続に失敗しました。Tauri sidecarを再起動してください。");
  }
}

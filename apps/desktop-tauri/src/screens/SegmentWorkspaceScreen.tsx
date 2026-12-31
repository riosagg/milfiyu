import { useRunRecovery } from "./useRunRecovery";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  CoreClientError,
  estimateTranslationContext,
  executeTranslationRun,
  listCharacters,
  listWorkContexts,
  mockTranslation,
  previewContext,
  previewTranslationRunPlan,
  previewTranslationProviderBatch,
  providerTranslationPreview,
  reorderSegments,
  updateTranslation,
  updateSegment,
  type CoreCharacterDto,
  type CoreContextPreviewResponse,
  type CoreMockTranslationResponse,
  type CoreProjectDto,
  type CoreProviderTranslationBatchResponse,
  type CoreProviderTranslationResponse,
  type CoreProviderTranslationUsage,
  type CoreSegmentDto,
  type CoreSegmentListFilters,
  type CoreSegmentListResponse,
  type CoreSegmentSourceFormat,
  type CoreSegmentType,
  type CoreTranslationContextEstimateResponse,
  type CoreTranslationContextEstimateStatus,
  type CoreTranslationRunExecuteBatchResult,
  type CoreTranslationRunExecuteResponse,
  type CoreTranslationRunPlanBatch,
  type CoreTranslationRunPlanPreviewResponse,
  type CoreTranslationRunPlanTarget,
  type CoreTranslationProfile,
  type CoreWorkContextDto
} from "../api/coreClient";
import { ContextSummaryPanel } from "../components/ContextSummaryPanel";
import { TranslationQaPanel } from "../components/TranslationQaPanel";
import { DEFAULT_QA_RULES, DEFAULT_QA_CONFIGURATION, type CoreQaConfiguration, type CoreQaReport } from "../api/translationQa";
import { combineExecutionQa } from "../lib/translationQa";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { matchingProviderApiKey, providerDestination, translationProviderConfig } from "../lib/appPreferences";
import { createI18n, displayIdLabelsFor, localizeKnownErrorMessage, useI18n, type I18nKey } from "../i18n";
import {
  SegmentDetailPane,
  type CharacterCandidateOption,
  type SegmentMetadataDraft
} from "../components/SegmentDetailPane";
import {
  SegmentTable
} from "../components/SegmentTable";
import {
  DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS,
  SEGMENT_TABLE_COLUMN_KEYS,
  isRequiredSegmentTableColumn,
  segmentTableVisibleColumnKeysFromMap,
  segmentTableVisibleColumnMapFromKeys
} from "../lib/segmentTableColumns";
import { selectedSegmentDetail } from "../mock/fixtures";
import { formatSavedId, formatSegmentLabel, formatShortId, type DisplayIdLabels } from "../lib/displayIds";
import { coreSegmentToRow, coreStatusToWorkStatus, segmentRowKey } from "../lib/segmentRows";
import type {
  CoreConnectionConfig,
  ProviderPreviewSettings,
  SegmentDataSource,
  SegmentDetailView,
  SegmentDisplayState,
  SegmentTableColumnKey,
  SegmentRow,
  WorkStatus
} from "../types/ui";

type SegmentWorkspaceScreenProps = {
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
  display: SegmentDisplayState;
  onApplyUpdatedCoreSegment: (segment: CoreSegmentDto) => void;
  onDisplayChange: Dispatch<SetStateAction<SegmentDisplayState>>;
  onLoadCoreSegments: (successMessage?: string, offset?: number, filters?: CoreSegmentListFilters) => Promise<CoreSegmentListResponse>;
  onRestoreMockSegments: () => void;
  onSegmentTableVisibleColumnsChange: (visibleColumns: SegmentTableColumnKey[]) => Promise<void> | void;
  providerPreviewSettings: ProviderPreviewSettings;
  segmentTableVisibleColumns: SegmentTableColumnKey[];
  segmentPageSize?: 100 | 200 | 500;
};

type SegmentDetailTab = "read" | "edit" | "context";
type TranslationPaneTab = "normal" | "batchPlan";
type RunPlanTargetMode = "recovery" | "selected" | "range" | "untranslated" | "errors" | "filtered";
type TranslationRunAction = "execute" | "retry";
type RetryTarget = { inputRevision: number; displayOrder?: number };
type RunRetry = {
  runId: string;
  settingsKey: string;
  failed: ReadonlyMap<string, RetryTarget>;
};
type ProviderAction = TranslationRunAction | "single" | "batch";
type PreviewVersions = ReturnType<typeof previewVersions>;
type BatchPreview = CoreProviderTranslationBatchResponse & {
  versions: PreviewVersions;
  conflicts: ReadonlySet<string>;
  saveFailed: boolean;
};
type PendingReplacement = { action: ProviderAction } | { profile: CoreTranslationProfile };
type TranslationRunClientBatch = Pick<
  CoreTranslationRunPlanBatch,
  "batchIndex" | "segmentIds" | "displayOrderStart" | "displayOrderEnd"
>;
type TranslationRunProgress = {
  action: TranslationRunAction;
  currentBatchIndex: number;
  currentBatchPosition: number;
  totalBatches: number;
  completedBatches: number;
  savedSegments: number;
  failedBatches: number;
  providerCalled: boolean;
  persisted: boolean;
  displayOrderStart: number;
  displayOrderEnd: number;
};
type TranslationRunStopSummary = {
  completedBatches: number;
  totalBatches: number;
  savedSegments: number;
  failedSegments: number;
  failedBatches: number;
  rowRefreshFailed: boolean;
};
const SEGMENT_FILTER_ALL = "all";
const SEGMENT_FILTER_UNSET = "__unset";
const EMPTY_RUN_PLAN_TARGET_SEGMENT_IDS: string[] = [];
type SegmentStatusFilter = "all" | NonNullable<SegmentRow["translationStatus"]>;
type SegmentValueFilter = typeof SEGMENT_FILTER_ALL | typeof SEGMENT_FILTER_UNSET | `value:${string}`;
type SegmentTypeFilter = typeof SEGMENT_FILTER_ALL | CoreSegmentType;
type SegmentFormatFilter = typeof SEGMENT_FILTER_ALL | CoreSegmentSourceFormat;
type SegmentFilterOption = {
  value: SegmentValueFilter;
  label: string;
};
const SEGMENT_TYPE_FILTER_OPTIONS: CoreSegmentType[] = ["unknown", "dialogue", "narration", "choice", "system"];
const SEGMENT_FORMAT_FILTER_OPTIONS: CoreSegmentSourceFormat[] = [
  "txt",
  "markdown",
  "csv",
  "tsv",
  "po",
  "xliff_1_2",
  "xliff_2_0",
  "tbx",
  "tmx"
];
type TranslateFn = ReturnType<typeof useI18n>["t"];

const MAX_CONTEXT_ESTIMATE_SEGMENTS = 20;
const MAX_BATCH_PROVIDER_SEGMENTS = 20;
const MAX_RUN_PLAN_BATCH_SIZE = 20;
const HOSTED_PROVIDER_MODES = new Set<ProviderPreviewSettings["providerMode"]>(["openai", "anthropic_claude"]);
const TRANSLATION_PROFILE_OPTIONS: Array<{ value: CoreTranslationProfile; label: string }> = [
  { value: "general", label: "汎用" },
  { value: "novel", label: "小説" },
  { value: "visual_novel", label: "ノベルゲーム" },
  { value: "game", label: "その他のゲーム" },
  { value: "system_ui", label: "システム・UI" },
  { value: "custom", label: "カスタム" }
];

export function SegmentWorkspaceScreen({
  coreConnection,
  currentProject,
  display,
  onApplyUpdatedCoreSegment,
  onDisplayChange,
  onLoadCoreSegments,
  onRestoreMockSegments,
  onSegmentTableVisibleColumnsChange,
  providerPreviewSettings,
  segmentTableVisibleColumns,
  segmentPageSize = 100
}: SegmentWorkspaceScreenProps) {
  const { language, t } = useI18n();
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingCharacters, setIsLoadingCharacters] = useState(false);
  const [savingMetadata, setIsSaving] = useState(false);
  const [edit, setEdit] = useState<{ base: SegmentRow; draft: SegmentMetadataDraft } | null>(null);
  const [discardEdit, setDiscardEdit] = useState(false);
  const [replacement, setReplacement] = useState<PendingReplacement | null>(null);
  const [saveMessage, setSaveMessage] = useState("未保存");
  const [characterOptions, setCharacterOptions] = useState<CharacterCandidateOption[]>([]);
  const [hasLoadedCharacterCandidates, setHasLoadedCharacterCandidates] = useState(false);
  const [characterCandidateMessage, setCharacterCandidateMessage] = useState("キャラクター候補は未読込");
  const [workContextFilterOptions, setWorkContextFilterOptions] = useState<CoreWorkContextDto[]>([]);
  const [hasLoadedWorkContextFilterOptions, setHasLoadedWorkContextFilterOptions] = useState(false);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [contextPreview, setContextPreview] = useState<CoreContextPreviewResponse | null>(null);
  const [contextPreviewMessage, setContextPreviewMessage] = useState("コンテキストは未読込です");
  const [isLoadingMockTranslation, setIsLoadingMockTranslation] = useState(false);
  const [mockTranslationPreview, setMockTranslationPreview] = useState<CoreMockTranslationResponse | null>(null);
  const [mockTranslationMessage, setMockTranslationMessage] = useState("サンプル翻訳は未実行です");
  const [isLoadingContextEstimate, setIsLoadingContextEstimate] = useState(false);
  const [contextEstimate, setContextEstimate] = useState<CoreTranslationContextEstimateResponse | null>(null);
  const [qaConfig, setQaConfig] = useState<CoreQaConfiguration>({ ...DEFAULT_QA_CONFIGURATION });
  const [executionQa, setExecutionQa] = useState<CoreQaReport | null>(null);
  const [qaRevision, setQaRevision] = useState(0);
  const qaExecutionSequenceRef = useRef(0);
  useLayoutEffect(() => {
    qaExecutionSequenceRef.current++;
    setExecutionQa(null);
    setQaConfig({ ...DEFAULT_QA_CONFIGURATION });
    return () => { qaExecutionSequenceRef.current++; };
  }, [coreConnection.projectPath, coreConnection.baseUrl, coreConnection.token]);
  const [contextEstimateMessage, setContextEstimateMessage] = useState("翻訳量の目安は未計算です");
  const [isLoadingRunPlan, setIsLoadingRunPlan] = useState(false);
  const [runPlanPreview, setRunPlanPreview] = useState<CoreTranslationRunPlanPreviewResponse | null>(null);
  const [runPlanMessage, setRunPlanMessage] = useState("分割計画は未作成です");
  const [runPlanTargetMode, setRunPlanTargetMode] = useState<RunPlanTargetMode>("selected");
  const [runPlanBatchSize, setRunPlanBatchSize] = useState("5");
  const [runPlanIncludeReviewed, setRunPlanIncludeReviewed] = useState(false);
  const [runPlanIncludeManualFixed, setRunPlanIncludeManualFixed] = useState(false);
  const [isExecutingTranslationRun, setIsExecutingTranslationRun] = useState(false);
  const [translationRunResult, setTranslationRunResult] = useState<CoreTranslationRunExecuteResponse | null>(null);
  const [translationRunMessage, setTranslationRunMessage] = useState("翻訳実行は未開始です");
  const [runPlanExecuteSegmentIds, setRunPlanExecuteSegmentIds] = useState<string[]>([]);
  const [runRetry, setRunRetry] = useState<RunRetry | null>(null);
  const [translationRunProgress, setTranslationRunProgress] = useState<TranslationRunProgress | null>(null);
  const [isTranslationRunStopRequested, setIsTranslationRunStopRequested] = useState(false);
  const [translationProfile, setTranslationProfile] = useState<CoreTranslationProfile>("general");
  const [isLoadingProviderTranslation, setIsLoadingProviderTranslation] = useState(false);
  const [isLoadingProviderTranslationBatch, setIsLoadingProviderTranslationBatch] = useState(false);
  const [isSavingProviderTranslation, setIsSavingProviderTranslation] = useState(false);
  const [isSavingProviderTranslationBatch, setIsSavingProviderTranslationBatch] = useState(false);
  const isSaving = savingMetadata || isSavingProviderTranslation || isSavingProviderTranslationBatch;
  const workspaceGeneration = useRef(0);
  const previewGeneration = useRef(0);
  // Version snapshots belong to the result, never to the currently visible page.
  const [providerTranslationResult, setProviderTranslationResult] =
    useState<(CoreProviderTranslationResponse & { versions: PreviewVersions }) | null>(null);
  const [providerTranslationBatchResult, setProviderTranslationBatchResult] = useState<BatchPreview | null>(null);
  const [providerTranslationBatchMessage, setProviderTranslationBatchMessage] = useState("まとめてプレビューは未実行です");
  const [providerBatchSaveMessage, setProviderBatchSaveMessage] = useState("まとめて保存は未実行です");
  const [providerTranslationMessage, setProviderTranslationMessage] = useState("まだ実行していません");
  const [providerSaveMessage, setProviderSaveMessage] = useState("翻訳結果は未保存です");
  const [savedProviderResultKey, setSavedProviderResultKey] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<SegmentDetailTab>("read");
  const [selectedSegmentIds, setSelectedSegmentIds] = useState<Set<string>>(() => new Set());
  const [selectionAnchorSegmentId, setSelectionAnchorSegmentId] = useState<string | null>(null);
  const [segmentStatusFilter, setSegmentStatusFilter] = useState<SegmentStatusFilter>("all");
  const [segmentTypeFilter, setSegmentTypeFilter] = useState<SegmentTypeFilter>(SEGMENT_FILTER_ALL);
  const [segmentChapterFilter, setSegmentChapterFilter] = useState<SegmentValueFilter>(SEGMENT_FILTER_ALL);
  const [segmentSceneFilter, setSegmentSceneFilter] = useState<SegmentValueFilter>(SEGMENT_FILTER_ALL);
  const [segmentSpeakerFilter, setSegmentSpeakerFilter] = useState<SegmentValueFilter>(SEGMENT_FILTER_ALL);
  const [segmentListenerFilter, setSegmentListenerFilter] = useState<SegmentValueFilter>(SEGMENT_FILTER_ALL);
  const [segmentFormatFilter, setSegmentFormatFilter] = useState<SegmentFormatFilter>(SEGMENT_FILTER_ALL);
  const [segmentTextSearchInput, setSegmentTextSearchInput] = useState("");
  const [segmentTextSearch, setSegmentTextSearch] = useState("");
  const [isColumnPopoverOpen, setIsColumnPopoverOpen] = useState(false);
  const [isReordering, setIsReordering] = useState(false);
  const [reorderMessage, setReorderMessage] = useState("並べ替え対象は未選択です");
  const autoLoadedCharacterProjectPathRef = useRef<string | null>(null);
  const autoLoadedWorkContextFiltersProjectPathRef = useRef<string | null>(null);
  const autoLoadedSegmentsKeyRef = useRef<string | null>(null);
  const autoLoadedPreviewKeyRef = useRef<string | null>(null);
  const contextEstimateRequestSeqRef = useRef(0);
  const latestContextEstimateRequestKeyRef = useRef("");
  const runPlanRequestSequenceRef = useRef(0);
  const latestRunPlanRequestKeyRef = useRef("");
  const acceptedRunPlanKeyRef = useRef<string | null>(null);
  const saveRequestInFlightRef = useRef(false);
  const translationRunRef = useRef<{ stopRequested: boolean; detached: boolean } | null>(null);
  const segmentListRequestSequenceRef = useRef(0);

  const invalidateContextEstimate = useCallback((message = "必要に応じて目安を計算してください。") => {
    setQaRevision(value => value + 1);
    contextEstimateRequestSeqRef.current += 1;
    latestContextEstimateRequestKeyRef.current = "";
    setContextEstimate(null);
    setIsLoadingContextEstimate(false);
    setContextEstimateMessage(message);
  }, []);

  const characterLabelById = useMemo(() => {
    return new Map(characterOptions.map((option) => [option.id, option.displayName]));
  }, [characterOptions]);
  const allDisplayRows = useMemo(() => {
    if (display.dataSource !== "core") {
      return display.rows;
    }

    return display.rows.map((row) => ({
      ...row,
      speaker: displayNameForCharacterId(t, row.speakerId, row.speaker, characterLabelById),
      listener: displayNameForCharacterId(t, row.listenerId, row.listener, characterLabelById)
    }));
  }, [characterLabelById, display.dataSource, display.rows, t]);
  const segmentFilterOptions = useMemo(
    () => ({
      chapter: buildWorkContextSegmentFilterOptions(t, workContextFilterOptions, ["chapter"]),
      scene: buildWorkContextSegmentFilterOptions(t, workContextFilterOptions, ["scene", "selection"]),
      speaker: buildCharacterSegmentFilterOptions(t, characterOptions),
      listener: buildCharacterSegmentFilterOptions(t, characterOptions)
    }),
    [characterOptions, t, workContextFilterOptions]
  );
  const coreSegmentFilters = useMemo(
    () =>
      buildCoreSegmentListFilters({
        chapter: segmentChapterFilter,
        listener: segmentListenerFilter,
        scene: segmentSceneFilter,
        search: segmentTextSearch,
        speaker: segmentSpeakerFilter,
        status: segmentStatusFilter,
        type: segmentTypeFilter,
        format: segmentFormatFilter
      }),
    [
      segmentChapterFilter,
      segmentFormatFilter,
      segmentListenerFilter,
      segmentSceneFilter,
      segmentSpeakerFilter,
      segmentStatusFilter,
      segmentTextSearch,
      segmentTypeFilter
    ]
  );
  const visibleSegmentColumns = useMemo(
    () => segmentTableVisibleColumnMapFromKeys(segmentTableVisibleColumns),
    [segmentTableVisibleColumns]
  );
  const activeSegmentFilterSummary = useMemo(
    () =>
      activeFilterSummary(t, [
        { labelKey: "segments.filter.chapter", value: segmentChapterFilter, options: segmentFilterOptions.chapter },
        { labelKey: "segments.filter.scene", value: segmentSceneFilter, options: segmentFilterOptions.scene },
        { labelKey: "segments.filter.speaker", value: segmentSpeakerFilter, options: segmentFilterOptions.speaker },
        { labelKey: "segments.filter.listener", value: segmentListenerFilter, options: segmentFilterOptions.listener },
        {
          labelKey: "segments.filter.status",
          value: segmentStatusFilter,
          label: segmentStatusFilter === "all" ? t("segments.filter.all") : translationStatusLabelForI18n(t, segmentStatusFilter)
        },
        {
          labelKey: "segments.filter.segmentType",
          value: segmentTypeFilter,
          label: segmentTypeFilter === SEGMENT_FILTER_ALL ? t("segments.filter.all") : segmentTypeLabel(t, segmentTypeFilter)
        },
        {
          labelKey: "segments.filter.format",
          value: segmentFormatFilter,
          label: segmentFormatFilter === SEGMENT_FILTER_ALL ? t("segments.filter.all") : segmentFormatFilter
        },
        {
          labelKey: "segments.filter.textSearch",
          value: segmentTextSearch ? segmentFilterValueFor(segmentTextSearch) : SEGMENT_FILTER_ALL,
          label: segmentTextSearch
        }
      ]),
    [
      segmentChapterFilter,
      segmentFilterOptions,
      segmentFormatFilter,
      segmentListenerFilter,
      segmentSceneFilter,
      segmentSpeakerFilter,
      segmentStatusFilter,
      segmentTextSearch,
      segmentTypeFilter,
      t
    ]
  );
  const displayRows = allDisplayRows;
  const providerBatchPreviewBySegmentId = useMemo(() => {
    return new Map((providerTranslationBatchResult?.translations ?? []).map((result) => [result.segmentId, result]));
  }, [providerTranslationBatchResult]);
  const tableRows = useMemo(() => {
    if (!providerTranslationBatchResult || providerBatchPreviewBySegmentId.size === 0) {
      return displayRows;
    }

    return displayRows.map((row) => {
      const preview = row.segmentId ? providerBatchPreviewBySegmentId.get(row.segmentId) : null;

      if (!preview) {
        return row;
      }

      return {
        ...row,
        previewTranslation: preview.translatedText,
        previewTranslationStatus: providerTranslationBatchResult.saveFailed || providerTranslationBatchResult.conflicts.has(preview.segmentId) ? "failed" as const : "unsaved" as const
      };
    });
  }, [displayRows, providerBatchPreviewBySegmentId, providerTranslationBatchResult]);
  const selectedRow =
    displayRows.find((row) => (display.selectedRowId ? segmentRowKey(row) === display.selectedRowId : row.no === display.selectedNo)) ??
    displayRows[0];
  const editingRow = edit?.base.segmentId === selectedRow?.segmentId ? edit : null;
  const navigationLocked = isSaving || Boolean(edit) || isExecutingTranslationRun;
  const changeDraft = (draft: SegmentMetadataDraft) => {
    if (!selectedRow?.segmentId || saveRequestInFlightRef.current) return;
    const base = editingRow?.base ?? selectedRow;
    const initial = metadataDraft(base);
    const changed = (Object.keys(initial) as (keyof SegmentMetadataDraft)[]).some(key => initial[key] !== draft[key]);
    setEdit(changed ? { base, draft } : null);
  };
  const guardDraft = () => {
    if (!edit) return false;
    setDetailTab("edit");
    document.getElementById("segment-source-text")?.focus();
    return true;
  };
  const selectedDetail = useMemo(
    () => detailFromSegmentRow(selectedRow, display.dataSource),
    [display.dataSource, selectedRow]
  );
  const visibleSegmentIds = useMemo(
    () => displayRows.map((row) => row.segmentId).filter((segmentId): segmentId is string => Boolean(segmentId)),
    [displayRows]
  );
  const selectedVisibleSegmentIds = useMemo(
    () => visibleSegmentIds.filter((segmentId) => selectedSegmentIds.has(segmentId)),
    [selectedSegmentIds, visibleSegmentIds]
  );
  const visibleRowsSelected =
    visibleSegmentIds.length > 0 && visibleSegmentIds.every((segmentId) => selectedSegmentIds.has(segmentId));
  const currentProjectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === currentProjectPath);
  const recovery = useRunRecovery(coreConnection,
    runPlanTargetMode === "recovery" && display.dataSource === "core" && isProjectOpen, isExecutingTranslationRun);
  const segmentPageStart = display.dataSource === "core" && display.rows.length > 0 ? display.offset + 1 : 0;
  const segmentPageEnd = display.dataSource === "core" ? Math.min(display.offset + display.rows.length, display.total) : display.rows.length;
  const hasProjectWideSegmentFilters = Boolean(coreSegmentFilters);
  const providerApiKey = matchingProviderApiKey(providerPreviewSettings)?.value;
  const requestedEffort = providerPreviewSettings.providerMode === "llama_cpp"
    ? providerPreviewSettings.reasoningEffort ?? "default" : null;
  const [previewEffort, setPreviewEffort] = useState<string | null>(null);
  const [runEffort, setRunEffort] = useState<string | null>(null);
  const destination = providerDestination(providerPreviewSettings);
  const [pendingSend, setPendingSend] = useState<{ action: ProviderAction; origin: string } | null>(null);
  const hasProviderApiKey = Boolean(providerApiKey?.trim());
  const runPlanFilterKey = useMemo(() => stableCoreSegmentFiltersKey(coreSegmentFilters), [coreSegmentFilters]);
  const runPlanSelectionKey = useMemo(
    () => (runPlanTargetMode === "selected" || runPlanTargetMode === "range" ? selectedVisibleSegmentIds.join("|") : "selection:not-used"),
    [runPlanTargetMode, selectedVisibleSegmentIds]
  );
  const inputKey = JSON.stringify(displayRows.map(row => [row.segmentId, row.inputRevision ?? 0]));
  useLayoutEffect(() => {
    saveRequestInFlightRef.current = false;
    setEdit(null);
    setDiscardEdit(false);
    setReplacement(null);
    setIsSaving(false);
    setIsSavingProviderTranslation(false);
    setIsSavingProviderTranslationBatch(false);
    setIsLoadingProviderTranslation(false);
    setIsLoadingProviderTranslationBatch(false);
    setProviderTranslationResult(null);
    setProviderTranslationBatchResult(null);
    setPendingSend(null);
    return () => {
      workspaceGeneration.current++;
      previewGeneration.current++;
    };
  }, [currentProjectPath, coreConnection.baseUrl, coreConnection.token]);

  // Invalidate late responses without dropping already generated batch text.
  useLayoutEffect(() => {
    previewGeneration.current++;
    setPendingSend(null);
  }, [inputKey, translationProfile, selectedRow?.segmentId]);
  useLayoutEffect(() => {
    setProviderTranslationBatchResult(current => {
      if (!current) return null;
      const conflicts = new Set(current.conflicts);
      for (const row of displayRows) {
        const id = row.segmentId;
        if (id && current.segmentOrder.includes(id) && !matchesVersions(row, current.versions)) conflicts.add(id);
      }
      return conflicts.size === current.conflicts.size ? current : { ...current, conflicts };
    });
  }, [displayRows, providerTranslationBatchResult]);

  const runPlanConditionsKey = JSON.stringify([
    inputKey,
    coreConnection.baseUrl, coreConnection.token, currentProjectPath, display.dataSource, isProjectOpen,
    selectedRow?.segmentId, translationProfile, runPlanBatchSize.trim(), runPlanIncludeReviewed,
    runPlanIncludeManualFixed, runPlanTargetMode, runPlanFilterKey, providerPreviewSettings.contextBudget.trim(),
    runPlanTargetMode === "recovery" ? [recovery.runId, recovery.request, recovery.ids] : null,
    displayRows.map((row) => [row.segmentId, row.no])
  ]);
  const runPlanRequestKey = JSON.stringify([runPlanConditionsKey, runPlanSelectionKey]);
  useEffect(() => {
    setPendingSend(null);
  }, [providerPreviewSettings.baseUrl, providerPreviewSettings.providerMode, runPlanRequestKey]);
  const runPlanTargetSegmentIds =
    runPlanTargetMode === "recovery" ? recovery.ids ?? EMPTY_RUN_PLAN_TARGET_SEGMENT_IDS :
    runPlanTargetMode === "selected" || runPlanTargetMode === "range"
      ? selectedVisibleSegmentIds
      : EMPTY_RUN_PLAN_TARGET_SEGMENT_IDS;
  const canGoPreviousSegmentPage =
    display.dataSource === "core" && isProjectOpen && display.offset > 0 && !isLoading && !navigationLocked;
  const canGoNextSegmentPage =
    display.dataSource === "core" &&
    isProjectOpen &&
    display.offset + display.limit < display.total &&
    !isLoading &&
    !navigationLocked;
  const rowNumberBySegmentId = useMemo(() => {
    const rowNumbers = new Map<string, number>();

    for (const row of displayRows) {
      if (row.segmentId) {
        rowNumbers.set(row.segmentId, row.no);
      }
    }

    return rowNumbers;
  }, [displayRows]);
  const providerBatchOrderSummary = providerTranslationBatchResult
    ? formatProviderBatchOrderSummary(t, providerTranslationBatchResult.segmentOrder, rowNumberBySegmentId)
    : "";
  const batchSaveIds = providerTranslationBatchResult?.segmentOrder.filter(
    id => !providerTranslationBatchResult.conflicts.has(id)
  ) ?? [];
  const selectedBatchMatchesPreview = batchSaveIds.length > 0 && sameSegmentIdSet(selectedVisibleSegmentIds, batchSaveIds);
  const selectionDisabled = display.dataSource !== "core" || !isProjectOpen || isReordering || isSaving || isExecutingTranslationRun;
  const canReorderSelection =
    !selectionDisabled &&
    Boolean(currentProjectPath) &&
    selectedVisibleSegmentIds.length > 0;
  const canMoveSelectionUp =
    canReorderSelection &&
    visibleSegmentIds.some((segmentId, index) => {
      if (!selectedSegmentIds.has(segmentId) || index === 0) {
        return false;
      }

      return !selectedSegmentIds.has(visibleSegmentIds[index - 1]);
    });
  const canMoveSelectionDown =
    canReorderSelection &&
    visibleSegmentIds.some((segmentId, index) => {
      if (!selectedSegmentIds.has(segmentId) || index === visibleSegmentIds.length - 1) {
        return false;
      }

      return !selectedSegmentIds.has(visibleSegmentIds[index + 1]);
    });
  const canLoadCharacterCandidates = isProjectOpen && !isLoadingCharacters;
  const shouldEmphasizeCharacterCandidates =
    isProjectOpen && !hasLoadedCharacterCandidates && !isLoadingCharacters;
  const canPreviewContext =
    display.dataSource === "core" &&
    isProjectOpen &&
    Boolean(selectedRow?.segmentId) &&
    !isLoadingPreview;
  const canRunMockTranslation =
    display.dataSource === "core" &&
    isProjectOpen &&
    Boolean(selectedRow?.segmentId) &&
    !isLoadingMockTranslation;
  const estimateSegmentIds = useMemo(() => {
    if (selectedVisibleSegmentIds.length > 0) {
      return selectedVisibleSegmentIds;
    }

    return selectedRow?.segmentId ? [selectedRow.segmentId] : [];
  }, [selectedRow?.segmentId, selectedVisibleSegmentIds]);
  const estimateSelectionKey = estimateSegmentIds.join("|");
  const providerContextBudget = Number(providerPreviewSettings.contextBudget);
  const hasValidProviderContextBudget =
    Boolean(providerPreviewSettings.contextBudget.trim()) &&
    Number.isInteger(providerContextBudget) &&
    providerContextBudget > 0 &&
    providerContextBudget <= 1_000_000;
  // A filtered refresh may remove both saved and failed rows. The plan still
  // depends on the visible selection, but retry belongs to the original run.
  const translationRunSettingsKey = useMemo(
    () =>
      JSON.stringify([
        currentProjectPath,
        display.dataSource,
        isProjectOpen ? "open" : "closed",
        translationProfile,
        runPlanBatchSize.trim(),
        runPlanIncludeReviewed ? "reviewed:on" : "reviewed:off",
        runPlanIncludeManualFixed ? "manual:on" : "manual:off",
        runPlanTargetMode,
        runPlanFilterKey,
        providerPreviewSettings.baseUrl.trim(),
        providerPreviewSettings.providerMode,
        providerPreviewSettings.reasoningEffort ?? "default",
        providerPreviewSettings.model.trim(),
        hasProviderApiKey ? "apiKey:set" : "apiKey:empty",
        providerPreviewSettings.timeoutMs.trim(),
        providerPreviewSettings.temperature.trim(),
        providerPreviewSettings.contextBudget.trim(),
        "surrounding:true:1:1",
        "layers:characters:relations:glossary:confirmed-only"
      ]),
    [
      currentProjectPath,
      display.dataSource,
      isProjectOpen,
      hasProviderApiKey,
      providerPreviewSettings.baseUrl,
      providerPreviewSettings.providerMode,
      providerPreviewSettings.reasoningEffort,
      providerPreviewSettings.contextBudget,
      providerPreviewSettings.model,
      providerPreviewSettings.temperature,
      providerPreviewSettings.timeoutMs,
      runPlanBatchSize,
      runPlanIncludeManualFixed,
      runPlanIncludeReviewed,
      runPlanFilterKey,
      runPlanTargetMode,
      translationProfile
    ]
  );
  const contextEstimateRequestKey = useMemo(
    () =>
      [
        currentProjectPath,
        display.dataSource,
        isProjectOpen ? "open" : "closed",
        estimateSelectionKey,
        translationProfile,
        providerPreviewSettings.contextBudget.trim(),
        "surrounding:true:1:1",
        "layers:characters:relations:glossary:unconfirmed"
      ].join("::"),
    [
      currentProjectPath,
      display.dataSource,
      estimateSelectionKey,
      isProjectOpen,
      providerPreviewSettings.contextBudget,
      translationProfile
    ]
  );
  const canRequestContextEstimate =
    display.dataSource === "core" &&
    isProjectOpen &&
    estimateSegmentIds.length > 0 &&
    estimateSegmentIds.length <= MAX_CONTEXT_ESTIMATE_SEGMENTS &&
    hasValidProviderContextBudget;
  const canRunContextEstimate =
    canRequestContextEstimate &&
    !isLoadingContextEstimate && !isSaving && !isReordering && !isLoading;
  const runPlanTarget = useMemo(
    () => buildRunPlanTarget(runPlanTargetMode, runPlanTargetSegmentIds, coreSegmentFilters),
    [coreSegmentFilters, runPlanTargetMode, runPlanTargetSegmentIds]
  );
  const parsedRunPlanBatchSize = Number(runPlanBatchSize);
  const hostedProviderRequiresApiKey = HOSTED_PROVIDER_MODES.has(providerPreviewSettings.providerMode);
  const hasRuntimeProviderApiKey = !hostedProviderRequiresApiKey || hasProviderApiKey;
  const hasValidRunPlanBatchSize =
    Boolean(runPlanBatchSize.trim()) &&
    Number.isInteger(parsedRunPlanBatchSize) &&
    parsedRunPlanBatchSize >= 1 &&
    parsedRunPlanBatchSize <= MAX_RUN_PLAN_BATCH_SIZE;
  const canPreviewRunPlan =
    display.dataSource === "core" &&
    isProjectOpen &&
    Boolean(runPlanTarget) &&
    hasValidRunPlanBatchSize &&
    hasValidProviderContextBudget &&
    !isLoadingRunPlan &&
    !isExecutingTranslationRun;
  const canExecuteTranslationRun =
    canPreviewRunPlan &&
    Boolean(runPlanPreview) &&
    acceptedRunPlanKeyRef.current === runPlanRequestKey &&
    (runPlanPreview?.runPlan.totalTargetSegments ?? 0) > 0 &&
    runPlanExecuteSegmentIds.length > 0 &&
    Boolean(destination.origin) &&
    Boolean(providerPreviewSettings.model.trim()) &&
    hasRuntimeProviderApiKey &&
    Boolean(providerPreviewSettings.temperature.trim()) &&
    Number.isFinite(Number(providerPreviewSettings.temperature)) &&
    Boolean(providerPreviewSettings.timeoutMs.trim()) &&
    Number.isInteger(Number(providerPreviewSettings.timeoutMs)) &&
    !isLoadingProviderTranslation &&
    !isLoadingProviderTranslationBatch &&
    !isSavingProviderTranslation &&
    !isSavingProviderTranslationBatch &&
    !isExecutingTranslationRun;
  const failedTranslationRunSegmentIds = useMemo(
    () => failedSegmentIdsFromTranslationRun(translationRunResult),
    [translationRunResult]
  );
  // Core records the post-failure translation revision. Comparing it with
  // the plan's pre-failure revision would reject a legitimate retry.
  const retryTargetChanged = Boolean(runRetry && displayRows.some(row => {
    if (!row.segmentId) return false;
    const target = runRetry.failed.get(row.segmentId);
    return target && (target.inputRevision !== (row.inputRevision ?? 0) ||
      (target.displayOrder !== undefined && target.displayOrder !== row.no));
  }));
  useLayoutEffect(() => {
    if (retryTargetChanged) setRunRetry(null);
  }, [retryTargetChanged]);
  const isTranslationRunRetryStale = Boolean(!isExecutingTranslationRun && failedTranslationRunSegmentIds.length &&
    (runRetry?.settingsKey !== translationRunSettingsKey || retryTargetChanged));
  const canRetryFailedTranslationRun =
    display.dataSource === "core" &&
    isProjectOpen &&
    failedTranslationRunSegmentIds.length > 0 &&
    !isTranslationRunRetryStale &&
    hasValidRunPlanBatchSize &&
    hasValidProviderContextBudget &&
    Boolean(destination.origin) &&
    Boolean(providerPreviewSettings.model.trim()) &&
    hasRuntimeProviderApiKey &&
    Boolean(providerPreviewSettings.temperature.trim()) &&
    Number.isFinite(Number(providerPreviewSettings.temperature)) &&
    Boolean(providerPreviewSettings.timeoutMs.trim()) &&
    Number.isInteger(Number(providerPreviewSettings.timeoutMs)) &&
    !isLoadingRunPlan &&
    !isLoadingProviderTranslation &&
    !isLoadingProviderTranslationBatch &&
    !isSavingProviderTranslation &&
    !isSavingProviderTranslationBatch &&
    !isExecutingTranslationRun;
  const previewBusy = isLoadingProviderTranslation || isLoadingProviderTranslationBatch;
  const providerBusy = previewBusy || isSaving || isLoading || isReordering || isExecutingTranslationRun;
  const canRunProviderTranslation =
    display.dataSource === "core" &&
    isProjectOpen &&
    Boolean(selectedRow?.segmentId) &&
    Boolean(destination.origin) &&
    Boolean(providerPreviewSettings.model.trim()) &&
    hasRuntimeProviderApiKey &&
    Boolean(providerPreviewSettings.temperature.trim()) &&
    Number.isFinite(Number(providerPreviewSettings.temperature)) &&
    Boolean(providerPreviewSettings.timeoutMs.trim()) &&
    Number.isInteger(Number(providerPreviewSettings.timeoutMs)) &&
    !providerBusy;
  const canRunProviderTranslationBatch =
    display.dataSource === "core" &&
    isProjectOpen &&
    selectedVisibleSegmentIds.length >= 2 &&
    selectedVisibleSegmentIds.length <= MAX_BATCH_PROVIDER_SEGMENTS &&
    Boolean(destination.origin) &&
    Boolean(providerPreviewSettings.model.trim()) &&
    hasRuntimeProviderApiKey &&
    Boolean(providerPreviewSettings.temperature.trim()) &&
    Number.isFinite(Number(providerPreviewSettings.temperature)) &&
    Boolean(providerPreviewSettings.timeoutMs.trim()) &&
    Number.isInteger(Number(providerPreviewSettings.timeoutMs)) &&
    !providerBusy;
  const providerSettingsIssue = !providerPreviewSettings.model.trim()
    ? "モデル名を入力してください。"
    : !hasRuntimeProviderApiKey
      ? "APIキーを入力してください。"
      : null;
  const latestProviderUsage = providerTranslationBatchResult?.providerTrace.usage ?? providerTranslationResult?.trace.usage ?? null;
  const canSaveProviderTranslationBatch =
    display.dataSource === "core" &&
    isProjectOpen &&
    Boolean(providerTranslationBatchResult) &&
    selectedBatchMatchesPreview &&
    !providerBusy;

  useLayoutEffect(() => () => {
    contextEstimateRequestSeqRef.current += 1;
    latestContextEstimateRequestKeyRef.current = "";
    segmentListRequestSequenceRef.current += 1;
    runPlanRequestSequenceRef.current += 1;
    latestRunPlanRequestKeyRef.current = "";
    acceptedRunPlanKeyRef.current = null;
    // Finish the Core batch already in flight; never start another after this screen/project is left.
    if (translationRunRef.current) {
      translationRunRef.current.stopRequested = true;
      translationRunRef.current.detached = true;
    }
  }, [currentProjectPath, coreConnection.baseUrl, coreConnection.token]);

  useEffect(() => {
    setIsLoading(false);
    setIsExecutingTranslationRun(false);
    setIsTranslationRunStopRequested(false);
    autoLoadedCharacterProjectPathRef.current = null;
    autoLoadedWorkContextFiltersProjectPathRef.current = null;
    autoLoadedSegmentsKeyRef.current = null;
    setSelectedSegmentIds(new Set());
    setSelectionAnchorSegmentId(null);
    setSegmentStatusFilter("all");
    setSegmentTypeFilter(SEGMENT_FILTER_ALL);
    setSegmentChapterFilter(SEGMENT_FILTER_ALL);
    setSegmentSceneFilter(SEGMENT_FILTER_ALL);
    setSegmentSpeakerFilter(SEGMENT_FILTER_ALL);
    setSegmentListenerFilter(SEGMENT_FILTER_ALL);
    setSegmentFormatFilter(SEGMENT_FILTER_ALL);
    setSegmentTextSearch("");
    setSegmentTextSearchInput("");
    setReorderMessage("並べ替え対象は未選択です");
    setCharacterOptions([]);
    setHasLoadedCharacterCandidates(false);
    setWorkContextFilterOptions([]);
    setHasLoadedWorkContextFilterOptions(false);
    setCharacterCandidateMessage(
      currentProjectPath
        ? "プロジェクトを開くとキャラクター候補を自動読込します"
        : "Dashboardでプロジェクトを作成または開いてください"
    );
    setContextPreview(null);
    setContextPreviewMessage("コンテキストは未読込です");
    setMockTranslationPreview(null);
    setMockTranslationMessage("サンプル翻訳は未実行です");
    setRunPlanPreview(null);
    setRunPlanMessage("分割計画は未作成です");
    setRunPlanExecuteSegmentIds([]);
    setTranslationRunResult(null);
    setRunRetry(null);
    setTranslationRunProgress(null);
    setTranslationRunMessage("翻訳実行は未開始です");
    setProviderTranslationResult(null);
    setProviderTranslationBatchResult(null);
    setProviderTranslationBatchMessage("まとめてプレビューは未実行です");
    setProviderBatchSaveMessage("まとめて保存は未実行です");
    setProviderTranslationMessage("まだ実行していません");
    setProviderSaveMessage("翻訳結果は未保存です");
    setSavedProviderResultKey(null);
    autoLoadedPreviewKeyRef.current = null;
  }, [currentProjectPath, coreConnection.baseUrl, coreConnection.token]);

  useEffect(() => {
    setSegmentChapterFilter((current) => validSegmentFilterValue(current, segmentFilterOptions.chapter));
    setSegmentSceneFilter((current) => validSegmentFilterValue(current, segmentFilterOptions.scene));
    setSegmentSpeakerFilter((current) => validSegmentFilterValue(current, segmentFilterOptions.speaker));
    setSegmentListenerFilter((current) => validSegmentFilterValue(current, segmentFilterOptions.listener));
  }, [segmentFilterOptions]);

  useEffect(() => {
    setSelectedSegmentIds((current) => {
      if (display.dataSource !== "core") {
        return current.size > 0 ? new Set() : current;
      }

      const visible = new Set(visibleSegmentIds);
      const next = new Set([...current].filter((segmentId) => visible.has(segmentId)));

      if (next.size === current.size && [...next].every((segmentId) => current.has(segmentId))) {
        return current;
      }

      return next;
    });
  }, [display.dataSource, visibleSegmentIds]);

  useEffect(() => {
    if (!selectionAnchorSegmentId || visibleSegmentIds.includes(selectionAnchorSegmentId)) {
      return;
    }

    setSelectionAnchorSegmentId(null);
  }, [selectionAnchorSegmentId, visibleSegmentIds]);

  useEffect(() => {
    setContextPreview(null);
    setContextPreviewMessage(selectedRow?.segmentId ? "コンテキストは未読込です" : "セグメントを選択してください");
    setMockTranslationPreview(null);
    setMockTranslationMessage(selectedRow?.segmentId ? "サンプル翻訳は未実行です" : "セグメントを選択してください");
    setRunPlanPreview(null);
    setRunPlanMessage("必要に応じて分割計画を作成してください。");
    setRunPlanExecuteSegmentIds([]);
    setTranslationRunMessage("翻訳対象が変わりました。実行前に翻訳計画を作成してください");
    setProviderTranslationResult(null);
    setProviderTranslationMessage(selectedRow?.segmentId ? "まだ実行していません" : "セグメントを選択してください");
    setProviderSaveMessage("翻訳結果は未保存です");
    setSavedProviderResultKey(null);
  }, [selectedRow?.segmentId, selectedRow?.inputRevision]);

  useEffect(() => {
    setRunPlanPreview(null);
    setRunPlanMessage("翻訳対象が変わりました。必要に応じて分割計画を作成してください");
    setRunPlanExecuteSegmentIds([]);
    setTranslationRunMessage("翻訳対象が変わりました。実行前に翻訳計画を作成してください");
    setProviderTranslationBatchResult(null);
    setProviderTranslationBatchMessage("翻訳対象が変わりました。まとめてプレビューは未実行です");
    setProviderBatchSaveMessage("まとめて保存は未実行です");
  }, [translationProfile]);

  useEffect(() => {
    if (!providerTranslationBatchResult) {
      setProviderTranslationBatchMessage(
        selectedVisibleSegmentIds.length >= 2 ? "まとめてプレビューは未実行です" : "2件以上チェックするとまとめてプレビューできます"
      );
    }
  }, [providerTranslationBatchResult, selectedVisibleSegmentIds]);

  useLayoutEffect(() => {
    latestRunPlanRequestKeyRef.current = runPlanRequestKey;
    if (acceptedRunPlanKeyRef.current === runPlanRequestKey) return;

    runPlanRequestSequenceRef.current += 1;
    acceptedRunPlanKeyRef.current = null;
    setIsLoadingRunPlan(false);

    const hadRunPlanPreview = Boolean(runPlanPreview);
    setRunPlanPreview(null);
    setRunPlanExecuteSegmentIds([]);

    if (display.dataSource !== "core" || !isProjectOpen) {
      setRunPlanMessage("プロジェクトを開いてください");
      setTranslationRunMessage("プロジェクトを開いてください");
    } else if (hadRunPlanPreview) {
      setRunPlanMessage("翻訳条件が変更されています。翻訳計画を再作成してください。");
      setTranslationRunMessage("翻訳条件が変更されています。翻訳計画を再作成してください。");
    } else if (!runPlanTarget) {
      setRunPlanMessage(
        runPlanTargetMode === "recovery" ? t("segments.recovery.title")
          : runPlanTargetMode === "untranslated"
          ? "未翻訳行を対象にできます"
          : runPlanTargetMode === "filtered"
          ? "現在のフィルターに一致する全件を対象にできます"
          : "チェックした行を選択してください"
      );
      setTranslationRunMessage("実行前に翻訳計画を作成してください");
    } else if (!hasValidRunPlanBatchSize) {
      setRunPlanMessage("batchSizeは1〜20の整数で入力してください");
      setTranslationRunMessage("1回の件数を確認してください");
    } else if (!hasValidProviderContextBudget) {
      setRunPlanMessage("コンテキスト上限は1以上の整数で入力してください");
      setTranslationRunMessage("コンテキスト上限を確認してください");
    } else {
      setRunPlanMessage("必要に応じて分割計画を作成してください。");
      setTranslationRunMessage("実行前に翻訳計画を作成してください");
    }
  }, [runPlanRequestKey]);

  const loadSegmentList = async (offset?: number, filters = coreSegmentFilters) => {
    if (saveRequestInFlightRef.current || edit) return;
    invalidateContextEstimate();
    const requestSequence = ++segmentListRequestSequenceRef.current;
    setIsLoading(true);
    updateLoadMessage("読み込み中");

    try {
      await onLoadCoreSegments(undefined, offset, filters);
    } catch (error) {
      if (requestSequence === segmentListRequestSequenceRef.current) {
        updateLoadMessage(localizedErrorMessage(language, error, "セグメント読込でエラーが発生しました"));
      }
    } finally {
      if (requestSequence === segmentListRequestSequenceRef.current) {
        setIsLoading(false);
      }
    }
  };

  const loadCoreSegments = async () => {
    if (!currentProjectPath) {
      updateLoadMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    if (!isProjectOpen) {
      updateLoadMessage("Dashboardでプロジェクトを開いてから読み込んでください");
      return;
    }

    await loadSegmentList();
  };

  useEffect(() => {
    const projectPath = currentProjectPath;
    const loadKey = JSON.stringify([projectPath, segmentPageSize]);

    if (edit || !isProjectOpen || !projectPath || isLoading || autoLoadedSegmentsKeyRef.current === loadKey) {
      return;
    }

    autoLoadedSegmentsKeyRef.current = loadKey;
    void loadSegmentList(display.limit === segmentPageSize ? undefined : 0);
  }, [edit, currentProject?.projectPath, currentProjectPath, display.dataSource, display.rows.length, isLoading, isProjectOpen, segmentPageSize]);

  const saveSelectedSegment = async (draft: SegmentMetadataDraft) => {
    if (saveRequestInFlightRef.current || isLoading || isReordering || isExecutingTranslationRun) return;
    const generation = workspaceGeneration.current;
    if (display.dataSource !== "core" || !selectedRow?.segmentId) {
      setSaveMessage("プロジェクトデータ表示時のみ保存できます");
      return;
    }

    if (!currentProjectPath) {
      setSaveMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    if (!isProjectOpen) {
      setSaveMessage("Dashboardでプロジェクトを開いてから保存してください");
      return;
    }

    // Keep pending diagnostics and late provider results out of the new draft.
    previewGeneration.current++;
    invalidateContextEstimate();
    saveRequestInFlightRef.current = true;
    setIsSaving(true);
    setSaveMessage("保存中");

    try {
      const base = editingRow?.base ?? selectedRow;
      const nextTranslatedText = draft.translatedText.trim() ? draft.translatedText : null;
      const hasTranslationChange = draft.translatedText !== editableTranslationText(base);
      const importedSourceText = base.importedSource ?? base.source;
      const hasSourceChange = draft.sourceText !== base.source;
      const speaker = draft.speakerId.trim() || null;
      const listener = draft.listenerId.trim() || null;
      const response = await updateSegment(coreConnection, {
        projectPath: coreConnection.projectPath,
        segmentId: selectedRow.segmentId,
        expectedInputRevision: base.inputRevision ?? 0,
        expectedRevision: base.translationRevision ?? 0,
        ...(draft.segmentType !== (base.segmentType ?? "unknown") && { segmentType: draft.segmentType }),
        ...(speaker !== (base.speakerId ?? null) && { speakerId: speaker }),
        ...(listener !== (base.listenerId ?? null) && { listenerId: listener }),
        ...(draft.mappingStatus !== (base.mappingStatus ?? "raw_imported") && { mappingStatus: draft.mappingStatus }),
        ...(hasSourceChange && { correctedSourceText: draft.sourceText === importedSourceText ? null : draft.sourceText }),
        ...(hasTranslationChange && {
          translatedText: nextTranslatedText,
          translationStatus: nextTranslatedText ? "manual_fixed" : "untranslated"
        })
      });
      if (generation !== workspaceGeneration.current) return;
      setEdit(null);
      if (editingRow && runRetry?.failed.has(selectedRow.segmentId)) setRunRetry(null);
      setProviderTranslationResult(null);
      onApplyUpdatedCoreSegment(response.segment);
      if (hasTranslationChange) {
        try {
          await onLoadCoreSegments(undefined, undefined, coreSegmentFilters);
        } catch {
          if (generation !== workspaceGeneration.current) return;
          setSaveMessage("保存しました。セグメント一覧の再読込は手動で確認してください");
          return;
        }
      }

      if (generation !== workspaceGeneration.current) return;
      setSaveMessage("保存しました");
      autoLoadedPreviewKeyRef.current = null;
      setContextPreview(null);
      setContextPreviewMessage("メタデータを保存しました。コンテキストを再読み込みできます");
      setMockTranslationPreview(null);
      setMockTranslationMessage("メタデータを保存しました。サンプル翻訳は必要に応じて再実行してください");
      setProviderTranslationMessage("メタデータを保存しました。必要に応じて再実行してください");
      setProviderSaveMessage("翻訳結果は未保存です");
      setSavedProviderResultKey(null);
    } catch (error) {
      if (generation !== workspaceGeneration.current) return;
      setSaveMessage(localizedErrorMessage(language, error, "保存でエラーが発生しました"));
    } finally {
      if (generation === workspaceGeneration.current) {
        saveRequestInFlightRef.current = false;
        setIsSaving(false);
      }
    }
  };

  const clearSelectedSourceCorrection = async () => {
    if (saveRequestInFlightRef.current || isLoading || isReordering || isExecutingTranslationRun || guardDraft()) return;
    const generation = workspaceGeneration.current;
    if (display.dataSource !== "core" || !selectedRow?.segmentId || !currentProjectPath || !isProjectOpen) {
      setSaveMessage("Dashboardでプロジェクトを開いてから操作してください");
      return;
    }

    invalidateContextEstimate();
    saveRequestInFlightRef.current = true;
    setIsSaving(true);
    setSaveMessage("取り込み時の原文に戻しています");

    try {
      previewGeneration.current++;
      const response = await updateSegment(coreConnection, {
        expectedInputRevision: selectedRow.inputRevision ?? 0,
        expectedRevision: selectedRow.translationRevision ?? 0,
        correctedSourceText: null,
        projectPath: coreConnection.projectPath,
        segmentId: selectedRow.segmentId
      });
      if (generation !== workspaceGeneration.current) return;
      setProviderTranslationResult(null);
      onApplyUpdatedCoreSegment(response.segment);

      try {
        await onLoadCoreSegments(undefined, undefined, coreSegmentFilters);
      } catch {
        if (generation !== workspaceGeneration.current) return;
        setSaveMessage("原文を戻しました。セグメント一覧の再読込は手動で確認してください");
        return;
      }

      if (generation !== workspaceGeneration.current) return;
      setSaveMessage("取り込み時の原文に戻しました");
      setProviderTranslationMessage("原文を戻しました。必要に応じて再実行してください");
    } catch (error) {
      if (generation !== workspaceGeneration.current) return;
      setSaveMessage(localizedErrorMessage(language, error, "原文を戻せませんでした"));
    } finally {
      if (generation === workspaceGeneration.current) {
        saveRequestInFlightRef.current = false;
        setIsSaving(false);
      }
    }
  };

  const runMockTranslationPreview = async () => {
    if (!coreConnection.projectPath.trim()) {
      setMockTranslationMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core" || !selectedRow?.segmentId) {
      setMockTranslationMessage("セグメントを1件選択してください");
      return;
    }

    setIsLoadingMockTranslation(true);
    setMockTranslationMessage("サンプル翻訳を実行中");

    try {
      const response = await mockTranslation(coreConnection, {
        projectPath: coreConnection.projectPath,
        segmentIds: [selectedRow.segmentId],
        useContextPreview: true,
        includeSurroundingSegments: true,
        surroundingBefore: 1,
        surroundingAfter: 1,
        includeUnconfirmedContext: false,
        mockStyle: "prefix"
      });
      setMockTranslationPreview(response);
      setMockTranslationMessage("サンプル翻訳を読み込みました。結果は保存していません");
    } catch (error) {
      setMockTranslationPreview(null);
      setMockTranslationMessage(localizedErrorMessage(language, error, "サンプル翻訳でエラーが発生しました"));
    } finally {
      setIsLoadingMockTranslation(false);
    }
  };

  const runProviderTranslationPreview = async (confirmedExternalOrigin?: string) => {
    if (!coreConnection.projectPath.trim()) {
      setProviderTranslationMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core" || !selectedRow?.segmentId) {
      setProviderTranslationMessage("セグメントを1件選択してください");
      return;
    }

    const trimmedBaseUrl = providerPreviewSettings.baseUrl.trim();
    const trimmedModel = providerPreviewSettings.model.trim();
    const temperature = Number(providerPreviewSettings.temperature);
    const timeoutMs = Number(providerPreviewSettings.timeoutMs);

    if (!trimmedBaseUrl) {
      setProviderTranslationMessage("AI翻訳設定の接続先を入力してください");
      return;
    }

    if (!trimmedModel) {
      setProviderTranslationMessage("AI翻訳設定のモデル名を入力してください");
      return;
    }

    if (!hasRuntimeProviderApiKey) {
      setProviderTranslationMessage("AI翻訳設定のAPIキーを入力してください");
      return;
    }

    if (!Number.isFinite(temperature)) {
      setProviderTranslationMessage("AI翻訳設定の温度は数値で入力してください");
      return;
    }

    if (!Number.isInteger(timeoutMs)) {
      setProviderTranslationMessage("AI翻訳設定のタイムアウトは整数で入力してください");
      return;
    }

    const generation = ++previewGeneration.current;
    const workspace = workspaceGeneration.current;
    setIsLoadingProviderTranslation(true);
    const qaRequest = ++qaExecutionSequenceRef.current;
    setExecutionQa(null);
    setProviderTranslationMessage("AI翻訳を実行中");

    try {
      const versions = previewVersions([selectedRow]);
      const response = await providerTranslationPreview(coreConnection, {
        versions,
        qaConfig,
        projectPath: coreConnection.projectPath,
        segmentIds: [selectedRow.segmentId],
        provider: translationProviderConfig(providerPreviewSettings, confirmedExternalOrigin),
        useContextPreview: true,
        includeSurroundingSegments: true,
        surroundingBefore: 1,
        surroundingAfter: 1,
        includeUnconfirmedContext: false,
        temperature
      });
      if (generation !== previewGeneration.current) return;
      setProviderTranslationResult({ ...response, versions });
      setPreviewEffort(requestedEffort);
      if (qaRequest === qaExecutionSequenceRef.current) setExecutionQa(response.qa ?? null);
      setProviderTranslationBatchResult(null);
      setProviderTranslationBatchMessage("個別プレビューを実行しました");
      setProviderBatchSaveMessage("まとめて保存は未実行です");
      setProviderTranslationMessage("結果を読み込みました。まだ保存していません");
      setProviderSaveMessage("結果はまだ保存されていません");
      setSavedProviderResultKey(null);
    } catch (error) {
      if (generation !== previewGeneration.current) return;
      setProviderTranslationMessage(providerPreviewErrorMessage(language, error, "AI翻訳でエラーが発生しました", providerPreviewSettings.reasoningEffort));
      setProviderSaveMessage("翻訳結果は未保存です");
      setSavedProviderResultKey(null);
    } finally {
      if (workspace === workspaceGeneration.current) setIsLoadingProviderTranslation(false);
    }
  };

  const runProviderTranslationPreviewBatch = async (confirmedExternalOrigin?: string) => {
    const projectPath = coreConnection.projectPath.trim();

    if (!projectPath) {
      setProviderTranslationBatchMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core") {
      setProviderTranslationBatchMessage("プロジェクトデータ表示時のみ実行できます");
      return;
    }

    if (selectedVisibleSegmentIds.length < 2) {
      setProviderTranslationBatchMessage("2件以上チェックしてください");
      return;
    }

    if (selectedVisibleSegmentIds.length > MAX_BATCH_PROVIDER_SEGMENTS) {
      setProviderTranslationBatchMessage("まとめてプレビューは20件までです。範囲を分けてください");
      return;
    }

    const trimmedBaseUrl = providerPreviewSettings.baseUrl.trim();
    const trimmedModel = providerPreviewSettings.model.trim();
    const temperature = Number(providerPreviewSettings.temperature);
    const timeoutMs = Number(providerPreviewSettings.timeoutMs);

    if (!trimmedBaseUrl) {
      setProviderTranslationBatchMessage("AI翻訳設定の接続先を入力してください");
      return;
    }

    if (!trimmedModel) {
      setProviderTranslationBatchMessage("AI翻訳設定のモデル名を入力してください");
      return;
    }

    if (!hasRuntimeProviderApiKey) {
      setProviderTranslationBatchMessage("AI翻訳設定のAPIキーを入力してください");
      return;
    }

    if (!Number.isFinite(temperature)) {
      setProviderTranslationBatchMessage("AI翻訳設定の温度は数値で入力してください");
      return;
    }

    if (!Number.isInteger(timeoutMs)) {
      setProviderTranslationBatchMessage("AI翻訳設定のタイムアウトは整数で入力してください");
      return;
    }

    const generation = ++previewGeneration.current;
    const workspace = workspaceGeneration.current;
    setIsLoadingProviderTranslationBatch(true);
    const qaRequest = ++qaExecutionSequenceRef.current;
    setExecutionQa(null);
    setProviderTranslationBatchMessage("選択範囲のAI翻訳を実行中");

    try {
      const versions = previewVersions(displayRows.filter(row => row.segmentId && selectedVisibleSegmentIds.includes(row.segmentId)));
      const response = await previewTranslationProviderBatch(coreConnection, {
        versions,
        qaConfig,
        projectPath,
        segmentIds: selectedVisibleSegmentIds,
        translationProfile,
        provider: translationProviderConfig(providerPreviewSettings, confirmedExternalOrigin),
        useContextPreview: true,
        includeSurroundingSegments: true,
        surroundingBefore: 1,
        surroundingAfter: 1,
        includeCharacters: true,
        includeRelations: true,
        includeGlossary: true,
        includeUnconfirmedContext: false,
        temperature
      });
      if (generation !== previewGeneration.current) return;
      setProviderTranslationBatchResult({ ...response, versions, conflicts: new Set(), saveFailed: false });
      setPreviewEffort(requestedEffort);
      if (qaRequest === qaExecutionSequenceRef.current) setExecutionQa(response.qa ?? null);
      setProviderTranslationBatchMessage("まとめて結果を読み込みました。まだ保存していません");
      setProviderBatchSaveMessage("プレビュー結果はまだ保存されていません");
      setProviderTranslationResult(null);
      setProviderTranslationMessage("まとめてプレビューを実行しました");
      setProviderSaveMessage("翻訳結果は未保存です");
      setSavedProviderResultKey(null);
    } catch (error) {
      if (generation !== previewGeneration.current) return;
      setProviderTranslationBatchMessage(providerPreviewErrorMessage(language, error, "まとめてAI翻訳でエラーが発生しました", providerPreviewSettings.reasoningEffort));
    } finally {
      if (workspace === workspaceGeneration.current) setIsLoadingProviderTranslationBatch(false);
    }
  };

  const saveProviderTranslationResult = async () => {
    if (saveRequestInFlightRef.current || providerBusy || guardDraft()) return;
    const generation = workspaceGeneration.current;
    const projectPath = coreConnection.projectPath.trim();
    const primarySegmentId = providerTranslationResult?.segmentOrder[0];
    const primaryResult = primarySegmentId ? providerTranslationResult?.translationsBySegmentId[primarySegmentId] : null;
    const translatedText = primaryResult?.translatedText ?? "";

    if (!projectPath) {
      setProviderSaveMessage("プロジェクトを開いてください");
      return;
    }

    if (!selectedRow?.segmentId || !primarySegmentId || selectedRow.segmentId !== primarySegmentId) {
      setProviderSaveMessage("現在選択中のセグメントと翻訳結果が一致しないため保存できません");
      return;
    }

    if (!translatedText.trim()) {
      setProviderSaveMessage("空の翻訳結果は保存できません");
      return;
    }

    const versions = providerTranslationResult?.versions;
    if (!versions || !matchesVersions(selectedRow, versions)) {
      setProviderSaveMessage(t("segments.translation.stalePreview"));
      return;
    }
    saveRequestInFlightRef.current = true;
    setIsSavingProviderTranslation(true);
    setProviderSaveMessage("保存中...");

    try {
      const response = await updateTranslation(coreConnection, {
        projectPath,
        segmentId: primarySegmentId,
        expectedRevision: versions.translations[primarySegmentId],
        expectedInputRevision: versions.inputs[primarySegmentId],
        resolveUnknownRunId: providerTranslationResult?.unknownRunId,
        translatedText,
        translationStatus: "machine_translated"
      });

      if (generation !== workspaceGeneration.current) return;
      if (providerTranslationResult?.unknownRunId) recovery.reload();
      onDisplayChange((current) => ({
        ...current,
        rows: current.rows.map((row) =>
          row.segmentId === response.translation.segmentId
            ? {
                ...row,
                translation: response.translation.translatedText ?? "-",
                translationStatus: response.translation.translationStatus,
                translationRevision: response.translation.translationRevision,
                status: coreStatusToWorkStatus(row.mappingStatus ?? "raw_imported", response.translation.translationStatus)
              }
            : row
        ),
        loadMessage: "翻訳結果を保存しました"
      }));
      try {
        await onLoadCoreSegments(undefined, undefined, coreSegmentFilters);
      } catch {
        if (generation !== workspaceGeneration.current) return;
        setProviderSaveMessage("翻訳結果を保存しました。セグメント一覧の再読込は手動で確認してください");
        setSavedProviderResultKey(providerResultKey(projectPath, primarySegmentId, translatedText));
        return;
      }
      if (generation !== workspaceGeneration.current) return;
      setSavedProviderResultKey(providerResultKey(projectPath, primarySegmentId, translatedText));
      setProviderSaveMessage("翻訳結果を保存しました。一覧も更新済みです");
    } catch (error) {
      if (generation !== workspaceGeneration.current) return;
      if (error instanceof Error && "code" in error && error.code === "progress_changed") {
        recovery.reload();
        setProviderSaveMessage(t("segments.recovery.changed"));
      } else {
        setProviderSaveMessage(localizedErrorMessage(language, error, "翻訳結果の保存に失敗しました"));
      }
    } finally {
      if (generation === workspaceGeneration.current) {
        saveRequestInFlightRef.current = false;
        setIsSavingProviderTranslation(false);
      }
    }
  };

  const saveProviderTranslationBatchResult = async () => {
    if (saveRequestInFlightRef.current || !canSaveProviderTranslationBatch || guardDraft()) return;
    const generation = workspaceGeneration.current;
    const projectPath = coreConnection.projectPath.trim();
    const batchResult = providerTranslationBatchResult;

    if (!projectPath) {
      setProviderBatchSaveMessage("プロジェクトを開いてください");
      return;
    }

    if (!batchResult || batchResult.translations.length === 0) {
      setProviderBatchSaveMessage("保存できるまとめてプレビュー結果がありません");
      return;
    }

    const { versions } = batchResult;
    if (!batchResult.translations.every(row => Object.hasOwn(versions.inputs, row.segmentId))) return;
    saveRequestInFlightRef.current = true;
    setIsSavingProviderTranslationBatch(true);
    setProviderBatchSaveMessage("まとめて保存中...");

    const successes: CoreProviderTranslationBatchResponse["translations"] = [];
    const failures: CoreProviderTranslationBatchResponse["translations"] = [];

    const savedRevisions = new Map<string, number>();
    const conflicts = new Set(batchResult.conflicts);
    try {
      for (const preview of batchResult.translations) {
        if (conflicts.has(preview.segmentId)) {
          failures.push(preview);
          continue;
        }
        try {
          const result = await updateTranslation(coreConnection, {
            expectedRevision: versions.translations[preview.segmentId],
            expectedInputRevision: versions.inputs[preview.segmentId],
            projectPath,
            segmentId: preview.segmentId,
            translatedText: preview.translatedText,
            translationStatus: "machine_translated"
          });
          savedRevisions.set(preview.segmentId, result.translation.translationRevision ?? 0);
          successes.push(preview);
        } catch (error) {
          if (isTranslationConflict(error)) conflicts.add(preview.segmentId);
          failures.push(preview);
        }
        if (generation !== workspaceGeneration.current) return;
      }

      if (successes.length > 0) {
        const savedById = new Map(successes.map((preview) => [preview.segmentId, preview.translatedText]));
        onDisplayChange((current) => ({
          ...current,
          rows: current.rows.map((row) => {
            const translatedText = row.segmentId ? savedById.get(row.segmentId) : undefined;

            if (translatedText === undefined) {
              return row;
            }

            return {
              ...row,
              translation: translatedText,
              translationRevision: savedRevisions.get(row.segmentId!),
              translationStatus: "machine_translated",
              status: coreStatusToWorkStatus(row.mappingStatus ?? "raw_imported", "machine_translated")
            };
          }),
          loadMessage: `${successes.length}件のプレビュー結果を保存しました`
        }));
      }

      const failedIds = new Set(failures.map(row => row.segmentId));
      if (failures.length === 0) {
        setProviderTranslationBatchResult(null);
        setProviderTranslationBatchMessage(`${successes.length}件のプレビュー結果を保存しました`);
        setProviderBatchSaveMessage(`${successes.length}件を保存しました。一覧を更新済みです`);
      } else {
        // Never rebase an unsaved translation onto the latest row revision.
        const remaining = batchResult.segmentOrder.filter(id => failedIds.has(id));
        setProviderTranslationBatchResult({
          ...batchResult,
          segmentOrder: remaining,
          translations: failures,
          conflicts,
          saveFailed: true
        });
        setSelectedSegmentIds(new Set(remaining.filter(id => !conflicts.has(id))));
        setProviderTranslationBatchMessage(`${successes.length}件を保存、${failures.length}件は未保存です`);
        setProviderBatchSaveMessage(`${successes.length}件を保存しました。${failures.length}件は失敗したため、未保存プレビューとして残しています`);
      }
      try {
        await onLoadCoreSegments(undefined, undefined, coreSegmentFilters);
      } catch {
        if (generation !== workspaceGeneration.current) return;
        setProviderBatchSaveMessage(failures.length
          ? `${successes.length}件を保存しました。${failures.length}件は未保存です。一覧の再読込は手動で確認してください`
          : `${successes.length}件を保存しました。一覧の再読込は手動で確認してください`);
      }
    } finally {
      if (generation === workspaceGeneration.current) {
        saveRequestInFlightRef.current = false;
        setIsSavingProviderTranslationBatch(false);
      }
    }
  };

  const loadCharacterCandidates = async () => {
    if (!currentProjectPath) {
      setCharacterCandidateMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    if (!isProjectOpen) {
      setCharacterCandidateMessage("Dashboardでプロジェクトを開いてからキャラクター候補を読込してください");
      return;
    }

    setIsLoadingCharacters(true);
    setCharacterCandidateMessage("キャラクター候補を読込中");

    try {
      const response = await listCharacters(coreConnection, {
        projectPath: coreConnection.projectPath
      });
      setCharacterOptions(response.characters.map(characterCandidateOption));
      setHasLoadedCharacterCandidates(true);
      setCharacterCandidateMessage(
        response.total ? `${response.total}件のキャラクター候補を読込` : "キャラクター候補がありません"
      );
    } catch (error) {
      autoLoadedCharacterProjectPathRef.current = null;
      setHasLoadedCharacterCandidates(false);
      const message = localizedErrorMessage(language, error, "キャラクター候補の読込でエラーが発生しました");
      setCharacterCandidateMessage(
        language === "en"
          ? `Could not load character candidates. Check the project folder and reload: ${message}`
          : `キャラクター候補を読込できませんでした。プロジェクトの保存場所を確認して再読み込みしてください: ${message}`
      );
    } finally {
      setIsLoadingCharacters(false);
    }
  };

  const loadWorkContextFilterOptions = async () => {
    if (!currentProjectPath || !isProjectOpen) {
      setWorkContextFilterOptions([]);
      setHasLoadedWorkContextFilterOptions(false);
      return;
    }

    try {
      const response = await listWorkContexts(coreConnection, {
        projectPath: currentProjectPath
      });
      setWorkContextFilterOptions(response.workContexts);
      setHasLoadedWorkContextFilterOptions(true);
    } catch {
      autoLoadedWorkContextFiltersProjectPathRef.current = null;
      setWorkContextFilterOptions([]);
      setHasLoadedWorkContextFilterOptions(false);
    }
  };

  useEffect(() => {
    const projectPath = currentProjectPath;

    if (!isProjectOpen || !projectPath || hasLoadedCharacterCandidates || autoLoadedCharacterProjectPathRef.current === projectPath) {
      return;
    }

    autoLoadedCharacterProjectPathRef.current = projectPath;
    void loadCharacterCandidates();
  }, [currentProject?.projectPath, currentProjectPath, hasLoadedCharacterCandidates, isProjectOpen]);

  useEffect(() => {
    const projectPath = currentProjectPath;

    if (!isProjectOpen || !projectPath || hasLoadedWorkContextFilterOptions || autoLoadedWorkContextFiltersProjectPathRef.current === projectPath) {
      return;
    }

    autoLoadedWorkContextFiltersProjectPathRef.current = projectPath;
    void loadWorkContextFilterOptions();
  }, [currentProject?.projectPath, currentProjectPath, hasLoadedWorkContextFilterOptions, isProjectOpen]);

  const updateLoadMessage = (loadMessage: string) => {
    onDisplayChange((current) => ({
      ...current,
      loadMessage
    }));
  };

  const selectRow = (row: SegmentRow) => {
    if (saveRequestInFlightRef.current || guardDraft()) return;
    setSaveMessage(display.dataSource === "core" ? "未保存" : "プロジェクトデータ表示時のみ保存できます");
    onDisplayChange((current) => ({
      ...current,
      selectedRowId: segmentRowKey(row),
      selectedNo: row.no
    }));
  };

  const toggleRowSelection = (row: SegmentRow, options?: { shiftKey: boolean }) => {
    if (saveRequestInFlightRef.current || selectionDisabled || !row.segmentId) {
      return;
    }

    const segmentId = row.segmentId;

    setRunRetry(null);
    setSelectedSegmentIds((current) => {
      const next = new Set(current);
      const anchorIndex = selectionAnchorSegmentId ? visibleSegmentIds.indexOf(selectionAnchorSegmentId) : -1;
      const clickedIndex = visibleSegmentIds.indexOf(segmentId);

      if (options?.shiftKey && anchorIndex >= 0 && clickedIndex >= 0) {
        const [startIndex, endIndex] =
          anchorIndex < clickedIndex ? [anchorIndex, clickedIndex] : [clickedIndex, anchorIndex];
        const shouldSelectRange = !current.has(segmentId);

        for (const rangeSegmentId of visibleSegmentIds.slice(startIndex, endIndex + 1)) {
          if (shouldSelectRange) {
            next.add(rangeSegmentId);
          } else {
            next.delete(rangeSegmentId);
          }
        }
      } else if (next.has(segmentId)) {
        next.delete(segmentId);
      } else {
        next.add(segmentId);
      }

      setSelectionAnchorSegmentId(segmentId);
      setReorderMessage(next.size > 0 ? `${next.size}件選択中（表示中のみ）` : "並べ替え対象は未選択です");
      return next;
    });
  };

  const toggleAllVisibleRows = () => {
    if (saveRequestInFlightRef.current || selectionDisabled || visibleSegmentIds.length === 0) {
      return;
    }

    setRunRetry(null);
    setSelectedSegmentIds((current) => {
      const next = new Set(current);
      const allSelected = visibleSegmentIds.every((segmentId) => next.has(segmentId));

      if (allSelected) {
        visibleSegmentIds.forEach((segmentId) => next.delete(segmentId));
      } else {
        visibleSegmentIds.forEach((segmentId) => next.add(segmentId));
      }

      setSelectionAnchorSegmentId(null);
      setReorderMessage(next.size > 0 ? `${next.size}件選択中（表示中のみ）` : "並べ替え対象は未選択です");
      return next;
    });
  };

  const clearRowSelection = (explicit: boolean) => {
    if (saveRequestInFlightRef.current || selectionDisabled) return;
    if (explicit) setRunRetry(null);
    setSelectedSegmentIds(new Set());
    setSelectionAnchorSegmentId(null);
    setReorderMessage("並べ替え対象は未選択です");
  };

  const toggleVisibleColumn = (column: SegmentTableColumnKey) => {
    if (isRequiredSegmentTableColumn(column)) {
      return;
    }

    void Promise.resolve(
      onSegmentTableVisibleColumnsChange(segmentTableVisibleColumnKeysFromMap({
        ...visibleSegmentColumns,
        [column]: !visibleSegmentColumns[column]
      }))
    ).catch(() => undefined);
  };

  const resetVisibleColumns = () => {
    void Promise.resolve(onSegmentTableVisibleColumnsChange([...DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS])).catch(() => undefined);
  };

  const discardProviderTranslationBatchPreview = () => {
    setProviderTranslationBatchResult(null);
    setProviderTranslationBatchMessage("プレビューを破棄しました");
    setProviderBatchSaveMessage("まとめて保存は未実行です");
  };

  const moveSelectedRows = async (action: "move_up" | "move_down") => {
    if (saveRequestInFlightRef.current || guardDraft()) return;
    if (!currentProjectPath || !isProjectOpen) {
      setReorderMessage("Dashboardでプロジェクトを開いてから並べ替えてください");
      return;
    }

    if (display.dataSource !== "core" || selectedVisibleSegmentIds.length === 0) {
      setReorderMessage("並べ替える行を選択してください");
      return;
    }

    const segmentIds = [...selectedVisibleSegmentIds];
    const selectedBeforeMove = new Set(segmentIds);
    const activeSegmentId = selectedRow?.segmentId ?? null;

    invalidateContextEstimate();
    setIsReordering(true);
    setReorderMessage("並べ替え中");

    try {
      const response = await reorderSegments(coreConnection, {
        projectPath: currentProjectPath,
        segmentIds,
        action
      });
      const pageSegments = response.segments.slice(display.offset, display.offset + display.limit);
      const rows = pageSegments.map((segment, index) => coreSegmentToRow(segment, index, display.offset + index + 1));
      const nextSelectedRow =
        rows.find((row) => row.segmentId === activeSegmentId) ??
        rows.find((row) => row.segmentId && selectedBeforeMove.has(row.segmentId)) ??
        rows[0];
      const nextSelectedIds = new Set(
        pageSegments
          .map((segment) => segment.id)
          .filter((segmentId) => selectedBeforeMove.has(segmentId))
      );

      onDisplayChange({
        rows,
        selectedRowId: nextSelectedRow ? segmentRowKey(nextSelectedRow) : undefined,
        selectedNo: nextSelectedRow?.no ?? 0,
        dataSource: "core",
        loadMessage: "順序を更新しました",
        total: response.total,
        projectTotal: display.projectTotal,
        limit: display.limit,
        offset: display.offset
      });
      setRunRetry(null);
      setSelectedSegmentIds(nextSelectedIds);
      setReorderMessage(nextSelectedIds.size > 0 ? `${nextSelectedIds.size}件選択中（表示中のみ）` : "並べ替え対象は未選択です");
      setContextPreview(null);
      autoLoadedPreviewKeyRef.current = null;
      setContextPreviewMessage("順序を変更しました。コンテキストを再読み込みしてください");
      setRunPlanPreview(null);
      setRunPlanExecuteSegmentIds([]);
      setRunPlanMessage("順序を変更しました。必要に応じて分割計画を作成してください");
      setTranslationRunMessage("翻訳条件が変更されています。翻訳計画を再作成してください。");
      setProviderTranslationResult(null);
      setProviderTranslationMessage("順序を変更しました。必要に応じて再実行してください");
    } catch (error) {
      setReorderMessage(localizedErrorMessage(language, error, "並べ替えでエラーが発生しました"));
    } finally {
      setIsReordering(false);
    }
  };

  const loadContextPreview = async (forceReload = false) => {
    if (!coreConnection.projectPath.trim()) {
      setContextPreviewMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core" || !selectedRow?.segmentId) {
      setContextPreviewMessage("セグメントを1件選択してください");
      return;
    }

    const requestKey = `${coreConnection.projectPath.trim()}::${selectedRow.segmentId}`;

    if (!forceReload && autoLoadedPreviewKeyRef.current === requestKey) {
      return;
    }

    autoLoadedPreviewKeyRef.current = requestKey;
    setIsLoadingPreview(true);
    setContextPreviewMessage(forceReload ? "コンテキストを再読み込み中" : "コンテキストを自動読み込み中");

    try {
      const response = await previewContext(coreConnection, {
        projectPath: coreConnection.projectPath,
        segmentIds: [selectedRow.segmentId],
        includeSurroundingSegments: true,
        surroundingBefore: 1,
        surroundingAfter: 1,
        includeCharacters: true,
        includeRelations: true,
        includeGlossary: true,
        includeUnconfirmedContext: true
      });
      setContextPreview(response);
      setContextPreviewMessage("コンテキストを読み込みました");
    } catch (error) {
      autoLoadedPreviewKeyRef.current = null;
      setContextPreview(null);
      setContextPreviewMessage(localizedErrorMessage(language, error, "コンテキスト読込でエラーが発生しました"));
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const runContextEstimate = async () => {
    if (saveRequestInFlightRef.current || isReordering || isLoading) return;
    const projectPath = coreConnection.projectPath.trim();
    const requestSegmentIds = [...estimateSegmentIds];
    const requestKey = contextEstimateRequestKey;

    if (!projectPath) {
      setContextEstimateMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core" || requestSegmentIds.length === 0) {
      setContextEstimateMessage("セグメントを選択してください");
      return;
    }

    if (requestSegmentIds.length > MAX_CONTEXT_ESTIMATE_SEGMENTS) {
      setContextEstimateMessage("翻訳量の目安は20件まで選択できます。範囲を分けてください");
      return;
    }

    if (!hasValidProviderContextBudget) {
      setContextEstimateMessage("コンテキスト上限は1以上の整数で入力してください");
      return;
    }

    const requestSeq = ++contextEstimateRequestSeqRef.current;
    latestContextEstimateRequestKeyRef.current = requestKey;
    setIsLoadingContextEstimate(true);
    setContextEstimateMessage("翻訳量の目安を計算中");

    try {
      const response = await estimateTranslationContext(coreConnection, {
        projectPath,
        segmentIds: requestSegmentIds,
        translationProfile,
        includeSurroundingSegments: true,
        surroundingBefore: 1,
        surroundingAfter: 1,
        includeCharacters: true,
        includeRelations: true,
        includeGlossary: true,
        includeUnconfirmedContext: false,
        tokenBudget: providerContextBudget
      });
      if (requestSeq !== contextEstimateRequestSeqRef.current || requestKey !== latestContextEstimateRequestKeyRef.current) {
        return;
      }
      setContextEstimate(response);
      setContextEstimateMessage("翻訳量の目安を計算しました。これは安全側の概算です");
    } catch (error) {
      if (requestSeq !== contextEstimateRequestSeqRef.current || requestKey !== latestContextEstimateRequestKeyRef.current) {
        return;
      }
      setContextEstimate(null);
      setContextEstimateMessage(
        language === "en"
          ? `${localizedErrorMessage(language, error, "翻訳量の目安を計算できませんでした")} You can recalculate.`
          : `${error instanceof Error ? error.message : "翻訳量の目安を計算できませんでした"}。再計算できます`
      );
    } finally {
      if (requestSeq === contextEstimateRequestSeqRef.current && requestKey === latestContextEstimateRequestKeyRef.current) {
        setIsLoadingContextEstimate(false);
      }
    }
  };

  const runTranslationRunPlanPreview = async () => {
    const projectPath = coreConnection.projectPath.trim();
    const target = runPlanTarget;

    if (!projectPath) {
      setRunPlanMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core" || !isProjectOpen) {
      setRunPlanMessage("プロジェクトデータ表示時のみ分割計画を作成できます");
      return;
    }

    if (!target) {
      setRunPlanMessage(
        runPlanTargetMode === "recovery" ? t("segments.recovery.title")
          : runPlanTargetMode === "untranslated"
          ? "未翻訳行を対象にできます"
          : runPlanTargetMode === "filtered"
          ? "現在のフィルターに一致する全件を対象にできます"
          : "チェックした行を選択してください"
      );
      return;
    }

    if (!hasValidRunPlanBatchSize) {
      setRunPlanMessage("batchSizeは1〜20の整数で入力してください");
      return;
    }

    if (!hasValidProviderContextBudget) {
      setRunPlanMessage("コンテキスト上限は1以上の整数で入力してください");
      return;
    }

    const requestSequence = ++runPlanRequestSequenceRef.current;
    const requestKey = runPlanRequestKey;
    const isCurrentRequest = () => requestSequence === runPlanRequestSequenceRef.current &&
      requestKey === latestRunPlanRequestKeyRef.current;
    setIsLoadingRunPlan(true);
    setRunPlanMessage("分割計画を作成中");

    try {
      const response = await previewTranslationRunPlan(coreConnection, {
        projectPath,
        target,
        batchSize: parsedRunPlanBatchSize,
        translationProfile,
        includeReviewed: runPlanIncludeReviewed,
        includeManualFixed: runPlanIncludeManualFixed,
        includeSurroundingSegments: true,
        surroundingBefore: 1,
        surroundingAfter: 1,
        includeCharacters: true,
        includeRelations: true,
        includeGlossary: true,
        includeUnconfirmedContext: false,
        contextBudget: providerContextBudget
      });
      if (!isCurrentRequest()) return;
      const plannedSegmentIds = segmentIdsFromRunPlan(response);
      if (runPlanTargetMode === "recovery" && plannedSegmentIds.length) {
        const eligible = await recovery.stillEligible(plannedSegmentIds);
        if (!isCurrentRequest()) return;
        if (!eligible) throw new Error(t("segments.recovery.changed"));
      }
      const visiblePlannedSegmentIds = plannedSegmentIds.filter((segmentId) => visibleSegmentIds.includes(segmentId));
      const hiddenPlannedCount = Math.max(0, plannedSegmentIds.length - visiblePlannedSegmentIds.length);
      const willChangeSelection = !sameSegmentIdSet(selectedVisibleSegmentIds, visiblePlannedSegmentIds);

      // Checked rows may normalize to the eligible visible subset returned by Core.
      const nextSelectionKey = runPlanTargetMode === "selected" || runPlanTargetMode === "range"
        ? visiblePlannedSegmentIds.join("|") : runPlanSelectionKey;
      acceptedRunPlanKeyRef.current = JSON.stringify([runPlanConditionsKey, nextSelectionKey]);
      setRunPlanPreview(response);
      setRunPlanExecuteSegmentIds(plannedSegmentIds);
      setTranslationRunResult(null);
      setRunRetry(null);
      setTranslationRunProgress(null);
      setTranslationRunMessage(
        response.runPlan.totalTargetSegments > 0
          ? "計画を確認してから翻訳を実行できます"
          : "対象になる行がないため翻訳は実行できません"
      );
      if (willChangeSelection) {
        setSelectedSegmentIds(new Set(visiblePlannedSegmentIds));
        setSelectionAnchorSegmentId(visiblePlannedSegmentIds[0] ?? null);
        setReorderMessage(visiblePlannedSegmentIds.length > 0 ? `${visiblePlannedSegmentIds.length}件選択中（表示中のみ）` : "並べ替え対象は未選択です");
      }
      setRunPlanMessage(
        hiddenPlannedCount > 0 ? "分割計画を作成しました。表示中の行だけチェックに反映しています。" : "分割計画を作成しました。"
      );
    } catch (error) {
      if (!isCurrentRequest()) return;
      setRunPlanPreview(null);
      acceptedRunPlanKeyRef.current = null;
      setRunPlanExecuteSegmentIds([]);
      setTranslationRunResult(null);
      setRunRetry(null);
      setTranslationRunProgress(null);
      setTranslationRunMessage("実行前に翻訳計画を作成してください");
      setRunPlanMessage(localizedErrorMessage(language, error, "分割計画を作成できませんでした"));
    } finally {
      if (isCurrentRequest()) setIsLoadingRunPlan(false);
    }
  };

  const executeCurrentTranslationRun = async (confirmedExternalOrigin?: string) => {
    if (acceptedRunPlanKeyRef.current !== runPlanRequestKey) {
      setTranslationRunMessage("翻訳条件が変更されています。翻訳計画を再作成してください。");
      return;
    }
    if (!runPlanPreview) {
      setTranslationRunMessage("先に翻訳計画を作成してください");
      return;
    }

    if (runPlanExecuteSegmentIds.length === 0) {
      setTranslationRunMessage("翻訳条件が変更されています。翻訳計画を再作成してください。");
      return;
    }

    if (runPlanPreview.runPlan.totalTargetSegments <= 0) {
      setTranslationRunMessage("対象になる行がありません");
      return;
    }

    await executeTranslationRunBatches(runPlanPreview.runPlan.batches, "execute", confirmedExternalOrigin);
  };

  const retryFailedTranslationRun = async (confirmedExternalOrigin?: string) => {
    const failedBatches = retryableBatches(translationRunResult);

    if (failedTranslationRunSegmentIds.length === 0 || failedBatches.length === 0) {
      setTranslationRunMessage("再実行できる失敗batchはありません");
      return;
    }

    if (isTranslationRunRetryStale || !runRetry || failedTranslationRunSegmentIds.some(id => !runRetry.failed.has(id))) {
      setTranslationRunMessage("翻訳条件が変更されています。翻訳計画を再作成してください。");
      return;
    }

    await executeTranslationRunBatches(failedBatches, "retry", confirmedExternalOrigin);
  };

  const executeTranslationRunBatches = async (
    batches: TranslationRunClientBatch[],
    action: TranslationRunAction,
    confirmedExternalOrigin?: string
  ) => {
    const projectPath = coreConnection.projectPath.trim();

    if (!projectPath) {
      setTranslationRunMessage("プロジェクトを開いてください");
      return;
    }

    if (display.dataSource !== "core" || !isProjectOpen) {
      setTranslationRunMessage("プロジェクトデータ表示時のみまとめて翻訳できます");
      return;
    }

    if (batches.length === 0 || batches.every((batch) => batch.segmentIds.length === 0)) {
      setTranslationRunMessage(action === "retry" ? "再実行できる失敗batchはありません" : "対象になる行がありません");
      return;
    }

    if (!hasValidRunPlanBatchSize) {
      setTranslationRunMessage("batchSizeは1〜20の整数で入力してください");
      return;
    }

    if (!hasValidProviderContextBudget) {
      setTranslationRunMessage("コンテキスト上限は1以上の整数で入力してください");
      return;
    }

    const trimmedBaseUrl = providerPreviewSettings.baseUrl.trim();
    const trimmedModel = providerPreviewSettings.model.trim();
    const temperature = Number(providerPreviewSettings.temperature);
    const timeoutMs = Number(providerPreviewSettings.timeoutMs);

    if (!trimmedBaseUrl) {
      setTranslationRunMessage("AI翻訳設定の接続先を入力してください");
      return;
    }

    if (!trimmedModel) {
      setTranslationRunMessage("AI翻訳設定のモデル名を入力してください");
      return;
    }

    if (!hasRuntimeProviderApiKey) {
      setTranslationRunMessage("AI翻訳設定のAPIキーを入力してください");
      return;
    }

    if (!Number.isFinite(temperature)) {
      setTranslationRunMessage("AI翻訳設定の温度は数値で入力してください");
      return;
    }

    if (!Number.isInteger(timeoutMs)) {
      setTranslationRunMessage("AI翻訳設定のタイムアウトは整数で入力してください");
      return;
    }

    if (translationRunRef.current && !translationRunRef.current.detached) {
      return;
    }

    const continuing = action === "retry" ? runRetry?.runId
      : runPlanTargetMode === "recovery" ? recovery.runId : undefined;
    if (action === "retry" && !continuing) return;
    if (!continuing && (!runPlanPreview?.revisions || !runPlanPreview.inputRevisions)) {
      setTranslationRunMessage(t("segments.recovery.changed"));
      return;
    }
    const runId = continuing ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const runProvider = translationProviderConfig(providerPreviewSettings, confirmedExternalOrigin);
    setRunEffort(requestedEffort);
    const run = { stopRequested: false, detached: false };
    translationRunRef.current = run;
    setIsExecutingTranslationRun(true);
    setIsTranslationRunStopRequested(false);
    if (action === "execute") {
      setTranslationRunResult(null);
      setRunRetry(null);
    }
    setTranslationRunMessage(action === "retry" ? "失敗分を再実行中" : "まとめて翻訳を実行中");

    const totalTargetSegments = batches.reduce((total, batch) => total + batch.segmentIds.length, 0);
    const completedBatchResults: CoreTranslationRunExecuteBatchResult[] = [];
    const qaRequest = ++qaExecutionSequenceRef.current;
    const intendedQaIds = batches.flatMap(batch => batch.segmentIds);
    const requestQaReports: CoreQaReport[] = [];
    const attemptedQaIds: string[] = [];
    setExecutionQa(combineExecutionQa(intendedQaIds, requestQaReports, attemptedQaIds, DEFAULT_QA_RULES, qaConfig));
    let aggregateProviderCalled = false;
    let aggregatePersisted = false;
    let progressPersisted = false;
    let rowRefreshFailed = false;
    let stoppedSummary: TranslationRunStopSummary | null = null;
    let configurationRejected = false;

    try {
      for (const [index, batch] of batches.entries()) {
        setTranslationRunProgress({
          action,
          currentBatchIndex: batch.batchIndex,
          currentBatchPosition: index + 1,
          totalBatches: batches.length,
          completedBatches: completedBatchResults.length,
          savedSegments: completedBatchResults.reduce((total, result) => total + result.savedSegmentIds.length, 0),
          failedBatches: completedBatchResults.filter((result) => result.status === "failed").length,
          providerCalled: aggregateProviderCalled,
          persisted: aggregatePersisted,
          displayOrderStart: batch.displayOrderStart,
          displayOrderEnd: batch.displayOrderEnd
        });
        setTranslationRunMessage(
          `${action === "retry" ? "失敗分を再実行中" : "実行中"}: ${index + 1} / ${batches.length} batch`
        );

        let batchResult: CoreTranslationRunExecuteBatchResult;
        attemptedQaIds.push(...batch.segmentIds);

        try {
          const response = await executeTranslationRun(coreConnection, {
            progress: {
              runId,
              ...(index === 0 && !continuing && {
                targets: runPlanPreview?.revisions, inputTargets: runPlanPreview?.inputRevisions
              })
            },
            qaConfig,
            projectPath,
            target: {
              type: "segmentIds",
              segmentIds: batch.segmentIds
            },
            batchSize: parsedRunPlanBatchSize,
            translationProfile,
            provider: runProvider,
            useContextPreview: true,
            includeReviewed: runPlanIncludeReviewed,
            includeManualFixed: runPlanIncludeManualFixed,
            includeSurroundingSegments: true,
            surroundingBefore: 1,
            surroundingAfter: 1,
            includeCharacters: true,
            includeRelations: true,
            includeGlossary: true,
            includeUnconfirmedContext: false,
            contextBudget: providerContextBudget,
            temperature,
            stopOnFirstError: false,
            splitOnFailure: false
          });

          aggregateProviderCalled = aggregateProviderCalled || response.trace.providerCalled;
          if (response.qa) requestQaReports.push(response.qa);
          aggregatePersisted = aggregatePersisted || response.trace.persisted;
          progressPersisted ||= response.trace.persistedRunMetadata;
          batchResult = normalizeTranslationRunBatchResult(response, batch);
        } catch (error) {
          batchResult = failedTranslationRunBatchResult(language, batch, error);
          // A rejected request supplies no confirmed per-row outcome. Even the
          // initial checkpoint might not exist, so don't submit later batches.
          run.stopRequested = true;
          if (runProvider.reasoningEffort && error instanceof CoreClientError && error.code === "validation_error") {
            configurationRejected = true;
          }
        }

        if (runProvider.reasoningEffort && batchResult.error?.code === "provider_request_failed" && /HTTP 4\d\d\b/.test(batchResult.error.message)) {
          batchResult = {
            ...batchResult,
            error: { ...batchResult.error, message: `${batchResult.error.message} ${t("apiSettings.effort.retryHint")}` }
          };
        }
        if (needsProgressCheck(batchResult)) run.stopRequested = true;
        completedBatchResults.push(batchResult);

        if (run.detached) {
          return;
        }

        const aggregateResponse = aggregateTranslationRunResponse({
          project: runPlanPreview?.project ?? translationRunResult?.project,
          batchResults: completedBatchResults,
          totalTargetSegments,
          totalBatches: batches.length,
          translationProfile,
          targetMode: runPlanPreview?.trace.targetMode ?? "segmentIds",
          providerCalled: aggregateProviderCalled,
          persisted: aggregatePersisted,
          persistedRunMetadata: progressPersisted
        });

        setTranslationRunResult(aggregateResponse);
        if (qaRequest === qaExecutionSequenceRef.current) setExecutionQa(combineExecutionQa(intendedQaIds, requestQaReports, attemptedQaIds, DEFAULT_QA_RULES, qaConfig));
        setTranslationRunProgress({
          action,
          currentBatchIndex: batch.batchIndex,
          currentBatchPosition: index + 1,
          totalBatches: batches.length,
          completedBatches: completedBatchResults.length,
          savedSegments: aggregateResponse.runSummary.savedSegments,
          failedBatches: aggregateResponse.runSummary.failedBatches,
          providerCalled: aggregateResponse.trace.providerCalled,
          persisted: aggregateResponse.trace.persisted,
          displayOrderStart: batch.displayOrderStart,
          displayOrderEnd: batch.displayOrderEnd
        });

        try {
          await onLoadCoreSegments(undefined, display.offset, coreSegmentFilters);
        } catch {
          rowRefreshFailed = true;
        }

        if (run.detached) {
          return;
        }

        if (run.stopRequested) {
          stoppedSummary = {
            completedBatches: completedBatchResults.length,
            totalBatches: batches.length,
            savedSegments: aggregateResponse.runSummary.savedSegments,
            failedSegments: aggregateResponse.runSummary.failedSegments,
            failedBatches: aggregateResponse.runSummary.failedBatches,
            rowRefreshFailed
          };
          break;
        }
      }

      const finalResponse = aggregateTranslationRunResponse({
        project: runPlanPreview?.project ?? translationRunResult?.project,
        batchResults: completedBatchResults,
        totalTargetSegments,
        totalBatches: batches.length,
        translationProfile,
        targetMode: runPlanPreview?.trace.targetMode ?? "segmentIds",
        providerCalled: aggregateProviderCalled,
        persisted: aggregatePersisted,
        persistedRunMetadata: progressPersisted
      });

      const didStop = Boolean(stoppedSummary);
      const finalTranslationRunMessage = completedBatchResults.some(needsProgressCheck)
        ? t("segments.recovery.checkProgress")
        : configurationRejected
        ? t("apiSettings.effort.rejected", { remaining: batches.length - completedBatchResults.length })
        : stoppedSummary
        ? translationRunStoppedSummary(language, stoppedSummary)
        : finalResponse.runSummary.failedBatches > 0
        ? translationRunFailureSummary(language, finalResponse.runSummary.savedSegments, finalResponse.runSummary.failedBatches, action, rowRefreshFailed)
        : translationRunSavedSummary(language, finalResponse.runSummary.savedSegments, rowRefreshFailed);

      setTranslationRunResult(finalResponse);
      const failed = new Map<string, RetryTarget>();
      for (const id of failedSegmentIdsFromTranslationRun(finalResponse)) {
        const previous = action === "retry" ? runRetry?.failed.get(id) : undefined;
        const inputRevision = previous?.inputRevision ?? runPlanPreview?.inputRevisions[id];
        if (inputRevision !== undefined) {
          failed.set(id, { inputRevision, displayOrder: previous?.displayOrder ?? rowNumberBySegmentId.get(id) });
        }
      }
      setRunRetry(failed.size ? { runId, settingsKey: translationRunSettingsKey, failed } : null);
      setProviderTranslationResult(null);
      setProviderTranslationBatchResult(null);
      setProviderTranslationBatchMessage(
        didStop
          ? "まとめて翻訳を停止しました。必要に応じて新しい翻訳計画を作成してください"
          : action === "retry"
          ? "失敗分を再実行しました。必要に応じて再プレビューできます"
          : "まとめて翻訳を実行しました。必要に応じて再プレビューできます"
      );
      setProviderBatchSaveMessage(
        didStop
          ? "完了したbatchの成功分はCore側で保存されました"
          : action === "retry"
          ? "再実行の成功分はCore側で保存されました"
          : "まとめて翻訳はCore側で保存されました"
      );
      setProviderTranslationMessage(didStop ? "まとめて翻訳を停止しました" : action === "retry" ? "失敗分を再実行しました" : "まとめて翻訳を実行しました");
      setProviderSaveMessage("翻訳結果は未保存です");
      setSavedProviderResultKey(null);
      setTranslationRunMessage(finalTranslationRunMessage);
      setRunPlanPreview(null);
      setRunPlanExecuteSegmentIds([]);
      setRunPlanMessage(
        didStop
          ? "停止しました。残りを実行する場合は翻訳計画を作成してください。"
          : action === "retry"
          ? "失敗分を再実行しました。新しい範囲を実行する場合は翻訳計画を作成してください。"
          : "翻訳を実行しました。再実行する場合は翻訳計画を作成してください。"
      );

      if (!rowRefreshFailed) {
        try {
          await onLoadCoreSegments(undefined, undefined, coreSegmentFilters);
        } catch {
          if (!run.detached) {
            setTranslationRunMessage(
              stoppedSummary
                ? translationRunStoppedSummary(language, { ...stoppedSummary, rowRefreshFailed: true })
                : finalResponse.runSummary.failedBatches > 0
                ? translationRunFailureSummary(language, finalResponse.runSummary.savedSegments, finalResponse.runSummary.failedBatches, "execute", true)
                : translationRunSavedSummary(language, finalResponse.runSummary.savedSegments, true)
            );
          }
        }
      }
    } finally {
      if (translationRunRef.current === run) {
        translationRunRef.current = null;
        if (!run.detached) {
          setIsExecutingTranslationRun(false);
          setIsTranslationRunStopRequested(false);
          setTranslationRunProgress(null);
        }
      }
    }
  };

  const requestTranslationRunStop = () => {
    const run = translationRunRef.current;
    if (!run || run.detached || run.stopRequested) {
      return;
    }

    run.stopRequested = true;
    setIsTranslationRunStopRequested(true);
    setTranslationRunMessage(t("segments.batch.stopRequestedMessage"));
  };

  const clearRunPlanForSegmentFilterChange = () => {
    setSelectedSegmentIds(new Set());
    setSelectionAnchorSegmentId(null);
    setRunPlanPreview(null);
    setRunPlanExecuteSegmentIds([]);
    setTranslationRunResult(null);
    setRunRetry(null);
    setTranslationRunProgress(null);
    setRunPlanMessage(t("segments.filter.planCleared"));
    setTranslationRunMessage(t("segments.filter.planCleared"));
  };

  const applySegmentFilterChange = async (overrides: Partial<SegmentFilterRequestState>) => {
    if (saveRequestInFlightRef.current) return;
    const filters = buildCoreSegmentListFilters({
      chapter: segmentChapterFilter,
      listener: segmentListenerFilter,
      scene: segmentSceneFilter,
      search: segmentTextSearch,
      speaker: segmentSpeakerFilter,
      status: segmentStatusFilter,
      type: segmentTypeFilter,
      format: segmentFormatFilter,
      ...overrides
    });

    clearRunPlanForSegmentFilterChange();
    await loadSegmentList(0, filters);
  };

  const applySegmentTextSearch = async () => {
    if (saveRequestInFlightRef.current) return;
    const nextSearch = segmentTextSearchInput.trim();
    setSegmentTextSearch(nextSearch);
    await applySegmentFilterChange({ search: nextSearch });
  };

  const clearSegmentTextSearch = async () => {
    if (saveRequestInFlightRef.current) return;
    if (!segmentTextSearchInput.trim() && !segmentTextSearch) {
      return;
    }

    setSegmentTextSearchInput("");
    setSegmentTextSearch("");
    await applySegmentFilterChange({ search: "" });
  };

  const loadSegmentPage = async (nextOffset: number) => {
    if (saveRequestInFlightRef.current) return;
    const boundedOffset = Math.max(0, nextOffset);
    clearRowSelection(false);
    await loadSegmentList(boundedOffset);
  };

  useLayoutEffect(() => {
    let message = "必要に応じて目安を計算してください。";
    if (estimateSegmentIds.length === 0) {
      message = "セグメントを選択してください";
    } else if (estimateSegmentIds.length > MAX_CONTEXT_ESTIMATE_SEGMENTS) {
      message = "翻訳量の目安は20件まで選択できます。範囲を分けてください";
    } else if (!hasValidProviderContextBudget) {
      message = "コンテキスト上限は1以上の整数で入力してください";
    } else if (display.dataSource !== "core" || !isProjectOpen) {
      message = "プロジェクトを開いてください";
    }
    invalidateContextEstimate(message);
  }, [
    contextEstimateRequestKey,
    display.dataSource,
    display.rows,
    estimateSegmentIds.length,
    hasValidProviderContextBudget,
    invalidateContextEstimate,
    isProjectOpen
  ]);

  useEffect(() => {
    if (detailTab !== "context" || !canPreviewContext) {
      return;
    }

    void loadContextPreview(false);
  }, [detailTab, canPreviewContext, selectedRow?.segmentId, coreConnection.projectPath]);

  // Keep permission scoped to this action, including its batches. A retry is a new action.
  const providerActions = {
    single: { enabled: canRunProviderTranslation, send: runProviderTranslationPreview },
    batch: { enabled: canRunProviderTranslationBatch, send: runProviderTranslationPreviewBatch },
    execute: { enabled: canExecuteTranslationRun, send: executeCurrentTranslationRun },
    retry: { enabled: canRetryFailedTranslationRun, send: retryFailedTranslationRun }
  };
  const hasUnsavedPreview = Boolean(providerTranslationBatchResult || (providerTranslationResult && !savedProviderResultKey));
  const requestTranslation = (action: ProviderAction, replace = false) => {
    if (saveRequestInFlightRef.current || providerBusy) return;
    if ((action === "execute" || action === "retry") && guardDraft()) return;
    if (!destination.origin || !providerActions[action].enabled) return;
    if (hasUnsavedPreview && !replace) {
      setReplacement({ action });
      return;
    }
    if (destination.external) {
      setPendingSend({ action, origin: destination.origin });
    } else {
      void providerActions[action].send();
    }
  };

  return (
    <>
      <ConfirmDialog
        open={discardEdit && Boolean(edit)}
        title={t("segments.detail.discard")}
        body={t("segments.detail.discardBody")}
        cancelLabel={t("segments.external.cancel")}
        confirmLabel={t("segments.detail.discard")}
        onCancel={() => setDiscardEdit(false)}
        onConfirm={() => {
          setDiscardEdit(false);
          setEdit(null);
          setSaveMessage("未保存");
        }}
      />
      <ConfirmDialog
        open={replacement !== null}
        title={t("segments.translation.replacePreview")}
        body={t("segments.translation.replaceBody")}
        cancelLabel={t("segments.external.cancel")}
        confirmLabel={t("segments.translation.discardPreview")}
        onCancel={() => setReplacement(null)}
        onConfirm={() => {
          setReplacement(null);
          if (!replacement || saveRequestInFlightRef.current) return;
          if ("profile" in replacement) {
            setProviderTranslationResult(null);
            setTranslationProfile(replacement.profile);
          } else {
            requestTranslation(replacement.action, true);
          }
        }}
      />
      <ConfirmDialog
        open={pendingSend !== null}
        title={t("segments.external.title")}
        body={t("segments.external.body", { origin: pendingSend?.origin ?? "" })}
        cancelLabel={t("segments.external.cancel")}
        confirmLabel={t("segments.external.send")}
        onCancel={() => setPendingSend(null)}
        onConfirm={() => {
          setPendingSend(null);
          if (!pendingSend || !destination.external || pendingSend.origin !== destination.origin) return;
          if (saveRequestInFlightRef.current || ((pendingSend.action === "execute" || pendingSend.action === "retry") && guardDraft())) return;
          const action = providerActions[pendingSend.action];
          if (action.enabled) void action.send(pendingSend.origin);
        }}
      />
      <ScreenHeader
        title={t("segments.title")}
        copy={t("segments.copy")}
        actions={
          <>
            <button disabled={isLoading || navigationLocked} onClick={loadCoreSegments} type="button">
              {t("segments.action.reload")}
            </button>
            <button
              className={shouldEmphasizeCharacterCandidates ? "primary-button" : undefined}
              disabled={!canLoadCharacterCandidates}
              onClick={loadCharacterCandidates}
              type="button"
            >
              {hasLoadedCharacterCandidates ? t("segments.action.reloadCharacters") : t("segments.action.loadCharacters")}
            </button>
            <button
              disabled={!canPreviewContext}
              onClick={() => {
                setDetailTab("context");
                void loadContextPreview(true);
              }}
              type="button"
            >
              {isLoadingPreview ? t("segments.action.contextLoading") : t("segments.action.contextCheck")}
            </button>
          </>
        }
      />
      <ContextSummaryPanel dataSource={display.dataSource} selectedRow={selectedRow} />
      {destination.error && providerPreviewSettings.baseUrl.trim() ? (
        <p className="muted small" role="alert">{t(destination.error)}</p>
      ) : null}
      <div className="core-read-bar">
        <span className={`connection-pill connection-${display.dataSource === "core" ? "connected" : "unchecked"}`}>
          {t("segments.displayData")}: {display.dataSource === "core" ? t("segments.display.project") : t("segments.display.sample")}
        </span>
        <span className="muted small">{localizedSegmentMessage(language, display.loadMessage)}</span>
        <span className="muted small">{localizedSegmentMessage(language, characterCandidateMessage)}</span>
        <span className="muted small">{t("segments.autoLoadHelp")}</span>
      </div>
      <div className="filter-bar">
        <span className="muted small">{t("segments.filter.projectWideHelp")}</span>
        <label>
          {t("segments.filter.chapter")}
          <select
            disabled={navigationLocked}
            onChange={(event) => {
              const value = event.target.value as SegmentValueFilter;
              setSegmentChapterFilter(value);
              void applySegmentFilterChange({ chapter: value });
            }}
            value={segmentChapterFilter}
          >
            {segmentFilterOptions.chapter.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.scene")}
          <select
            disabled={navigationLocked}
            onChange={(event) => {
              const value = event.target.value as SegmentValueFilter;
              setSegmentSceneFilter(value);
              void applySegmentFilterChange({ scene: value });
            }}
            value={segmentSceneFilter}
          >
            {segmentFilterOptions.scene.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.speaker")}
          <select
            disabled={navigationLocked}
            onChange={(event) => {
              const value = event.target.value as SegmentValueFilter;
              setSegmentSpeakerFilter(value);
              void applySegmentFilterChange({ speaker: value });
            }}
            value={segmentSpeakerFilter}
          >
            {segmentFilterOptions.speaker.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.listener")}
          <select
            disabled={navigationLocked}
            onChange={(event) => {
              const value = event.target.value as SegmentValueFilter;
              setSegmentListenerFilter(value);
              void applySegmentFilterChange({ listener: value });
            }}
            value={segmentListenerFilter}
          >
            {segmentFilterOptions.listener.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.status")}
          <select
            disabled={navigationLocked}
            value={segmentStatusFilter}
            onChange={(event) => {
              const value = event.target.value as SegmentStatusFilter;
              setSegmentStatusFilter(value);
              void applySegmentFilterChange({ status: value });
            }}
          >
            <option value="all">{t("segments.filter.all")}</option>
            <option value="untranslated">{t("segments.status.untranslated")}</option>
            <option value="machine_translated">{t("segments.status.machineTranslated")}</option>
            <option value="needs_review">{t("segments.status.needsReview")}</option>
            <option value="reviewed">{t("segments.status.reviewed")}</option>
            <option value="manual_fixed">{t("segments.status.manualFixed")}</option>
            <option value="error">{t("segments.status.error")}</option>
          </select>
        </label>
        <label>
          {t("segments.filter.segmentType")}
          <select
            disabled={navigationLocked}
            onChange={(event) => {
              const value = event.target.value as SegmentTypeFilter;
              setSegmentTypeFilter(value);
              void applySegmentFilterChange({ type: value });
            }}
            value={segmentTypeFilter}
          >
            <option value={SEGMENT_FILTER_ALL}>{t("segments.filter.all")}</option>
            {SEGMENT_TYPE_FILTER_OPTIONS.map((option) => (
              <option key={option} value={option}>{segmentTypeLabel(t, option)}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.format")}
          <select
            disabled={navigationLocked}
            onChange={(event) => {
              const value = event.target.value as SegmentFormatFilter;
              setSegmentFormatFilter(value);
              void applySegmentFilterChange({ format: value });
            }}
            value={segmentFormatFilter}
          >
            <option value={SEGMENT_FILTER_ALL}>{t("segments.filter.all")}</option>
            {SEGMENT_FORMAT_FILTER_OPTIONS.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
        <label className="segment-search-filter">
          {t("segments.filter.textSearch")}
          <input
            disabled={navigationLocked}
            maxLength={200}
            onChange={(event) => setSegmentTextSearchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void applySegmentTextSearch();
              }
            }}
            placeholder={t("segments.filter.textSearchPlaceholder")}
            value={segmentTextSearchInput}
          />
        </label>
        <button
          className="compact-secondary-button"
          disabled={navigationLocked}
          onClick={() => void applySegmentTextSearch()}
          type="button"
        >
          {t("segments.filter.applySearch")}
        </button>
        {segmentTextSearchInput.trim() || segmentTextSearch ? (
          <button
            aria-label={t("segments.filter.clearSearchLabel")}
            className="compact-secondary-button"
            disabled={navigationLocked}
            onClick={() => void clearSegmentTextSearch()}
            type="button"
          >
            {t("segments.filter.clearSearch")}
          </button>
        ) : null}
        <div className="segment-columns-control">
          <button
            aria-expanded={isColumnPopoverOpen}
            onClick={() => setIsColumnPopoverOpen((current) => !current)}
            type="button"
          >
            {t("segments.columns.button")}
          </button>
          {isColumnPopoverOpen ? (
            <div className="segment-columns-popover" role="group" aria-label={t("segments.columns.title")}>
              <div className="segment-columns-popover-header">
                <strong>{t("segments.columns.title")}</strong>
                <button className="compact-secondary-button" onClick={resetVisibleColumns} type="button">
                  {t("segments.columns.reset")}
                </button>
              </div>
              <div className="segment-columns-list">
                {SEGMENT_TABLE_COLUMN_KEYS.map((column) => {
                  const isRequired = isRequiredSegmentTableColumn(column);

                  return (
                    <label className="segment-column-option" key={column}>
                      <input
                        checked={Boolean(visibleSegmentColumns[column])}
                        disabled={isRequired}
                        onChange={() => toggleVisibleColumn(column)}
                        type="checkbox"
                      />
                      <span>{segmentColumnLabel(t, column)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="layout-grid grid-2">
        <Panel
          title={t("segments.list.title")}
          meta={
            <span className="muted small">
              {display.dataSource === "core" && display.total > 0
                ? `${t("segments.list.pageRange", { start: segmentPageStart, end: segmentPageEnd, total: display.total })} / `
                : ""}
              {hasProjectWideSegmentFilters
                ? t("segments.list.projectFilterCount", { filtered: display.total, total: display.projectTotal })
                : t("segments.list.count", { count: tableRows.length })}
              {activeSegmentFilterSummary
                ? ` / ${t("segments.list.activeFilters", { filters: activeSegmentFilterSummary })}`
                : ""}
            </span>
          }
        >
          {display.dataSource === "core" && display.total > display.limit ? (
            <div className="pagination-toolbar">
              <span className="muted small">
                {t("segments.list.pageRange", { start: segmentPageStart, end: segmentPageEnd, total: display.total })}
              </span>
              <button
                className="pagination-button"
                disabled={!canGoPreviousSegmentPage}
                onClick={() => void loadSegmentPage(display.offset - display.limit)}
                type="button"
              >
                {t("shared.pagination.previous")}
              </button>
              <button
                className="pagination-button"
                disabled={!canGoNextSegmentPage}
                onClick={() => void loadSegmentPage(display.offset + display.limit)}
                type="button"
              >
                {t("shared.pagination.next")}
              </button>
              <span className="muted small">{t("segments.list.pageSelectionHelp")}</span>
            </div>
          ) : null}
          {selectedVisibleSegmentIds.length > 0 ? (
            <div className="selection-toolbar">
              <span className="selection-count">{t("segments.selection.visibleCount", { count: selectedVisibleSegmentIds.length })}</span>
              <button disabled={selectionDisabled} onClick={() => clearRowSelection(true)} type="button">
                {t("segments.selection.clear")}
              </button>
              <button disabled={!canMoveSelectionUp} onClick={() => void moveSelectedRows("move_up")} type="button">
                {t("segments.selection.moveUp")}
              </button>
              <button disabled={!canMoveSelectionDown} onClick={() => void moveSelectedRows("move_down")} type="button">
                {t("segments.selection.moveDown")}
              </button>
              <span className="muted small">{t("segments.selection.shiftRange")}</span>
              <span className="muted small">{localizedSegmentMessage(language, reorderMessage)}</span>
            </div>
          ) : null}
          <SegmentTable
            enableSelection
            onSelectRow={isSaving ? undefined : selectRow}
            onToggleAllVisibleRows={toggleAllVisibleRows}
            onToggleRowSelection={toggleRowSelection}
            rows={tableRows}
            selectedNo={display.selectedNo}
            selectedRowId={display.selectedRowId}
            selectedSegmentIds={selectedSegmentIds}
            selectionDisabled={selectionDisabled}
            tableWrapClassName="segment-workspace-table-wrap"
            visibleColumns={visibleSegmentColumns}
            visibleRowsSelected={visibleRowsSelected}
          />
        </Panel>
        <Panel title={t("segments.panel.selected")}>
          <div className="segment-detail-tabs-pane">
            <ProviderPreviewPanel
              canRunProviderTranslation={canRunProviderTranslation}
              canRunProviderTranslationBatch={canRunProviderTranslationBatch}
              canSaveProviderTranslationBatch={canSaveProviderTranslationBatch}
              canRunContextEstimate={canRunContextEstimate}
              contextEstimate={contextEstimate}
              contextEstimateMessage={localizedSegmentMessage(language, contextEstimateMessage)}
              currentProjectPath={coreConnection.projectPath.trim()}
              estimateSegmentCount={estimateSegmentIds.length}
              requestedEffort={requestedEffort}
              previewEffort={providerTranslationResult || providerTranslationBatchResult ? previewEffort : null}
              runEffort={translationRunResult || isExecutingTranslationRun ? runEffort : null}
              estimateTokenBudget={providerPreviewSettings.contextBudget}
              isLoadingContextEstimate={isLoadingContextEstimate}
              isLoadingProviderTranslation={isLoadingProviderTranslation}
              isLoadingProviderTranslationBatch={isLoadingProviderTranslationBatch}
              isSavingProviderTranslationBatch={isSavingProviderTranslationBatch}
              isSavingProviderTranslation={isSavingProviderTranslation}
              latestProviderUsage={latestProviderUsage}
              providerBatchMessage={providerTranslationBatchResult ? providerTranslationBatchMessage : providerSettingsIssue ?? providerTranslationBatchMessage}
              providerBatchOrderSummary={providerBatchOrderSummary}
              providerBatchPreview={providerTranslationBatchResult}
              providerBatchSaveMessage={providerBatchSaveMessage}
              providerMessage={selectedRow?.segmentId && providerSettingsIssue ? providerSettingsIssue : providerTranslationMessage}
              providerPreview={providerTranslationResult}
              providerSaveMessage={providerSaveMessage}
              savedProviderResultKey={savedProviderResultKey}
              selectedBatchCount={selectedVisibleSegmentIds.length}
              selectedBatchMatchesPreview={selectedBatchMatchesPreview}
              selectedSegmentId={selectedRow?.segmentId ?? null}
              canExecuteTranslationRun={canExecuteTranslationRun}
              canRetryFailedTranslationRun={canRetryFailedTranslationRun}
              failedTranslationRunSegmentCount={failedTranslationRunSegmentIds.length}
              isTranslationRunRetryStale={isTranslationRunRetryStale}
              runPlanBatchSize={runPlanBatchSize}
              runPlanIncludeManualFixed={runPlanIncludeManualFixed}
              runPlanIncludeReviewed={runPlanIncludeReviewed}
              runPlanMessage={localizedSegmentMessage(language, runPlanMessage)}
              runPlanPreview={runPlanPreview}
              recoveryPanel={recovery.panel}
              runPlanTargetMode={runPlanTargetMode}
              canPreviewRunPlan={canPreviewRunPlan}
              isExecutingTranslationRun={isExecutingTranslationRun}
              isLoadingRunPlan={isLoadingRunPlan}
              translationRunMessage={localizedSegmentMessage(language, translationRunMessage)}
              translationRunProgress={translationRunProgress}
              translationRunResult={translationRunResult}
              isTranslationRunStopRequested={isTranslationRunStopRequested}
              translationProfile={translationProfile}
              onExecuteTranslationRun={() => requestTranslation("execute")}
              onRetryFailedTranslationRun={() => requestTranslation("retry")}
              onRequestTranslationRunStop={requestTranslationRunStop}
              onRunContextEstimate={() => void runContextEstimate()}
              onRunPlanBatchSizeChange={setRunPlanBatchSize}
              onRunPlanIncludeManualFixedChange={setRunPlanIncludeManualFixed}
              onRunPlanIncludeReviewedChange={setRunPlanIncludeReviewed}
              onRunPlanTargetModeChange={(mode) => {
                setRunPlanTargetMode(mode);
                if (mode === "errors" || mode === "recovery") {
                  setRunPlanIncludeReviewed(false);
                  setRunPlanIncludeManualFixed(false);
                }
              }}
              onRunPlanPreview={() => void runTranslationRunPlanPreview()}
              onTranslationProfileChange={profile => {
                if (saveRequestInFlightRef.current) return;
                if (hasUnsavedPreview) setReplacement({ profile });
                else setTranslationProfile(profile);
              }}
              onRunProviderTranslationBatch={() => requestTranslation("batch")}
              onRunProviderTranslation={() => requestTranslation("single")}
              onDiscardProviderTranslationBatch={discardProviderTranslationBatchPreview}
              onSaveProviderTranslationBatch={() => void saveProviderTranslationBatchResult()}
              onSaveProviderTranslation={() => void saveProviderTranslationResult()}
            />
            {edit && (
              <div className="inline-toolbar" role="status">
                <span className="connection-unchecked small">{t("segments.detail.draftGuard", { no: edit.base.no })}</span>
                {detailTab !== "edit" && (
                  <button type="button" onClick={guardDraft}>{t("segments.detail.backToEdit")}</button>
                )}
              </div>
            )}
            <DetailTabs activeTab={detailTab} onChange={setDetailTab} />
            <SegmentDetailPane
              activeSection={detailTab}
              detail={selectedDetail}
              metadataEditor={{
                enabled: display.dataSource === "core" && Boolean(selectedRow?.segmentId) && isProjectOpen &&
                  !isLoading && !isReordering && !isExecutingTranslationRun && !isSavingProviderTranslation && !isSavingProviderTranslationBatch,
                segmentId: selectedRow?.segmentId,
                draft: editingRow?.draft ?? metadataDraft(selectedRow),
                dirty: Boolean(editingRow),
                onChange: changeDraft,
                onDiscard: () => setDiscardEdit(true),
                importedSourceText: selectedRow?.importedSource ?? selectedRow?.source ?? "",
                hasSourceCorrection: Boolean(selectedRow?.hasSourceCorrection),
                characterOptions,
                isSaving: savingMetadata,
                message: localizedSegmentMessage(language, saveMessage),
                onSave: saveSelectedSegment,
                onClearSourceCorrection: clearSelectedSourceCorrection
              }}
            />
            {detailTab === "context" ? (
              <ContextPreviewPanel
                canRun={canPreviewContext}
                canRunMockTranslation={canRunMockTranslation}
                isLoadingPreview={isLoadingPreview}
                isLoadingMockTranslation={isLoadingMockTranslation}
                message={localizedSegmentMessage(language, contextPreviewMessage)}
                mockTranslationMessage={localizedSegmentMessage(language, mockTranslationMessage)}
                mockTranslationPreview={mockTranslationPreview}
                providerPreview={providerTranslationResult}
                selectedSegmentId={selectedRow?.segmentId ?? null}
                onRun={() => void loadContextPreview(true)}
                onRunMockTranslation={() => void runMockTranslationPreview()}
                preview={contextPreview}
              />
            ) : null}
          </div>
        </Panel>
      </div>
      <TranslationQaPanel
        connection={coreConnection} projectPath={currentProjectPath}
        enabled={isProjectOpen && display.dataSource === "core"}
        busy={isSaving || isLoading || isReordering || isExecutingTranslationRun || isLoadingProviderTranslation || isLoadingProviderTranslationBatch || isSavingProviderTranslation || isSavingProviderTranslationBatch}
        selectedIds={selectedVisibleSegmentIds} rowsRevision={display.rows} revision={qaRevision}
        configuration={qaConfig} onConfigurationChange={setQaConfig} execution={executionQa}
      />
    </>
  );
}

function DetailTabs({
  activeTab,
  onChange
}: {
  activeTab: SegmentDetailTab;
  onChange: (tab: SegmentDetailTab) => void;
}) {
  const { language, t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const tabs: Array<{ id: SegmentDetailTab; label: string }> = [
    { id: "read", label: t("segments.tab.read") },
    { id: "edit", label: t("segments.tab.edit") },
    { id: "context", label: t("segments.tab.context") }
  ];

  return (
    <div className="detail-tabs" role="tablist" aria-label={t("segments.tab.aria")}>
      {tabs.map((tab) => (
        <button
          aria-selected={activeTab === tab.id}
          className={`detail-tab ${activeTab === tab.id ? "active" : ""}`}
          key={tab.id}
          onClick={() => onChange(tab.id)}
          role="tab"
          type="button"
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function ProviderPreviewPanel({
  canRunProviderTranslation,
  canRunProviderTranslationBatch,
  canSaveProviderTranslationBatch,
  canRunContextEstimate,
  contextEstimate,
  contextEstimateMessage,
  currentProjectPath,
  estimateSegmentCount,
  estimateTokenBudget,
  requestedEffort,
  previewEffort,
  runEffort,
  isLoadingContextEstimate,
  isLoadingProviderTranslation,
  isLoadingProviderTranslationBatch,
  isSavingProviderTranslationBatch,
  isSavingProviderTranslation,
  latestProviderUsage,
  providerBatchMessage,
  providerBatchOrderSummary,
  providerBatchPreview,
  providerBatchSaveMessage,
  providerMessage,
  providerPreview,
  providerSaveMessage,
  savedProviderResultKey,
  selectedBatchCount,
  selectedBatchMatchesPreview,
  selectedSegmentId,
  canExecuteTranslationRun,
  canRetryFailedTranslationRun,
  failedTranslationRunSegmentCount,
  isTranslationRunRetryStale,
  runPlanBatchSize,
  runPlanIncludeManualFixed,
  runPlanIncludeReviewed,
  runPlanMessage,
  runPlanPreview,
  recoveryPanel,
  runPlanTargetMode,
  canPreviewRunPlan,
  isExecutingTranslationRun,
  isLoadingRunPlan,
  translationRunMessage,
  translationRunProgress,
  translationRunResult,
  isTranslationRunStopRequested,
  translationProfile,
  onDiscardProviderTranslationBatch,
  onExecuteTranslationRun,
  onRetryFailedTranslationRun,
  onRequestTranslationRunStop,
  onRunPlanBatchSizeChange,
  onRunPlanIncludeManualFixedChange,
  onRunPlanIncludeReviewedChange,
  onRunPlanTargetModeChange,
  onRunPlanPreview,
  onRunContextEstimate,
  onRunProviderTranslationBatch,
  onRunProviderTranslation,
  onTranslationProfileChange,
  onSaveProviderTranslationBatch,
  onSaveProviderTranslation
}: {
  canRunProviderTranslation: boolean;
  canRunProviderTranslationBatch: boolean;
  canSaveProviderTranslationBatch: boolean;
  canRunContextEstimate: boolean;
  contextEstimate: CoreTranslationContextEstimateResponse | null;
  contextEstimateMessage: string;
  currentProjectPath: string;
  estimateSegmentCount: number;
  estimateTokenBudget: string;
  requestedEffort: string | null;
  previewEffort: string | null;
  runEffort: string | null;
  isLoadingContextEstimate: boolean;
  isLoadingProviderTranslation: boolean;
  isLoadingProviderTranslationBatch: boolean;
  isSavingProviderTranslationBatch: boolean;
  isSavingProviderTranslation: boolean;
  latestProviderUsage: CoreProviderTranslationUsage | null;
  providerBatchMessage: string;
  providerBatchOrderSummary: string;
  providerBatchPreview: BatchPreview | null;
  providerBatchSaveMessage: string;
  providerMessage: string;
  providerPreview: CoreProviderTranslationResponse | null;
  providerSaveMessage: string;
  savedProviderResultKey: string | null;
  selectedBatchCount: number;
  selectedBatchMatchesPreview: boolean;
  selectedSegmentId: string | null;
  canExecuteTranslationRun: boolean;
  canRetryFailedTranslationRun: boolean;
  failedTranslationRunSegmentCount: number;
  isTranslationRunRetryStale: boolean;
  runPlanBatchSize: string;
  runPlanIncludeManualFixed: boolean;
  runPlanIncludeReviewed: boolean;
  runPlanMessage: string;
  runPlanPreview: CoreTranslationRunPlanPreviewResponse | null;
  recoveryPanel: ReactNode;
  runPlanTargetMode: RunPlanTargetMode;
  canPreviewRunPlan: boolean;
  isExecutingTranslationRun: boolean;
  isLoadingRunPlan: boolean;
  translationRunMessage: string;
  translationRunProgress: TranslationRunProgress | null;
  translationRunResult: CoreTranslationRunExecuteResponse | null;
  isTranslationRunStopRequested: boolean;
  translationProfile: CoreTranslationProfile;
  onDiscardProviderTranslationBatch: () => void;
  onExecuteTranslationRun: () => void;
  onRetryFailedTranslationRun: () => void;
  onRequestTranslationRunStop: () => void;
  onRunPlanBatchSizeChange: (value: string) => void;
  onRunPlanIncludeManualFixedChange: (value: boolean) => void;
  onRunPlanIncludeReviewedChange: (value: boolean) => void;
  onRunPlanTargetModeChange: (value: RunPlanTargetMode) => void;
  onRunPlanPreview: () => void;
  onRunContextEstimate: () => void;
  onRunProviderTranslationBatch: () => void;
  onRunProviderTranslation: () => void;
  onTranslationProfileChange: (profile: CoreTranslationProfile) => void;
  onSaveProviderTranslationBatch: () => void;
  onSaveProviderTranslation: () => void;
}) {
  const { language, t } = useI18n();
  const [activeTranslationTab, setActiveTranslationTab] = useState<TranslationPaneTab>("normal");
  const hasBatchSelection = selectedBatchCount >= 2;
  const isBatchTooLarge = selectedBatchCount > MAX_BATCH_PROVIDER_SEGMENTS;
  const statusMessage = localizedSegmentMessage(
    language,
    hasBatchSelection || providerBatchPreview ? providerBatchMessage : providerMessage
  );
  const statusReady = Boolean(providerPreview || providerBatchPreview);
  const batchRunStatus = providerBatchRunStatus({
    isLoadingContextEstimate,
    isLoadingProviderTranslationBatch,
    isSavingProviderTranslationBatch,
    providerBatchMessage,
    providerBatchPreview,
    providerBatchSaveMessage
  });

  return (
    <section className="preview-workspace-section preview-workspace-section-provider">
      <div className="metadata-editor-head">
        <strong>{t("segments.translation.title")}</strong>
      </div>
      <div className="translation-subtabs" role="tablist" aria-label={t("segments.translation.switchAria")}>
        <button
          aria-selected={activeTranslationTab === "normal"}
          className={`translation-subtab ${activeTranslationTab === "normal" ? "active" : ""}`}
          onClick={() => setActiveTranslationTab("normal")}
          role="tab"
          type="button"
        >
          {t("segments.translation.normal")}
        </button>
        <button
          aria-selected={activeTranslationTab === "batchPlan"}
          className={`translation-subtab ${activeTranslationTab === "batchPlan" ? "active" : ""}`}
          onClick={() => setActiveTranslationTab("batchPlan")}
          role="tab"
          type="button"
        >
          {t("segments.translation.batch")}
        </button>
      </div>

      {requestedEffort ? (
        <p className="muted small">
          {t("apiSettings.effort.requested", { effort: requestedEffort === "default" ? t("apiSettings.effort.default") : requestedEffort })}
        </p>
      ) : null}
      {activeTranslationTab === "normal" ? (
        <div className="translation-subtab-panel" role="tabpanel">
          <div className="translation-action-head">
            <p className="muted small">
              {hasBatchSelection
                ? t("segments.translation.batchHelp", { count: selectedBatchCount })
                : t("segments.translation.singleHelp")}
            </p>
            <div className="button-row">
              {hasBatchSelection ? (
                <button
                  className="primary-button"
                  disabled={!canRunProviderTranslationBatch}
                  onClick={onRunProviderTranslationBatch}
                  type="button"
                >
                  {isLoadingProviderTranslationBatch ? t("segments.translation.runningBatchPreview") : t("segments.translation.runBatchPreview")}
                </button>
              ) : (
                <button
                  className="primary-button"
                  disabled={!canRunProviderTranslation}
                  onClick={onRunProviderTranslation}
                  type="button"
                >
                  {isLoadingProviderTranslation ? t("segments.translation.runningPreview") : t("segments.translation.runPreview")}
                </button>
              )}
              {hasBatchSelection ? (
                <button disabled={!canRunProviderTranslation} onClick={onRunProviderTranslation} type="button">
                  {t("segments.translation.previewCurrent")}
                </button>
              ) : null}
            </div>
          </div>
          <div className="translation-profile-row">
            <label className="compact-field">
              {t("segments.translation.target")}
              <select
                className="compact-select"
                value={translationProfile}
                onChange={(event) => onTranslationProfileChange(event.target.value as CoreTranslationProfile)}
              >
                {TRANSLATION_PROFILE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {translationProfileLabelI18n(t, option.value)}
                  </option>
                ))}
              </select>
            </label>
            <span className="translation-profile-helper muted small">
              {t("segments.translation.profileApplies", { description: translationProfileDescriptionI18n(t, translationProfile) })}
            </span>
          </div>
          {isBatchTooLarge ? (
            <div className="context-preview-warning context-preview-warning-subtle">
              <strong>{t("segments.translation.tooManySelected")}</strong>
              <span>{t("segments.translation.batchLimitHelp")}</span>
            </div>
          ) : null}
          <ContextEstimatePanel
            canRun={canRunContextEstimate}
            estimate={contextEstimate}
            latestProviderUsage={latestProviderUsage}
            tokenBudget={estimateTokenBudget}
            isLoading={isLoadingContextEstimate}
            message={contextEstimateMessage}
            selectedCount={estimateSegmentCount}
            onRun={onRunContextEstimate}
          />
          <div className="context-preview-status">
            <span className={`preview-status-pill ${statusReady ? "preview-status-ready" : ""}`}>{statusMessage}</span>
            {batchRunStatus ? (
              <span className={`preview-status-pill ${batchRunStatus.className}`}>
                {localizedSegmentMessage(language, batchRunStatus.label)}
              </span>
            ) : null}
            {hasBatchSelection ? <span className="muted small">{t("segments.translation.checkedCount", { count: selectedBatchCount })}</span> : null}
          </div>
          {previewEffort ? (
            <span className="muted small">{t("apiSettings.effort.result", { effort: previewEffort === "default" ? t("apiSettings.effort.default") : previewEffort })}</span>
          ) : null}
          {providerBatchPreview ? (
            <ProviderBatchResultPanel
              canSave={canSaveProviderTranslationBatch}
              isSaving={isSavingProviderTranslationBatch}
              orderSummary={providerBatchOrderSummary}
              response={providerBatchPreview}
              saveMessage={providerBatchSaveMessage}
              selectedBatchMatchesPreview={selectedBatchMatchesPreview}
              onDiscard={onDiscardProviderTranslationBatch}
              onSave={onSaveProviderTranslationBatch}
            />
          ) : providerPreview ? (
            <ProviderPrimaryResultCard
              currentProjectPath={currentProjectPath}
              isSaving={isSavingProviderTranslation}
              response={providerPreview}
              saveMessage={providerSaveMessage}
              savedResultKey={savedProviderResultKey}
              selectedSegmentId={selectedSegmentId}
              onSave={onSaveProviderTranslation}
            />
          ) : (
            <PreviewEmptyState message={t("segments.translation.resultPlaceholder")} />
          )}
        </div>
      ) : (
        <div className="translation-subtab-panel" role="tabpanel">
          <TranslationRunPlanPanel
            batchSize={runPlanBatchSize}
            canRun={canPreviewRunPlan}
            canExecute={canExecuteTranslationRun}
            canRetryFailed={canRetryFailedTranslationRun}
            failedSegmentCount={failedTranslationRunSegmentCount}
            includeManualFixed={runPlanIncludeManualFixed}
            includeReviewed={runPlanIncludeReviewed}
            isExecuting={isExecutingTranslationRun}
            isRetryStale={isTranslationRunRetryStale}
            isLoading={isLoadingRunPlan}
            message={runPlanMessage}
            preview={runPlanPreview}
            selectedCount={selectedBatchCount}
            recoveryPanel={recoveryPanel}
            targetMode={runPlanTargetMode}
            translationRunMessage={runEffort
              ? `${translationRunMessage} · ${t("apiSettings.effort.result", { effort: runEffort === "default" ? t("apiSettings.effort.default") : runEffort })}`
              : translationRunMessage}
            translationRunProgress={translationRunProgress}
            translationRunResult={translationRunResult}
            isStopRequested={isTranslationRunStopRequested}
            translationProfile={translationProfile}
            onBatchSizeChange={onRunPlanBatchSizeChange}
            onExecute={onExecuteTranslationRun}
            onRetryFailed={onRetryFailedTranslationRun}
            onIncludeManualFixedChange={onRunPlanIncludeManualFixedChange}
            onIncludeReviewedChange={onRunPlanIncludeReviewedChange}
            onRun={onRunPlanPreview}
            onRequestStop={onRequestTranslationRunStop}
            onTargetModeChange={onRunPlanTargetModeChange}
          />
        </div>
      )}
    </section>
  );
}

function ContextEstimatePanel({
  canRun,
  estimate,
  latestProviderUsage,
  tokenBudget,
  isLoading,
  message,
  selectedCount,
  onRun
}: {
  canRun: boolean;
  estimate: CoreTranslationContextEstimateResponse | null;
  latestProviderUsage: CoreProviderTranslationUsage | null;
  tokenBudget: string;
  isLoading: boolean;
  message: string;
  selectedCount: number;
  onRun: () => void;
}) {
  const { language, t } = useI18n();
  const status = estimate?.estimate.status ?? null;
  const parsedTokenBudget = Number(tokenBudget);
  const isTokenBudgetInvalid =
    !tokenBudget.trim() || !Number.isInteger(parsedTokenBudget) || parsedTokenBudget <= 0 || parsedTokenBudget > 1_000_000;
  const displayMessage =
    isTokenBudgetInvalid
      ? t("segments.estimate.invalidBudget")
      : selectedCount > MAX_CONTEXT_ESTIMATE_SEGMENTS
      ? t("segments.estimate.tooMany")
      : message;
  const providerPromptUsageRatio =
    estimate && latestProviderUsage?.promptTokens && estimate.estimate.totalEstimatedTokens > 0
      ? latestProviderUsage.promptTokens / estimate.estimate.totalEstimatedTokens
      : null;
  const providerTotalUsageRatio =
    estimate && latestProviderUsage?.totalTokens && estimate.estimate.totalEstimatedTokens > 0
      ? latestProviderUsage.totalTokens / estimate.estimate.totalEstimatedTokens
      : null;
  const isContextOverflowRisk =
    estimate?.estimate.status === "warning" ||
    estimate?.estimate.status === "too_large" ||
    Boolean(latestProviderUsage?.promptTokens && !isTokenBudgetInvalid && latestProviderUsage.promptTokens >= parsedTokenBudget) ||
    Boolean(latestProviderUsage?.totalTokens && !isTokenBudgetInvalid && latestProviderUsage.totalTokens >= parsedTokenBudget);

  return (
    <div className="context-estimate-panel">
      <div className="context-estimate-head">
        <div>
          <strong>{t("segments.estimate.title")}</strong>
          <p className="muted small">{t("segments.estimate.copy")}</p>
        </div>
        <button className="compact-secondary-button" disabled={!canRun} onClick={onRun} type="button">
          {isLoading ? t("segments.estimate.calculating") : estimate ? t("segments.estimate.recalculate") : t("segments.estimate.calculate")}
        </button>
      </div>
      <div className="context-preview-status">
        <span className={`preview-status-pill ${estimate ? estimateStatusClass(estimate.estimate.status) : ""}`}>
          {displayMessage}
        </span>
        <span className="muted small">
          {t("segments.estimate.target", { value: selectedCount > 0 ? t("common.count", { count: selectedCount }) : t("segments.estimate.unselected") })}
        </span>
        <span className="muted small">
          {t("segments.estimate.budget", { value: tokenBudget.trim() ? `${tokenBudget.trim()} tokens` : t("segments.filter.unset") })}
        </span>
        {estimate ? (
          <span className="muted small">
            {t("segments.estimate.profile", { profile: translationProfileLabelI18n(t, estimate.trace.translationProfile) })}
          </span>
        ) : null}
      </div>
      <p className="muted small">{t("segments.estimate.scaleNote")}</p>
      {estimate ? (
        <div className="context-estimate-summary">
          <div className="context-estimate-metric">
            <span>{t("segments.estimate.tokens")}</span>
            <strong>{formatNumber(estimate.estimate.totalEstimatedTokens)}</strong>
          </div>
          <div className="context-estimate-metric">
            <span>{t("segments.estimate.limit")}</span>
            <strong>{formatNumber(estimate.estimate.tokenBudget)}</strong>
          </div>
          <div className="context-estimate-metric">
            <span>{t("segments.estimate.usageRate")}</span>
            <strong>{estimate.estimate.percentOfBudget.toFixed(1)}%</strong>
          </div>
          <div className="context-estimate-metric">
            <span>{t("segments.filter.status")}</span>
            <strong className={`context-estimate-status ${status ? estimateStatusClass(status) : ""}`}>
              {status ? estimateStatusLabelI18n(t, status) : "-"}
            </strong>
          </div>
        </div>
      ) : null}
      {latestProviderUsage ? <ProviderUsageSummary usage={latestProviderUsage} /> : null}
      {providerPromptUsageRatio ? (
        <p className="muted small">
          {t("segments.estimate.lastUsageRatio", {
            promptRatio: providerPromptUsageRatio.toFixed(1),
            totalRatio: providerTotalUsageRatio
              ? language === "ja"
                ? ` / 合計は約${providerTotalUsageRatio.toFixed(1)}倍`
                : ` / total was about ${providerTotalUsageRatio.toFixed(1)}x`
              : ""
          })}
        </p>
      ) : null}
      {isContextOverflowRisk ? (
        <div className="context-preview-warning context-preview-warning-subtle">
          <strong>{t("segments.estimate.contextLimitTitle")}</strong>
          <span>{t("segments.estimate.contextLimitHelp")}</span>
        </div>
      ) : null}
      {estimate?.estimate.recommendations.length ? (
        <ul className="context-estimate-recommendations">
          {estimate.estimate.recommendations.map((recommendation) => (
            <li key={recommendation}>{estimateRecommendationLabelI18n(t, recommendation)}</li>
          ))}
        </ul>
      ) : null}
      {estimate ? (
        <details className="context-estimate-details">
          <summary>{t("segments.estimate.showBreakdown")}</summary>
          <div className="context-estimate-buckets">
            {estimate.estimate.buckets.map((bucket) => (
              <div className="context-estimate-bucket" key={bucket.key}>
                <span>{estimateBucketLabelI18n(t, bucket.key)}</span>
                <strong>{formatNumber(bucket.estimatedTokens)}</strong>
                <small>{t("segments.estimate.characters", { count: formatNumber(bucket.characterCount) })}</small>
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {estimate?.layerRouting ? <LayerRoutingAuditPanel routing={estimate.layerRouting} /> : null}
    </div>
  );
}

// Shared references, source matches, and requested prompt application stay distinct.
function LayerRoutingAuditPanel({
  routing
}: {
  routing: NonNullable<CoreTranslationContextEstimateResponse["layerRouting"]>;
}) {
  const { language, t } = useI18n();
  const ja = language !== "en";
  const hasApplications = routing.segments.some(segment => segment.promptApplication);
  const labels = (ids: string[], pool: Array<{ id: string; label: string }>) => {
    const resolved = ids.map((id) => pool.find((item) => item.id === id)?.label ?? id);
    return resolved.length ? resolved.join(" / ") : (ja ? "なし" : "None");
  };
  const indexLabels = (indexes: number[], pool: Array<{ label: string }>) =>
    indexes.length ? indexes.map(index => pool[index]?.label ?? t("segments.type.unknown")).join(" / ") : (ja ? "なし" : "None");

  return (
    <details className="context-estimate-details">
      <summary>{ja ? "レイヤー参照範囲の診断（翻訳は実行しません）" : "Layer routing audit (no translation call)"}</summary>
      <p className="muted small">
        {hasApplications ? t("segments.routing.scopeNotice") : ja
          ? "現行プロンプトは人物・関係・用語・作品文脈をバッチで共有しています。以下の「一致」はCoreが把握する対象行との対応であり、まだモデルへの適用を制限する規則ではありません。"
          : "Current prompts share character, relation, glossary and work-context cards across the batch. Per-target matches below are diagnostic only; they are not enforced rules."}
      </p>
      <div className="context-preview-item">
        <strong>{ja ? "現在バッチ共通で参照されるカード" : "Cards exposed to the entire batch"}</strong>
        <span>{ja ? "人物" : "Characters"}: {labels(routing.sharedCharacterCards.map((item) => item.id), routing.sharedCharacterCards)}</span>
        <span>{ja ? "関係" : "Relations"}: {labels(routing.sharedDirectedRelations.map((item) => item.id), routing.sharedDirectedRelations)}</span>
        <span>{ja ? "作品・場面" : "Work contexts"}: {labels(routing.sharedWorkContexts.map((item) => item.id), routing.sharedWorkContexts)}</span>
        <span>{ja ? "用語" : "Glossary"}: {labels(routing.sharedGlossaryHits.map((item) => item.id), routing.sharedGlossaryHits)}</span>
      </div>
      {routing.segments.map((segment) => {
        const speaker = routing.sharedCharacterCards.find((entry) => entry.id === segment.speakerId);
        const application = segment.promptApplication;
        const voice = routing.sharedCharacterCards.find(entry => entry.id === application?.characterVoiceId);
        return (
          <div className="context-preview-item" key={segment.segmentId}>
            <strong>
              {ja ? `表示行 #${segment.displayOrderNumber}` : `Row #${segment.displayOrderNumber}`} / {segmentTypeLabel(t, segment.segmentType)} / {mappingStatusLabel(t, segment.mappingStatus)}
            </strong>
            <span>
              {ja ? "登録話者" : "Tagged speaker"}: {segment.speakerId ? speaker?.label ?? (ja ? "カードは共有対象外" : "No shared character card") : (ja ? "未設定" : "Unset")}
              {segment.speakerCardInSharedContext ? (ja ? "（人物カードあり）" : " (card present)") : ""}
            </span>
            {application ? <>
              <strong>{t("segments.routing.applicationTitle")}</strong>
              <span>{t("segments.routing.voice")}: {voice?.label ?? (ja ? "なし" : "None")} / {t(application.voiceBinding === "confirmed" ? "segments.routing.confirmed" : application.voiceBinding === "provisional" ? "segments.routing.provisional" : "segments.routing.none")}</span>
              <span>{t("segments.routing.relations")}: {indexLabels(application.relationIndexes, routing.sharedDirectedRelations)}</span>
              <span>{t("segments.routing.background")}: {indexLabels(application.backgroundWorkContextIndexes, routing.sharedWorkContexts)}</span>
              <span>{t("segments.routing.local")}: {indexLabels(application.localWorkContextIndexes, routing.sharedWorkContexts)}</span>
              <span>{t("segments.routing.terms")}: {indexLabels(application.glossaryIndexes, routing.sharedGlossaryHits)}</span>
            </> : null}
            <span>{ja ? "この話者以外の共有人物カード" : "Other shared character cards"}: {labels(segment.otherCharacterCardIds, routing.sharedCharacterCards)}</span>
            <span>{ja ? "直接一致した人物関係" : "Direct relation matches"}: {labels(segment.matchingRelationIds, routing.sharedDirectedRelations)}</span>
            <span>{ja ? "他の行由来の共有人物関係" : "Other shared relations"}: {labels(segment.otherRelationIds, routing.sharedDirectedRelations)}</span>
            <span>{ja ? "この行に一致する作品・場面設定" : "Matching work contexts"}: {labels(segment.matchingWorkContextIds, routing.sharedWorkContexts)}</span>
            {segment.otherWorkContextIds.length ? (
              <span className="muted small">
                {ja ? "この行には一致しないが共有される場面設定" : "Shared work contexts not matching this target"}:{" "}
                {labels(segment.otherWorkContextIds, routing.sharedWorkContexts)}
              </span>
            ) : null}
            <span>{ja ? "この行の用語一致" : "Matching terms"}: {labels(segment.matchingGlossaryIds, routing.sharedGlossaryHits)}</span>
            {segment.otherGlossaryIds.length ? (
              <span className="muted small">
                {ja ? "この行には一致しないが共有される用語" : "Shared terms not matching this target"}:{" "}
                {labels(segment.otherGlossaryIds, routing.sharedGlossaryHits)}
              </span>
            ) : null}
          </div>
        );
      })}
      <p className="muted small">
        {ja
          ? "未確認の話者指定・セグメント内の地の文と台詞の混在は、この診断だけでは解決しません。実際の生成や遵守は次のフェーズで検証します。"
          : "This view does not resolve unconfirmed speakers or mixed narration/dialogue within a single segment. Generation and compliance are evaluated in later phases."}
      </p>
    </details>
  );
}

function translationRunTargetHelpI18n(t: TranslateFn, targetMode: RunPlanTargetMode): string {
  const keys: Record<RunPlanTargetMode, I18nKey> = {
    recovery: "segments.recovery.title",
    selected: "segments.batch.targetHelpSelected",
    range: "segments.batch.targetHelpRange",
    untranslated: "segments.batch.targetHelpUntranslated",
    errors: "segments.batch.targetHelpErrors",
    filtered: "segments.batch.targetHelpFiltered"
  };
  return t(keys[targetMode]);
}

function translationRunTargetSummaryI18n(
  t: TranslateFn,
  targetMode: RunPlanTargetMode,
  preview: CoreTranslationRunPlanPreviewResponse | null,
  selectedCount: number
): string {
  if (!preview) {
    const keys: Record<RunPlanTargetMode, I18nKey> = {
      recovery: "segments.recovery.title",
      selected: "segments.batch.targetSummarySelectedBefore",
      range: "segments.batch.targetSummaryRangeBefore",
      untranslated: "segments.batch.targetSummaryUntranslatedBefore",
      errors: "segments.batch.targetSummaryErrorsBefore",
      filtered: "segments.batch.targetSummaryFilteredBefore"
    };
    return t(keys[targetMode]);
  }

  const targetCount = formatNumber(preview.runPlan.totalTargetSegments);
  if (targetMode === "recovery") return t("segments.recovery.count", { count: targetCount });
  const selected = formatNumber(selectedCount);
  if (targetMode === "untranslated") {
    return t("segments.batch.targetSummaryUntranslatedAfter", { count: targetCount, visible: selected });
  }
  if (targetMode === "errors") {
    return t("segments.batch.targetSummaryErrorsAfter", { count: targetCount, visible: selected });
  }
  if (targetMode === "filtered") {
    return t("segments.batch.targetSummaryFilteredAfter", { count: targetCount, visible: selected });
  }
  if (targetMode === "range") {
    return t("segments.batch.targetSummaryRangeAfter", { count: targetCount });
  }
  return t("segments.batch.targetSummarySelectedAfter", { count: targetCount });
}

function TranslationRunPlanPanel({
  recoveryPanel,
  batchSize,
  canRun,
  canExecute,
  canRetryFailed,
  failedSegmentCount,
  includeManualFixed,
  includeReviewed,
  isExecuting,
  isRetryStale,
  isLoading,
  message,
  preview,
  selectedCount,
  targetMode,
  translationRunMessage,
  translationRunProgress,
  translationRunResult,
  isStopRequested,
  translationProfile,
  onBatchSizeChange,
  onExecute,
  onRetryFailed,
  onIncludeManualFixedChange,
  onIncludeReviewedChange,
  onRun,
  onRequestStop,
  onTargetModeChange
}: {
  batchSize: string;
  canRun: boolean;
  canExecute: boolean;
  canRetryFailed: boolean;
  failedSegmentCount: number;
  includeManualFixed: boolean;
  includeReviewed: boolean;
  isExecuting: boolean;
  isRetryStale: boolean;
  isLoading: boolean;
  message: string;
  preview: CoreTranslationRunPlanPreviewResponse | null;
  selectedCount: number;
  recoveryPanel: ReactNode;
  targetMode: RunPlanTargetMode;
  translationRunMessage: string;
  translationRunProgress: TranslationRunProgress | null;
  translationRunResult: CoreTranslationRunExecuteResponse | null;
  isStopRequested: boolean;
  translationProfile: CoreTranslationProfile;
  onBatchSizeChange: (value: string) => void;
  onExecute: () => void;
  onRetryFailed: () => void;
  onIncludeManualFixedChange: (value: boolean) => void;
  onIncludeReviewedChange: (value: boolean) => void;
  onRun: () => void;
  onRequestStop: () => void;
  onTargetModeChange: (value: RunPlanTargetMode) => void;
}) {
  const { t } = useI18n();
  const excludedEntries = preview ? Object.entries(preview.runPlan.excludedCountsByStatus).filter(([, count]) => count > 0) : [];
  const visibleBatches = preview?.runPlan.batches.slice(0, 8) ?? [];
  const hiddenBatchCount = preview ? Math.max(0, preview.runPlan.batches.length - visibleBatches.length) : 0;
  const showExecuteAction = Boolean(preview && preview.runPlan.totalTargetSegments > 0);
  const targetHelp = translationRunTargetHelpI18n(t, targetMode);
  const targetSummary = translationRunTargetSummaryI18n(t, targetMode, preview, selectedCount);
  const hiddenTargetCount = preview ? Math.max(0, preview.runPlan.totalTargetSegments - selectedCount) : 0;

  return (
    <div className="run-plan-panel">
      <div className="context-estimate-head">
        <div>
          <strong>{t("segments.translation.batch")}</strong>
          <p className="muted small">{t("segments.batch.planCopy")}</p>
        </div>
        <div className="run-plan-actions">
          <button
            className={preview ? "compact-secondary-button" : "primary-button compact-primary-button"}
            disabled={!canRun}
            onClick={onRun}
            type="button"
          >
            {isLoading ? t("segments.batch.creating") : preview ? t("segments.batch.recreatePlan") : t("segments.batch.createPlan")}
          </button>
          {showExecuteAction ? (
            <button className="primary-button compact-primary-button" disabled={!canExecute} onClick={onExecute} type="button">
              {isExecuting ? t("segments.batch.executing") : t("segments.batch.execute")}
            </button>
          ) : null}
          {isExecuting ? (
            <button
              className="compact-secondary-button"
              disabled={isStopRequested}
              onClick={onRequestStop}
              type="button"
            >
              {isStopRequested ? t("segments.batch.stopRequested") : t("segments.batch.stopAfterCurrent")}
            </button>
          ) : null}
        </div>
      </div>
      <div className="run-plan-controls">
        <label className="compact-field">
          {t("segments.batch.target")}
          <select
            className="compact-select"
            disabled={isExecuting}
            value={targetMode}
            onChange={(event) => onTargetModeChange(event.target.value as RunPlanTargetMode)}
          >
            <option value="selected">{t("segments.batch.checkedRows")}</option>
            <option value="range">{t("segments.batch.checkedRange")}</option>
            <option value="untranslated">{t("segments.batch.allUntranslated")}</option>
            <option value="errors">{t("segments.batch.errorRows")}</option>
            <option value="recovery">{t("segments.recovery.title")}</option>
            <option value="filtered">{t("segments.batch.filteredRows")}</option>
          </select>
        </label>
        <label className="compact-field compact-number-field">
          {t("segments.batch.batchSize")}
          <input
            className="compact-number-input"
            inputMode="numeric"
            disabled={isExecuting}
            max={MAX_RUN_PLAN_BATCH_SIZE}
            min={1}
            onChange={(event) => onBatchSizeChange(event.target.value)}
            type="number"
            value={batchSize}
          />
        </label>
        <label className="checkbox-label compact-checkbox-label">
          <input
            checked={includeReviewed}
            disabled={isExecuting || targetMode === "errors" || targetMode === "recovery"}
            onChange={(event) => onIncludeReviewedChange(event.target.checked)}
            type="checkbox"
          />
          {t("segments.batch.includeReviewed")}
        </label>
        <label className="checkbox-label compact-checkbox-label">
          <input
            checked={includeManualFixed}
            disabled={isExecuting || targetMode === "errors" || targetMode === "recovery"}
            onChange={(event) => onIncludeManualFixedChange(event.target.checked)}
            type="checkbox"
          />
          {t("segments.batch.includeManualFixed")}
        </label>
      </div>
      {recoveryPanel}
      {targetMode !== "recovery" && <p className="muted small">{targetHelp}</p>}
      <div className="context-preview-status">
        <span className={`preview-status-pill ${preview ? "preview-status-ready" : ""}`}>{message}</span>
        <span className="muted small">
          {targetMode === "recovery" ? null
            : targetMode === "untranslated"
            ? t("segments.batch.targetUntranslated")
            : targetMode === "errors"
            ? t("segments.batch.targetErrors")
            : targetMode === "filtered"
            ? t("segments.batch.targetFiltered")
            : t("segments.batch.targetChecked", { count: selectedCount })}
        </span>
        <span className="muted small">{t("segments.batch.profile", { profile: translationProfileLabelI18n(t, translationProfile) })}</span>
        <span className="muted small">providerCalled=false / persisted=false</span>
      </div>
      <div className="context-preview-status">
        <span
          className={`preview-status-pill ${
            isExecuting
              ? "preview-status-loading"
              : translationRunResult
              ? translationRunResult.runSummary.failedBatches > 0
                ? "preview-status-warning"
                : "preview-status-ready"
              : ""
          }`}
        >
          {translationRunProgress
            ? t("segments.batch.runningProgress", {
                current: translationRunProgress.currentBatchPosition,
                total: translationRunProgress.totalBatches
              })
            : isExecuting
            ? t("segments.batch.running")
            : translationRunMessage}
        </span>
        {translationRunProgress ? (
          <>
            <span className="muted small">
              {t("segments.batch.completed")}: {formatNumber(translationRunProgress.completedBatches)} / {formatNumber(translationRunProgress.totalBatches)} batch
            </span>
            <span className="muted small">{t("segments.batch.saved")}: {formatNumber(translationRunProgress.savedSegments)}件</span>
            <span className="muted small">{t("segments.batch.failed")}: {formatNumber(translationRunProgress.failedBatches)} batch</span>
            <span className="muted small">
              {t("segments.batch.current")}: Batch {translationRunProgress.currentBatchIndex} / {displayOrderRangeLabel(translationRunProgress)}
            </span>
            <span className="muted small">
              providerCalled={String(translationRunProgress.providerCalled)} / persisted={String(translationRunProgress.persisted)}
            </span>
          </>
        ) : null}
        {preview ? (
          <span className="muted small">
            {t("segments.batch.executeTarget")}: {formatNumber(preview.runPlan.totalTargetSegments)}件 / {formatNumber(preview.runPlan.batchCount)}回
          </span>
        ) : (
          <span className="muted small">{t("segments.batch.planBeforeRun")}</span>
        )}
      </div>
      {targetMode !== "recovery" || preview ? <p className="muted small">{targetSummary}</p> : null}
      <p className="muted small">{t("segments.batch.providerDataFlowNote")}</p>
      {preview && preview.runPlan.totalTargetSegments > selectedCount ? (
        <p className="muted small">
          {targetMode === "untranslated" || targetMode === "errors" || targetMode === "recovery" || targetMode === "filtered"
            ? t("segments.batch.hiddenRowsIncluded", { count: formatNumber(hiddenTargetCount), visible: formatNumber(selectedCount) })
            : t("segments.batch.visibleRowsOnly")}
        </p>
      ) : null}
      {!preview && (targetMode === "selected" || targetMode === "range") && selectedCount === 0 ? (
        <p className="muted small">{t("segments.batch.selectRowsHelp")}</p>
      ) : null}
      {preview ? (
        <>
          <div className="context-estimate-summary">
            <div className="context-estimate-metric">
              <span>{t("segments.batch.targetCount")}</span>
              <strong>{formatNumber(preview.runPlan.totalTargetSegments)}</strong>
            </div>
            <div className="context-estimate-metric">
              <span>{t("segments.batch.batchCount")}</span>
              <strong>{formatNumber(preview.runPlan.batchCount)}</strong>
            </div>
            <div className="context-estimate-metric">
              <span>{t("segments.batch.batchSize")}</span>
              <strong>{formatNumber(preview.runPlan.batchSize)}</strong>
            </div>
            <div className="context-estimate-metric">
              <span>{t("segments.batch.order")}</span>
              <strong>{t("segments.batch.displayOrder")}</strong>
            </div>
          </div>
          {excludedEntries.length ? (
            <div className="run-plan-excluded">
              <span className="muted small">{t("segments.batch.excluded")}:</span>
              {excludedEntries.map(([status, count]) => (
                <span className="context-strength context-strength-weak" key={status}>
                  {translationStatusLabelForI18n(t, status)} {count}件
                </span>
              ))}
            </div>
          ) : null}
          {preview.runPlan.batches.length ? (
            <details className="run-plan-details" open={preview.runPlan.batches.length <= 4}>
              <summary>{t("segments.batch.showBatches")}</summary>
              <div className="run-plan-batches">
                {visibleBatches.map((batch) => (
                  <div className="run-plan-batch" key={batch.batchIndex}>
                    <div>
                      <strong>Batch {batch.batchIndex}</strong>
                      <span className="muted small">
                        {batch.segmentIds.length}件 / #{batch.displayOrderStart}〜#{batch.displayOrderEnd}
                      </span>
                    </div>
                    <div>
                      <span className={`context-estimate-status ${estimateStatusClass(batch.estimateStatus)}`}>
                        {estimateStatusLabelI18n(t, batch.estimateStatus)}
                      </span>
                      <span className="muted small">{formatNumber(batch.estimatedTokens)} tokens</span>
                    </div>
                    <p className="muted small">{batch.sourcePreview.first}</p>
                    {batch.sourcePreview.last && batch.sourcePreview.last !== batch.sourcePreview.first ? (
                      <p className="muted small">{batch.sourcePreview.last}</p>
                    ) : null}
                    {batch.warning ? (
                      <div className="context-preview-warning context-preview-warning-subtle">
                        <strong>{t("segments.batch.notes")}</strong>
                        <span>{batch.warning}</span>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              {hiddenBatchCount > 0 ? (
                <p className="muted small">{t("segments.batch.otherBatchesHidden", { count: hiddenBatchCount })}</p>
              ) : null}
            </details>
          ) : (
            <p className="muted small">{t("segments.batch.noTargetRows")}</p>
          )}
          <div className="context-preview-chip-row">
            <span className="context-strength context-strength-weak">targetMode={preview.trace.targetMode}</span>
            <span className="context-strength context-strength-weak">
              profile={translationProfileLabelI18n(t, preview.trace.translationProfile)}
            </span>
            <span className="context-strength context-strength-weak">selectedOrder={preview.trace.selectedOrder}</span>
          </div>
        </>
      ) : null}
      {translationRunResult ? (
        <TranslationRunExecuteResultPanel
          canRetry={canRetryFailed}
          failedSegmentCount={failedSegmentCount}
          isExecuting={isExecuting}
          isRetryStale={isRetryStale}
          response={translationRunResult}
          onRetry={onRetryFailed}
        />
      ) : null}
    </div>
  );
}

function TranslationRunExecuteResultPanel({
  canRetry,
  failedSegmentCount,
  isExecuting,
  isRetryStale,
  response,
  onRetry
}: {
  canRetry: boolean;
  failedSegmentCount: number;
  isExecuting: boolean;
  isRetryStale: boolean;
  response: CoreTranslationRunExecuteResponse;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const failedBatches = retryableBatches(response);
  const completedBatchCount = response.runSummary.succeededBatches + response.runSummary.failedBatches;
  const retryTargetMessage =
    failedBatches.length === 1
      ? t("segments.batch.retryTargetSingle", {
          batch: failedBatches[0].batchIndex,
          range: displayOrderRangeLabel(failedBatches[0]),
          count: failedBatches[0].segmentIds.length
        })
      : t("segments.batch.retryTargetMultiple", {
          batchCount: failedBatches.length,
          segmentCount: failedSegmentCount
        });

  return (
    <div className="translation-run-result">
      {response.batchResults.filter(needsProgressCheck).map(batch => (
        <div key={batch.batchIndex} className="context-preview-warning" role="alert">
          {displayOrderRangeLabel(batch)}　{t(batch.error?.code === "segment_conflict" || batch.error?.code === "progress_changed" || batch.error?.code === "translation_conflict"
            ? "segments.recovery.changed" : "segments.recovery.notice")}
        </div>
      ))}
      <div className="provider-batch-summary">
        <div>
          <strong>{t("segments.batch.resultTitle")}</strong>
          <p className="muted small">{t("segments.batch.resultHelp")}</p>
        </div>
        <div className="provider-batch-summary-meta run-plan-result-actions">
          <div className="context-preview-chip-row">
            <span className={`preview-status-pill ${response.trace.providerCalled ? "preview-status-ready" : ""}`}>
              providerCalled={String(response.trace.providerCalled)}
            </span>
            <span className={`preview-status-pill ${response.trace.persisted ? "preview-status-ready" : ""}`}>
              persisted={String(response.trace.persisted)}
            </span>
          </div>
          {failedBatches.length ? (
            <button className="primary-button compact-primary-button" disabled={!canRetry} onClick={onRetry} type="button">
              {isExecuting ? t("segments.batch.retrying") : t("segments.batch.retryFailed")}
            </button>
          ) : null}
        </div>
      </div>
      {failedBatches.length ? (
        <div className="context-preview-status">
          <span className="preview-status-pill preview-status-warning">
            {t("segments.batch.failed")} {formatNumber(failedBatches.length)} batch / {formatNumber(failedSegmentCount)}件
          </span>
          <span className="muted small">{retryTargetMessage}</span>
          <span className="muted small">{t("segments.batch.retryNoRawProvider")}</span>
          <span className="muted small">{t("segments.batch.failedSegmentsAsError")}</span>
        </div>
      ) : null}
      {isRetryStale ? (
        <div className="context-preview-warning context-preview-warning-subtle">
          <strong>{t("segments.batch.recreateRequired")}</strong>
          <span>{t("segments.batch.recreateRequiredHelp")}</span>
        </div>
      ) : null}
      <div className="context-estimate-summary">
        <div className="context-estimate-metric">
          <span>{t("segments.batch.targetCount")}</span>
          <strong>{formatNumber(response.runSummary.totalTargetSegments)}</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.batch.completed")}</span>
          <strong>
            {formatNumber(completedBatchCount)} / {formatNumber(response.runSummary.batchCount)} batch
          </strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.batch.success")}</span>
          <strong>{formatNumber(response.runSummary.succeededBatches)} batch</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.batch.failed")}</span>
          <strong>
            {formatNumber(response.runSummary.failedBatches)} batch / {formatNumber(response.runSummary.failedSegments)}件
          </strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.batch.saved")}</span>
          <strong>{formatNumber(response.runSummary.savedSegments)}</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.batch.skipped")}</span>
          <strong>{formatNumber(response.runSummary.skippedSegments)}</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.batch.failedRows")}</span>
          <strong>{formatNumber(response.runSummary.failedSegments)}</strong>
        </div>
      </div>
      {failedBatches.length ? (
        <details className="run-plan-details" open>
          <summary>{t("segments.batch.showFailed")}</summary>
          <div className="run-plan-batches">
            {failedBatches.map((batch) => (
              <div className="run-plan-batch run-plan-batch-failed" key={batch.batchIndex}>
                <div>
                  <strong>Batch {batch.batchIndex}</strong>
                  <span className="muted small">
                    {displayOrderRangeLabel(batch)} / {batch.segmentIds.length}件
                  </span>
                </div>
                <div className="context-preview-chip-row">
                  <span className={`context-strength ${isRetryStale ? "context-strength-weak" : "context-strength-strong"}`}>
                    {isRetryStale ? t("segments.batch.recreateNeeded") : t("segments.batch.retryTarget")}
                  </span>
                </div>
                <div className="context-preview-warning context-preview-warning-subtle">
                  <strong>{batch.error?.code ?? "failed"}</strong>
                  <span>{batch.error?.message ?? t("segments.batch.notSaved")}</span>
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {failedBatches.length > 1 ? (
        <details className="run-plan-details">
          <summary>{t("segments.batch.showRetryRanges")}</summary>
          <div className="context-preview-chip-row">
            {failedBatches.map((batch) => (
              <span className="context-strength context-strength-weak" key={batch.batchIndex}>
                Batch {batch.batchIndex}: {displayOrderRangeLabel(batch)} / {batch.segmentIds.length}件
              </span>
            ))}
          </div>
        </details>
      ) : null}
      <div className="context-preview-chip-row">
        <span className="context-strength context-strength-weak">selectedOrder={response.trace.selectedOrder}</span>
        <span className="context-strength context-strength-weak">profile={translationProfileLabelI18n(t, response.trace.translationProfile)}</span>
        <span className="context-strength context-strength-weak">runHistory=false</span>
      </div>
    </div>
  );
}

function ProviderUsageSummary({ usage }: { usage: CoreProviderTranslationUsage }) {
  const { t } = useI18n();

  return (
    <div className="context-estimate-usage">
      <div>
        <strong>{t("segments.estimate.lastUsageTitle")}</strong>
        <p className="muted small">{t("segments.estimate.lastUsageHelp")}</p>
      </div>
      <div className="context-estimate-summary">
        <div className="context-estimate-metric">
          <span>{t("segments.estimate.promptTokens")}</span>
          <strong>{usage.promptTokens === undefined ? "-" : formatNumber(usage.promptTokens)}</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.estimate.completionTokens")}</span>
          <strong>{usage.completionTokens === undefined ? "-" : formatNumber(usage.completionTokens)}</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.estimate.totalTokens")}</span>
          <strong>{usage.totalTokens === undefined ? "-" : formatNumber(usage.totalTokens)}</strong>
        </div>
        <div className="context-estimate-metric">
          <span>{t("segments.estimate.reasoningTokens")}</span>
          <strong>{usage.reasoningTokens === undefined ? "-" : formatNumber(usage.reasoningTokens)}</strong>
        </div>
      </div>
    </div>
  );
}

function ContextPreviewPanel({
  canRun,
  canRunMockTranslation,
  isLoadingPreview,
  isLoadingMockTranslation,
  message,
  mockTranslationMessage,
  mockTranslationPreview,
  providerPreview,
  selectedSegmentId,
  onRun,
  onRunMockTranslation,
  preview
}: {
  canRun: boolean;
  canRunMockTranslation: boolean;
  isLoadingPreview: boolean;
  isLoadingMockTranslation: boolean;
  message: string;
  mockTranslationMessage: string;
  mockTranslationPreview: CoreMockTranslationResponse | null;
  providerPreview: CoreProviderTranslationResponse | null;
  selectedSegmentId: string | null;
  onRun: () => void;
  onRunMockTranslation: () => void;
  preview: CoreContextPreviewResponse | null;
}) {
  const { t } = useI18n();
  const previewSegmentId = preview?.selectedSegments[0]?.segmentId ?? null;
  const isPreviewForSelectedSegment = Boolean(previewSegmentId && selectedSegmentId && previewSegmentId === selectedSegmentId);
  const isPreviewStale = Boolean(previewSegmentId && selectedSegmentId && previewSegmentId !== selectedSegmentId);

  return (
    <div className="context-preview-panel">
      <section className={`preview-workspace-section ${isLoadingPreview ? "preview-workspace-section-loading" : ""}`}>
        <div className="metadata-editor-head">
          <strong>{t("segments.context.title")}</strong>
          <button disabled={!canRun} onClick={onRun} type="button">
            {isLoadingPreview ? t("segments.context.loading") : t("segments.context.checkSelected")}
          </button>
        </div>
        <p className="muted small">
          {t("segments.context.copy")}
        </p>
        <div className="context-preview-status">
          <span className={`preview-status-pill ${isLoadingPreview ? "preview-status-loading" : preview ? "preview-status-ready" : ""}`}>
            {message}
          </span>
          <span className="muted small">
            {t("segments.context.selected", { value: selectedSegmentId ? t("segments.context.selectedReady") : t("segments.context.unselected") })}
          </span>
          {preview ? (
            <>
              <span className={`preview-status-pill ${isPreviewForSelectedSegment ? "preview-status-ready" : "preview-status-warning"}`}>
                {t("segments.context.checkTarget", { value: previewSegmentId ? t("segments.context.loaded") : "-" })}
              </span>
              <span className="muted small">
                {t("segments.context.counts", {
                  selected: preview.trace.selectedSegmentCount,
                  surrounding: preview.trace.surroundingSegmentCount
                })}
              </span>
            </>
          ) : null}
        </div>
        {isPreviewStale ? (
          <div className="context-preview-warning context-preview-warning-subtle">
            <strong>{t("segments.context.staleTitle")}</strong>
            <span>{t("segments.context.staleBody")}</span>
          </div>
        ) : null}
        {preview ? (
          <div className={isLoadingPreview ? "preview-content-dimmed" : undefined}>
            <ContextPreviewContent preview={preview} />
          </div>
        ) : (
          <PreviewEmptyState message={t("segments.context.empty")} />
        )}
      </section>
      {providerPreview ? (
        <section className="preview-workspace-section">
          <PreviewSection title={t("segments.context.aiDetails")}>
            <ProviderTranslationPreviewContent response={providerPreview} />
          </PreviewSection>
        </section>
      ) : null}
      <section className="preview-workspace-section">
        <PreviewSection title={t("segments.context.sampleDetails")}>
          <div className="metadata-editor-head">
            <strong>{t("segments.context.sampleTranslation")}</strong>
            <button disabled={!canRunMockTranslation} onClick={onRunMockTranslation} type="button">
              {isLoadingMockTranslation ? t("segments.context.sampleRunning") : t("segments.context.sampleRun")}
            </button>
          </div>
          <p className="muted small">
            {t("segments.context.sampleHelp")}
          </p>
          <div className="context-preview-status">
            <span className={`preview-status-pill ${mockTranslationPreview ? "preview-status-ready" : ""}`}>
              {mockTranslationMessage}
            </span>
          </div>
          {mockTranslationPreview ? <MockTranslationPreviewContent response={mockTranslationPreview} /> : null}
        </PreviewSection>
      </section>
    </div>
  );
}

function MockTranslationPreviewContent({ response }: { response: CoreMockTranslationResponse }) {
  const { t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const selectedSegmentIds = new Set(response.segmentOrder);
  const selectedOrGlobalWarnings = response.warnings.filter(
    (warning) => mockWarningScope(warning.segmentId, selectedSegmentIds) !== "surrounding"
  );
  const surroundingWarnings = response.warnings.filter(
    (warning) => mockWarningScope(warning.segmentId, selectedSegmentIds) === "surrounding"
  );

  return (
    <div className="context-preview-content mock-translation-preview">
      <PreviewSection defaultOpen title={`mockTranslations (${response.segmentOrder.length})`}>
        {response.segmentOrder.map((segmentId, index) => {
          const result = response.translationsBySegmentId[segmentId];

          if (!result) {
            return (
              <div className="context-preview-warning" key={segmentId}>
                <strong>missing_result</strong>
                <span>{formatSavedId(segmentId, displayLabels)}</span>
              </div>
            );
          }

          return (
            <div className="context-preview-item" key={segmentId}>
              <strong>{formatSegmentLabel({ sourceText: result.sourceText }, index, displayLabels)}</strong>
              <span className="muted small">{formatSavedId(result.segmentId, displayLabels)}</span>
              <span className="muted small">sourceText</span>
              <p>{result.sourceText}</p>
              <span className="muted small">mockTranslatedText</span>
              <p className="mock-translation-output">{result.mockTranslatedText}</p>
              {result.contextTrace ? (
                <div className="context-preview-chip-row">
                  <span className="context-strength context-strength-strong">
                    contextPreviewUsed={String(result.contextTrace.contextPreviewUsed)}
                  </span>
                  <span className="context-strength context-strength-weak">
                    warnings={result.contextTrace.contextWarningCount}
                  </span>
                  <span className="context-strength context-strength-weak">
                    glossaryHits={result.contextTrace.glossaryHitCount}
                  </span>
                  <span className="context-strength context-strength-weak">
                    relations={result.contextTrace.relationCount}
                  </span>
                </div>
              ) : (
                <span className="muted small">{t("segments.context.preview.noContextTrace")}</span>
              )}
              {result.warnings.length ? (
                <div className="context-preview-section-body">
                  {result.warnings.map((warning, index) => (
                    <div className="context-preview-warning" key={`${result.segmentId}-${warning.code}-${index}`}>
                      <strong>{warning.code}</strong>
                      <span>
                        [{mockWarningScopeLabel(t, mockWarningScope(warning.segmentId, selectedSegmentIds))}]{" "}
                        {warning.segmentId ? `${formatSavedId(warning.segmentId, displayLabels)} / ` : ""}
                        {warning.message}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <span className="muted small">{t("segments.context.preview.noSegmentWarnings")}</span>
              )}
            </div>
          );
        })}
      </PreviewSection>
      <PreviewSection
        defaultOpen
        title={`selected/global warnings (${selectedOrGlobalWarnings.length})`}
        tone={selectedOrGlobalWarnings.length ? "warning" : "normal"}
      >
        {selectedOrGlobalWarnings.length ? (
          selectedOrGlobalWarnings.map((warning, index) => (
            <div className="context-preview-warning" key={`${warning.code}-${index}`}>
              <strong>{warning.code}</strong>
              <span>
                [{mockWarningScopeLabel(t, mockWarningScope(warning.segmentId, selectedSegmentIds))}]{" "}
                {warning.segmentId ? `${formatSavedId(warning.segmentId, displayLabels)} / ` : ""}
                {warning.message}
              </span>
            </div>
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noAttention")}</span>
        )}
      </PreviewSection>
      {surroundingWarnings.length ? (
        <PreviewSection
          defaultOpen
          title={`surrounding context warnings (${surroundingWarnings.length})`}
          tone="subtle-warning"
        >
          {surroundingWarnings.map((warning, index) => (
            <div className="context-preview-warning context-preview-warning-subtle" key={`${warning.code}-${index}`}>
              <strong>{warning.code}</strong>
              <span>
                [{t("segments.context.preview.surroundingScope")}] {warning.segmentId ? `${formatSavedId(warning.segmentId, displayLabels)} / ` : ""}
                {warning.message}
              </span>
            </div>
          ))}
        </PreviewSection>
      ) : null}
      <PreviewSection title={t("segments.context.preview.diagnosticDetails")}>
        <div className="context-preview-chip-row">
          <span className="context-strength context-strength-strong">adapter={response.trace.adapter}</span>
          <span className="context-strength context-strength-strong">
            providerCalled={String(response.trace.providerCalled)}
          </span>
          <span className="context-strength context-strength-strong">persisted={String(response.trace.persisted)}</span>
          <span className="context-strength context-strength-weak">
            contextPreviewUsed={String(response.trace.contextPreviewUsed)}
          </span>
        </div>
      </PreviewSection>
    </div>
  );
}

function PreviewEmptyState({ message }: { message: string }) {
  return <div className="preview-empty-state">{message}</div>;
}

function ProviderBatchResultPanel({
  canSave,
  isSaving,
  orderSummary,
  response,
  saveMessage,
  selectedBatchMatchesPreview,
  onDiscard,
  onSave
}: {
  canSave: boolean;
  isSaving: boolean;
  orderSummary: string;
  response: BatchPreview;
  saveMessage: string;
  selectedBatchMatchesPreview: boolean;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const { language, t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const selectedSegmentIds = new Set(response.segmentOrder);
  const resultBySegmentId = new Map(response.translations.map((result) => [result.segmentId, result]));
  const visibleWarnings = response.warnings.filter(
    (warning) => mockWarningScope(warning.segmentId, selectedSegmentIds) !== "surrounding"
  );

  return (
    <div className="provider-batch-result">
      <div className="provider-batch-summary">
        <div>
          <strong>{t("segments.translation.batchResultUnsaved")}</strong>
          <p className="muted small">{t("segments.translation.orderedUnsavedHelp")}</p>
          <div className="provider-batch-summary-meta">
            <span className="preview-status-pill preview-status-warning">{t("segments.translation.unsaved")}</span>
            <span className="preview-status-pill preview-status-ready">
              {t("segments.translation.jsonValidated")}={String(response.providerTrace.validatedJson)}
            </span>
            <span className="muted small">
              {t("segments.translation.target")}: {translationProfileLabelI18n(t, response.contextTrace.translationProfile)}
            </span>
            <span className="muted small">{orderSummary}</span>
          </div>
        </div>
        <div className="provider-batch-header-actions">
          <div className="context-preview-chip-row">
            <span className="context-strength context-strength-strong">{t("common.count", { count: response.segmentOrder.length })}</span>
            <span className="context-strength context-strength-strong">
              providerCalled={String(response.providerTrace.providerCalled)}
            </span>
            <span className="context-strength context-strength-weak">persisted={String(response.providerTrace.persisted)}</span>
          </div>
          <div className="button-row provider-batch-button-row">
            <button className="primary-button" disabled={!canSave} onClick={onSave} type="button">
              {isSaving ? t("segments.detail.saving") : t("segments.translation.saveBatchPreview")}
            </button>
            <button disabled={isSaving} onClick={onDiscard} type="button">
              {t("segments.translation.discardPreview")}
            </button>
          </div>
          <span className={canSave ? "muted small" : "connection-unchecked"}>{localizedSegmentMessage(language, saveMessage)}</span>
          {response.saveFailed && response.segmentOrder.length > response.conflicts.size && (
            <span className="muted small">{t("segments.translation.retrySave", { count: response.segmentOrder.length - response.conflicts.size })}</span>
          )}
          <span className="muted small">{t("segments.translation.savedStatusHelp")}</span>
        </div>
      </div>
      <details className="provider-batch-order">
        <summary>{t("segments.translation.showNormalizedOrder")}</summary>
        <div className="context-preview-chip-row">
          {response.segmentOrder.map((segmentId, index) => (
            <span className="context-strength context-strength-weak" key={segmentId}>
              {index + 1}: {formatShortId(segmentId)}
            </span>
          ))}
        </div>
      </details>
      {visibleWarnings.length ? (
        <div className="provider-batch-warning-list">
          {visibleWarnings.map((warning, index) => (
            <div className="context-preview-warning context-preview-warning-subtle" key={`${warning.code}-${index}`}>
              <strong>{mockWarningScopeLabel(t, mockWarningScope(warning.segmentId, selectedSegmentIds))}</strong>
              <span>{formatWarningMessage(t, warning.message)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {!selectedBatchMatchesPreview && response.conflicts.size < response.segmentOrder.length ? (
        <div className="context-preview-warning context-preview-warning-subtle">
          <strong>{t("segments.translation.selectionChanged")}</strong>
          <span>{t(response.conflicts.size ? "segments.translation.retrySelection" : "segments.translation.reselectOrPreview")}</span>
        </div>
      ) : null}
      <div className="provider-batch-results">
        {response.segmentOrder.map((segmentId, index) => {
          const result = resultBySegmentId.get(segmentId);

          if (!result) {
            return (
              <div className="provider-result-card provider-result-card-batch" key={segmentId}>
                <div className="provider-result-head">
                  <strong>{formatSegmentLabel({ sourceText: "" }, index, displayLabels)}</strong>
                  <span className="preview-status-pill preview-status-warning">{t("segments.translation.noResult")}</span>
                </div>
              </div>
            );
          }

          return (
            <div className="provider-result-card provider-result-card-batch" key={result.segmentId}>
              <div className="provider-result-head">
                <strong>{formatSegmentLabel({ sourceText: result.sourceText }, index, displayLabels)}</strong>
                <span className="preview-status-pill preview-status-warning">
                  {t(response.conflicts.has(result.segmentId) ? "segments.translation.stalePreview" : "segments.translation.unsaved")}
                </span>
              </div>
              <span className="muted small">{t("segments.translation.source")}</span>
              <p className="provider-source-preview">{result.sourceText}</p>
              <span className="muted small">{t("segments.translation.result")}</span>
              <p className="provider-translation-output">{result.translatedText}</p>
              {result.warnings.length ? (
                <div className="provider-batch-warning-list">
                  {result.warnings.map((warning, warningIndex) => (
                    <div
                      className="context-preview-warning context-preview-warning-subtle"
                      key={`${result.segmentId}-${warning.code}-${warningIndex}`}
                    >
                      <strong>{t("segments.batch.notes")}</strong>
                      <span>{formatWarningMessage(t, warning.message)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ProviderPrimaryResultCard({
  currentProjectPath,
  isSaving,
  response,
  saveMessage,
  savedResultKey,
  selectedSegmentId,
  onSave
}: {
  currentProjectPath: string;
  isSaving: boolean;
  response: CoreProviderTranslationResponse;
  saveMessage: string;
  savedResultKey: string | null;
  selectedSegmentId: string | null;
  onSave: () => void;
}) {
  const { language, t } = useI18n();
  const primarySegmentId = response.segmentOrder[0];
  const primaryResult = primarySegmentId ? response.translationsBySegmentId[primarySegmentId] : null;

  if (!primaryResult) {
    return <PreviewEmptyState message={t("segments.translation.resultMissing")} />;
  }

  const translatedText = primaryResult.translatedText;
  const isForSelectedSegment = Boolean(selectedSegmentId && selectedSegmentId === primaryResult.segmentId);
  const isSaved = savedResultKey === providerResultKey(currentProjectPath, primaryResult.segmentId, translatedText);
  const canSave = Boolean(currentProjectPath && isForSelectedSegment && translatedText.trim() && !isSaved && !isSaving);

  return (
    <div className="provider-result-card">
      <div className="provider-result-head">
        <strong>{isSaved ? t("segments.translation.resultSavedTitle") : t("segments.translation.resultUnsavedTitle")}</strong>
        <span className={`preview-status-pill ${isSaved ? "preview-status-ready" : "preview-status-warning"}`}>
          {isSaved ? t("segments.translation.savedResultStatus") : t("segments.translation.unsavedResultStatus")}
        </span>
      </div>
      {!isForSelectedSegment ? (
        <div className="context-preview-warning context-preview-warning-subtle">
          <strong>{t("segments.translation.saveUnavailable")}</strong>
          <span>{t("segments.translation.resultMismatch")}</span>
        </div>
      ) : null}
      <span className="muted small">{t("segments.translation.source")}</span>
      <p className="provider-source-preview">{primaryResult.sourceText}</p>
      <span className="muted small">{t("segments.translation.result")}</span>
      <p className="provider-translation-output provider-translation-output-primary">{primaryResult.translatedText}</p>
      {response.unknownRunId && !isSaved && (
        <p className="context-preview-warning context-preview-warning-subtle">{t("segments.translation.resolveUnknownHint")}</p>
      )}
      <div className="provider-save-actions">
        <button className="primary-button" disabled={!canSave} onClick={onSave} type="button">
          {isSaving ? t("segments.detail.saving") : isSaved ? t("segments.batch.saved")
            : response.unknownRunId ? t("segments.translation.saveAndResolve") : t("segments.translation.saveAiResult")}
        </button>
        <span className={isSaved ? "connection-connected" : "muted small"}>{localizedSegmentMessage(language, saveMessage)}</span>
        <span className="muted small">{t("segments.translation.savedStatusHelp")}</span>
      </div>
    </div>
  );
}

function ProviderTranslationPreviewContent({ response }: { response: CoreProviderTranslationResponse }) {
  const { t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const selectedSegmentIds = new Set(response.segmentOrder);
  const selectedOrGlobalWarnings = response.warnings.filter(
    (warning) => mockWarningScope(warning.segmentId, selectedSegmentIds) !== "surrounding"
  );
  const surroundingWarnings = response.warnings.filter(
    (warning) => mockWarningScope(warning.segmentId, selectedSegmentIds) === "surrounding"
  );

  return (
    <div className="context-preview-content provider-translation-preview">
      <PreviewSection title={`${t("segments.context.aiDetails")} (${response.segmentOrder.length})`}>
        {response.segmentOrder.map((segmentId, index) => {
          const result = response.translationsBySegmentId[segmentId];

          if (!result) {
            return (
              <div className="context-preview-warning" key={segmentId}>
                <strong>missing_result</strong>
                <span>{formatSavedId(segmentId, displayLabels)}</span>
              </div>
            );
          }

          return (
            <div className="context-preview-item" key={segmentId}>
              <strong>{formatSegmentLabel({ sourceText: result.sourceText }, index, displayLabels)}</strong>
              <span className="muted small">{formatSavedId(result.segmentId, displayLabels)}</span>
              <span className="muted small">sourceText</span>
              <p>{result.sourceText}</p>
              <span className="muted small">translatedText</span>
              <p className="provider-translation-output">{result.translatedText}</p>
              {result.contextTrace ? (
                <div className="context-preview-chip-row">
                  <span className="context-strength context-strength-strong">
                    contextPreviewUsed={String(result.contextTrace.contextPreviewUsed)}
                  </span>
                  <span className="context-strength context-strength-weak">
                    warnings={result.contextTrace.contextWarningCount}
                  </span>
                  <span className="context-strength context-strength-weak">
                    glossaryHits={result.contextTrace.glossaryHitCount}
                  </span>
                  <span className="context-strength context-strength-weak">
                    relations={result.contextTrace.relationCount}
                  </span>
                </div>
              ) : (
                <span className="muted small">{t("segments.context.preview.noContextTrace")}</span>
              )}
              {result.warnings.length ? (
                <div className="context-preview-section-body">
                  {result.warnings.map((warning, index) => (
                    <div className="context-preview-warning" key={`${result.segmentId}-${warning.code}-${index}`}>
                      <strong>{warning.code}</strong>
                      <span>
                        [{mockWarningScopeLabel(t, mockWarningScope(warning.segmentId, selectedSegmentIds))}]{" "}
                        {warning.segmentId ? `${formatSavedId(warning.segmentId, displayLabels)} / ` : ""}
                        {formatWarningMessage(t, warning.message)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <span className="muted small">{t("segments.context.preview.noAttention")}</span>
              )}
            </div>
          );
        })}
      </PreviewSection>
      <PreviewSection
        title={`${t("segments.context.preview.attention")} (${selectedOrGlobalWarnings.length})`}
        tone={selectedOrGlobalWarnings.length ? "warning" : "normal"}
      >
        {selectedOrGlobalWarnings.length ? (
          selectedOrGlobalWarnings.map((warning, index) => (
            <div className="context-preview-warning" key={`${warning.code}-${index}`}>
              <strong>{warning.code}</strong>
              <span>
                [{mockWarningScopeLabel(t, mockWarningScope(warning.segmentId, selectedSegmentIds))}]{" "}
                {warning.segmentId ? `${formatSavedId(warning.segmentId, displayLabels)} / ` : ""}
                {formatWarningMessage(t, warning.message)}
              </span>
            </div>
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noAttention")}</span>
        )}
      </PreviewSection>
      {surroundingWarnings.length ? (
        <PreviewSection
          title={`${t("segments.context.preview.surroundingNotes")} (${surroundingWarnings.length})`}
          tone="subtle-warning"
        >
          {surroundingWarnings.map((warning, index) => (
            <div className="context-preview-warning context-preview-warning-subtle" key={`${warning.code}-${index}`}>
              <strong>{warning.code}</strong>
              <span>
                [{t("segments.context.preview.surroundingScope")}] {warning.segmentId ? `${formatSavedId(warning.segmentId, displayLabels)} / ` : ""}
                {formatWarningMessage(t, warning.message)}
              </span>
            </div>
          ))}
        </PreviewSection>
      ) : null}
      <PreviewSection title={t("segments.context.preview.diagnosticDetails")}>
        <div className="context-preview-chip-row">
          <span className="context-strength context-strength-strong">adapter={response.trace.adapter}</span>
          <span className="context-strength context-strength-weak">baseUrl={response.trace.providerBaseUrl}</span>
          <span className="context-strength context-strength-weak">model={response.trace.model}</span>
          <span className="context-strength context-strength-strong">
            providerCalled={String(response.trace.providerCalled)}
          </span>
          <span className="context-strength context-strength-strong">persisted={String(response.trace.persisted)}</span>
          <span className="context-strength context-strength-strong">
            validatedJson={String(response.trace.validatedJson)}
          </span>
        </div>
      </PreviewSection>
    </div>
  );
}

function providerResultKey(projectPath: string, segmentId: string, translatedText: string): string {
  return `${projectPath}::${segmentId}::${translatedText}`;
}

function sameSegmentIdSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const leftSet = new Set(left);

  if (leftSet.size !== right.length) {
    return false;
  }

  return right.every((segmentId) => leftSet.has(segmentId));
}

function providerPreviewErrorMessage(language: string, error: unknown, fallback: string, effort?: string): string {
  if (effort && error instanceof CoreClientError && error.code === "validation_error") {
    const hint = createI18n(language === "en" ? "en" : "ja").t("apiSettings.effort.checkCore");
    return `${localizedErrorMessage(language, error, fallback)} ${hint}`;
  }
  if (error instanceof CoreClientError && error.code === "provider_request_failed") {
    const message = localizeKnownErrorMessage(language === "en" ? "en" : "ja", error.message);
    const shouldShowContextHint = /context|token|maximum|length|コンテキスト|トークン/u.test(error.message.toLowerCase());
    const hint =
      language === "en"
        ? " If context length caused this, increase the local model context length, select fewer rows, or reduce surrounding context and layer details."
        : "。コンテキスト長が原因の場合は、ローカルモデル側のコンテキスト長を増やす、選択行を減らす、周辺コンテキストやレイヤー情報を減らしてください。";
    const effortHint = effort && /\b4\d\d\b/.test(message)
      ? createI18n(language === "en" ? "en" : "ja").t("apiSettings.effort.retryHint") : "";
    return [shouldShowContextHint ? `${message}${hint}` : message, effortHint].filter(Boolean).join(" ");
  }

  return localizedErrorMessage(language, error, fallback);
}

function metadataDraft(row?: SegmentRow): SegmentMetadataDraft {
  return {
    sourceText: row?.source ?? "",
    translatedText: row ? editableTranslationText(row) : "",
    segmentType: row?.segmentType ?? "unknown",
    speakerId: row?.speakerId ?? "",
    listenerId: row?.listenerId ?? "",
    mappingStatus: row?.mappingStatus ?? "raw_imported"
  };
}

function matchesVersions(row: SegmentRow, versions: PreviewVersions) {
  return Boolean(row.segmentId && versions.inputs[row.segmentId] === (row.inputRevision ?? 0)
    && versions.translations[row.segmentId] === (row.translationRevision ?? 0));
}

function previewVersions(rows: SegmentRow[]) {
  return {
    inputs: Object.fromEntries(rows.map(row => [row.segmentId!, row.inputRevision ?? 0])),
    translations: Object.fromEntries(rows.map(row => [row.segmentId!, row.translationRevision ?? 0]))
  };
}

function editableTranslationText(row: SegmentRow): string {
  return row.translation === "-" ? "" : row.translation;
}

function mockWarningScope(
  segmentId: string | undefined,
  selectedSegmentIds: Set<string>
): "selected" | "surrounding" | "global" {
  if (!segmentId) {
    return "global";
  }

  return selectedSegmentIds.has(segmentId) ? "selected" : "surrounding";
}

function mockWarningScopeLabel(t: TranslateFn, scope: "selected" | "surrounding" | "global"): string {
  if (scope === "selected") {
    return t("segments.context.preview.selectedScope");
  }

  if (scope === "surrounding") {
    return t("segments.context.preview.surroundingScope");
  }

  return t("segments.context.preview.globalScope");
}

function ContextPreviewContent({ preview }: { preview: CoreContextPreviewResponse }) {
  const { t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const segmentById = new Map(
    [...preview.selectedSegments, ...preview.surroundingSegments].map((segment) => [segment.segmentId, segment])
  );
  const selectedWarnings = preview.warnings
    .filter((warning) => warningScope(warning.segmentId, segmentById) !== "surrounding")
    .filter(isUserFacingContextWarning);
  const surroundingWarnings = preview.warnings
    .filter((warning) => warningScope(warning.segmentId, segmentById) === "surrounding")
    .filter(isUserFacingContextWarning);
  const surroundingWarningGroups = groupedSurroundingWarnings(t, surroundingWarnings, preview.surroundingSegments);
  const activeWorkContexts = preview.matchedWorkContexts.filter((context) => context.contextStrength === "strong");
  const inactiveWorkContexts = preview.matchedWorkContexts.filter((context) => context.contextStrength === "weak");

  return (
    <div className="context-preview-content">
      {preview.nameConflicts?.map((conflict, i) => (
        <div key={i} className="context-preview-warning text-wrap-anywhere">
          {t("qa.nameConflict", { source: conflict.source, target: conflict.target, glossary: conflict.glossaryTarget })}
        </div>
      ))}
      <PreviewSection defaultOpen title={`${t("segments.context.preview.selectedSource")} (${preview.selectedSegments.length})`}>
        {preview.selectedSegments.map((segment) => (
          <div className="context-preview-item" key={segment.segmentId}>
            <strong>
              {formatSegmentLabel(segment, undefined, displayLabels)} / {contextCharacterName(t, segment.speakerId, segment.speakerDisplayName)}
            </strong>
            <p>{segment.sourceText}</p>
            <span className="muted small">
              {t("segments.context.preview.listener")}: {contextCharacterName(t, segment.listenerId, segment.listenerDisplayName)}
            </span>
          </div>
        ))}
      </PreviewSection>
      <PreviewSection defaultOpen title={`${t("segments.context.preview.surroundingSegments")} (${preview.surroundingSegments.length})`}>
        {preview.surroundingSegments.length ? (
          preview.surroundingSegments.map((segment) => (
            <div className="context-preview-item" key={segment.segmentId}>
              <strong>{formatSegmentLabel(segment, undefined, displayLabels)} / {t("segments.context.preview.surrounding")}</strong>
              <p>{segment.sourceText}</p>
              <span className="muted small">
                {contextCharacterName(t, segment.speakerId, segment.speakerDisplayName)} →{" "}
                {contextCharacterName(t, segment.listenerId, segment.listenerDisplayName)}
              </span>
            </div>
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noSurroundingSegments")}</span>
        )}
      </PreviewSection>
      <PreviewSection defaultOpen title={`${t("segments.context.preview.relatedCharacters")} (${preview.involvedCharacters.length})`}>
        <div className="context-preview-chip-row">
          {preview.involvedCharacters.length ? (
            preview.involvedCharacters.map((character) => (
              <span className={`context-strength context-character-chip context-strength-${character.contextStrength}`} key={character.id}>
                <span className="context-character-name">
                  {contextCharacterName(t, character.id, character.displayName)}
                  <span className="muted small">
                    {t("segments.context.preview.targetName")} {character.targetName ? `→ ${character.targetName}` : t("segments.context.preview.unset")}
                  </span>
                </span>
                <span>{contextStrengthLabel(t, character.contextStrength)}</span>
              </span>
            ))
          ) : (
            <span className="muted small">{t("segments.context.preview.noCharacters")}</span>
          )}
        </div>
      </PreviewSection>
      <PreviewSection defaultOpen title={`${t("segments.context.preview.relations")} (${preview.matchedRelations.length})`}>
        {preview.matchedRelations.length ? (
          preview.matchedRelations.map((relation) => (
            <div className="context-preview-item" key={relation.id}>
              <strong>
                {contextCharacterName(t, relation.speakerCharacterId, relation.speakerDisplayName)} →{" "}
                {contextCharacterName(t, relation.listenerCharacterId, relation.listenerDisplayName)}
              </strong>
              <span className={`context-strength context-strength-${relation.contextStrength}`}>
                {contextStrengthLabel(t, relation.contextStrength)}
              </span>
              <span>{relation.relationLabel ?? t("segments.context.preview.relationLabelUnset")}</span>
              <span className="muted small">{relation.translationNote ?? relation.toneNote ?? t("segments.context.preview.noMemo")}</span>
            </div>
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noRelations")}</span>
        )}
      </PreviewSection>
      <PreviewSection defaultOpen title={`${t("segments.context.preview.glossary")} (${preview.glossaryHits.length})`}>
        {preview.glossaryHits.length ? (
          preview.glossaryHits.map((hit) => (
            <div className="context-preview-item" key={hit.id}>
              <strong>
                {hit.sourceTerm} → {hit.targetTerm ?? t("segments.context.preview.targetTermUnset")}
              </strong>
              <span className={`context-strength context-strength-${hit.contextStrength}`}>
                {contextStrengthLabel(t, hit.contextStrength)}
              </span>
              <span className="muted small">
                {t("segments.context.preview.matches")}: {hit.matchedSegments.reduce((total, match) => total + match.matchCount, 0)}
              </span>
              {hit.note ? <span className="muted small">{hit.note}</span> : null}
            </div>
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noGlossary")}</span>
        )}
      </PreviewSection>
      <PreviewSection defaultOpen title={`${t("segments.context.preview.workContext")} (${activeWorkContexts.length})`}>
        {activeWorkContexts.length ? (
          activeWorkContexts.map((context) => (
            <WorkContextPreviewItem context={context} key={context.id} segmentById={segmentById} t={t} />
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noNormalWorkContext")}</span>
        )}
      </PreviewSection>
      {inactiveWorkContexts.length ? (
        <PreviewSection title={`${t("segments.context.preview.inactiveWorkContext")} (${inactiveWorkContexts.length})`}>
          <span className="muted small">{t("segments.context.preview.inactiveWorkContextHelp")}</span>
          {inactiveWorkContexts.map((context) => (
            <WorkContextPreviewItem context={context} key={context.id} segmentById={segmentById} t={t} />
          ))}
        </PreviewSection>
      ) : null}
      <PreviewSection defaultOpen title={`${t("segments.context.preview.attention")} (${selectedWarnings.length})`} tone={selectedWarnings.length ? "warning" : "normal"}>
        {selectedWarnings.length ? (
          selectedWarnings.map((warning, index) => (
            <div className="context-preview-warning" key={`${warning.code}-${index}`}>
              <strong>{contextWarningLabel(t, warning.code)}</strong>
              <span>
                {warningSegmentContext(t, warning.segmentId, segmentById)}
                {formatWarningMessage(t, warning.message)}
              </span>
            </div>
          ))
        ) : (
          <span className="muted small">{t("segments.context.preview.noAttention")}</span>
        )}
      </PreviewSection>
      <PreviewSection
        title={`${t("segments.context.preview.surroundingNotes")} (${surroundingWarningGroups.length})`}
        tone={surroundingWarningGroups.length ? "subtle-warning" : "normal"}
      >
        {surroundingWarningGroups.length ? (
          <>
            <span className="muted small">{t("segments.context.preview.surroundingHelp")}</span>
            {surroundingWarningGroups.map((group) => (
              <div className="context-preview-warning context-preview-warning-subtle" key={group.segment.segmentId}>
                <strong>{surroundingWarningSegmentLabel(t, group.segment)}</strong>
                <span>{group.message}</span>
              </div>
            ))}
          </>
        ) : (
          <span className="muted small">{t("segments.context.preview.noSurroundingNotes")}</span>
        )}
      </PreviewSection>
      <PreviewSection title={`${t("segments.context.preview.diagnosticSummary")} (${preview.contextSummary.length})`}>
        {preview.contextSummary.length ? (
          preview.contextSummary.map((line, index) => <span key={`${line}-${index}`}>{line}</span>)
        ) : (
          <span className="muted small">{t("segments.context.preview.noSummary")}</span>
        )}
      </PreviewSection>
      <PreviewSection title={t("segments.context.preview.diagnosticDetails")}>
        <span className="muted small">{t("segments.context.preview.generatedAt")}: {preview.trace.generatedAt}</span>
        <span className="muted small">{t("segments.context.preview.selectedOrder")}: {preview.trace.selectedOrder}</span>
        <span className="muted small">{t("segments.context.preview.requestOrder")}: {preview.trace.requestOrderPreservedAs}</span>
      </PreviewSection>
    </div>
  );
}

function WorkContextPreviewItem({
  context,
  segmentById,
  t
}: {
  context: CoreContextPreviewResponse["matchedWorkContexts"][number];
  segmentById: Map<string, CoreContextPreviewResponse["selectedSegments"][number]>;
  t: TranslateFn;
}) {
  const displayLabels = displayIdLabelsFor(t);

  return (
    <div className="context-preview-item">
      <div className="context-preview-chip-row">
        <strong>{context.name}</strong>
        <span className={`context-strength context-strength-${context.contextStrength}`}>
          {workContextStrengthLabel(t, context.contextStrength)}
        </span>
        <span className="context-preview-chip">{workContextScopeLabel(t, context.scopeType)}</span>
        <span className="context-preview-chip">{workContextMatchScopeLabel(t, context.matchScope)}</span>
      </div>
      <span className="muted small">
        {t("segments.context.preview.status")}: {workContextStatusLabel(t, context.status)} / {t("segments.context.preview.target")}:{" "}
        {context.matchedSegmentIds.length
          ? context.matchedSegmentIds.map((segmentId) => matchedSegmentLabel(segmentId, segmentById, displayLabels)).join(", ")
          : "-"}
      </span>
      {context.summary ? <span>{context.summary}</span> : null}
      {context.toneNote ? <span className="muted small">{t("segments.context.preview.tone")}: {context.toneNote}</span> : null}
      {context.narrationNote ? <span className="muted small">{t("segments.context.preview.narration")}: {context.narrationNote}</span> : null}
      {context.translationNote ? <span className="muted small">{t("segments.context.preview.translationMemo")}: {context.translationNote}</span> : null}
    </div>
  );
}

function warningScope(
  segmentId: string | undefined,
  segmentById: Map<string, CoreContextPreviewResponse["selectedSegments"][number]>
): CoreContextPreviewResponse["selectedSegments"][number]["scope"] | "unknown" {
  if (!segmentId) {
    return "unknown";
  }

  return segmentById.get(segmentId)?.scope ?? "unknown";
}

function isUserFacingContextWarning(warning: CoreContextPreviewResponse["warnings"][number]): boolean {
  return warning.code !== "no_glossary_hits";
}

type ContextPreviewWarning = CoreContextPreviewResponse["warnings"][number];
type ContextPreviewSegment = CoreContextPreviewResponse["selectedSegments"][number];
type ContextEstimateBucket = CoreTranslationContextEstimateResponse["estimate"]["buckets"][number];

function groupedSurroundingWarnings(
  t: TranslateFn,
  warnings: ContextPreviewWarning[],
  surroundingSegments: ContextPreviewSegment[]
): Array<{ segment: ContextPreviewSegment; message: string }> {
  const warningsBySegmentId = new Map<string, ContextPreviewWarning[]>();

  for (const warning of warnings) {
    if (!warning.segmentId) {
      continue;
    }

    const segmentWarnings = warningsBySegmentId.get(warning.segmentId) ?? [];
    segmentWarnings.push(warning);
    warningsBySegmentId.set(warning.segmentId, segmentWarnings);
  }

  return surroundingSegments
    .map((segment) => {
      const segmentWarnings = warningsBySegmentId.get(segment.segmentId) ?? [];

      if (!segmentWarnings.length) {
        return undefined;
      }

      return {
        segment,
        message: combinedContextWarningMessage(t, segmentWarnings)
      };
    })
    .filter((group): group is { segment: ContextPreviewSegment; message: string } => Boolean(group));
}

function combinedContextWarningMessage(t: TranslateFn, warnings: ContextPreviewWarning[]): string {
  const hasMissingSpeaker = warnings.some((warning) => warning.code === "missing_speaker_id");
  const hasMissingListener = warnings.some((warning) => warning.code === "missing_listener_id");
  const labels = new Set<string>();

  if (hasMissingSpeaker && hasMissingListener) {
    labels.add(t("segments.context.preview.warningMissingBoth"));
  } else {
    if (hasMissingSpeaker) {
      labels.add(t("segments.context.preview.warningMissingSpeaker"));
    }

    if (hasMissingListener) {
      labels.add(t("segments.context.preview.warningMissingListener"));
    }
  }

  for (const warning of warnings) {
    if (warning.code !== "missing_speaker_id" && warning.code !== "missing_listener_id") {
      labels.add(contextWarningLabel(t, warning.code));
    }
  }

  return [...labels].join(" / ");
}

function surroundingWarningSegmentLabel(t: TranslateFn, segment: ContextPreviewSegment): string {
  return `${t("segments.context.preview.surrounding")} #${segment.sourceOrderIndex + 1}`;
}

function contextStrengthLabel(t: TranslateFn, strength: "strong" | "weak"): string {
  return strength === "strong" ? t("segments.context.preview.strong") : t("segments.context.preview.reference");
}

function workContextStrengthLabel(t: TranslateFn, strength: "strong" | "weak"): string {
  return strength === "strong" ? t("segments.context.preview.workContextStrong") : t("segments.context.preview.workContextWeak");
}

function contextWarningLabel(t: TranslateFn, code: string): string {
  const labels: Record<string, I18nKey> = {
    missing_speaker_id: "segments.context.preview.warningMissingSpeaker",
    missing_listener_id: "segments.context.preview.warningMissingListener",
    relation_not_found: "segments.context.preview.warningRelationNotFound",
    glossary_target_missing: "segments.context.preview.warningGlossaryTargetMissing",
    weak_glossary_term: "segments.context.preview.warningWeakGlossary",
    weak_relation: "segments.context.preview.warningWeakRelation",
    weak_work_context: "segments.context.preview.warningWeakWorkContext"
  };

  return labels[code] ? t(labels[code]) : t("segments.context.preview.warningGeneric");
}

function contextCharacterName(t: TranslateFn, characterId: string | null | undefined, displayName: string | null | undefined): string {
  if (displayName?.trim()) {
    return displayName;
  }

  return characterId ? t("segments.context.preview.unresolvedCharacter") : t("segments.context.preview.unset");
}

function workContextStatusLabel(t: TranslateFn, status: string): string {
  const labels: Record<string, I18nKey> = {
    raw_imported: "workContext.status.raw",
    needs_review: "workContext.status.needsReview",
    confirmed: "workContext.status.confirmed",
    manual_fixed: "workContext.status.manualFixed"
  };

  return labels[status] ? t(labels[status]) : status;
}

function workContextScopeLabel(t: TranslateFn, scopeType: CoreContextPreviewResponse["matchedWorkContexts"][number]["scopeType"]): string {
  const labels: Record<CoreContextPreviewResponse["matchedWorkContexts"][number]["scopeType"], I18nKey> = {
    project: "workContext.scope.project",
    chapter: "workContext.scope.chapter",
    scene: "workContext.scope.scene",
    selection: "workContext.scope.selection"
  };

  return t(labels[scopeType]);
}

function workContextMatchScopeLabel(
  t: TranslateFn,
  matchScope: CoreContextPreviewResponse["matchedWorkContexts"][number]["matchScope"]
): string {
  const labels: Record<CoreContextPreviewResponse["matchedWorkContexts"][number]["matchScope"], I18nKey> = {
    project: "workContext.matchScope.project",
    selected: "segments.context.preview.selectedScope",
    surrounding: "segments.context.preview.surroundingScope"
  };

  return t(labels[matchScope]);
}

function warningSegmentContext(
  t: TranslateFn,
  segmentId: string | undefined,
  segmentById: Map<string, CoreContextPreviewResponse["selectedSegments"][number]>
): string {
  if (!segmentId) {
    return "";
  }

  const segment = segmentById.get(segmentId);

  if (!segment) {
    return "";
  }

  const speaker = contextCharacterName(t, segment.speakerId, segment.speakerDisplayName);
  const listener = contextCharacterName(t, segment.listenerId, segment.listenerDisplayName);
  const scope = segment.scope === "surrounding" ? t("segments.context.preview.surrounding") : t("segments.context.preview.selectedScope");

  return `${scope} ${formatSegmentLabel(segment, undefined, displayIdLabelsFor(t))} / ${speaker} → ${listener} / `;
}

function formatWarningMessage(t: TranslateFn, message: string): string {
  return message
    .replace("segment has no speakerId", t("segments.context.preview.warningSpeakerUnsetSentence"))
    .replace("segment has no listenerId", t("segments.context.preview.warningListenerUnsetSentence"))
    .replace(/^speakerId .+ was not found in characters$/, t("segments.context.preview.warningSpeakerNotFound"))
    .replace(/^listenerId .+ was not found in characters$/, t("segments.context.preview.warningListenerNotFound"))
    .replace(/^no directed relation found for .+$/, t("segments.context.preview.warningRelationRuleMissing"))
    .replace(/^matched relation is weak or unconfirmed$/, t("segments.context.preview.warningWeakRelationSentence"))
    .replace(/^glossary term (.+) has no targetTerm$/, (_, term: string) =>
      t("segments.context.preview.warningGlossaryNoTarget", { term })
    )
    .replace(/^glossary term (.+) is weak or unconfirmed$/, (_, term: string) =>
      t("segments.context.preview.warningGlossaryWeak", { term })
    )
    .replace(/\bchar_[A-Za-z0-9_]+\b/g, t("segments.context.preview.registeredCharacter"))
    .replace(/\bseg_[A-Za-z0-9_]+\b/g, t("segments.context.preview.targetSegment"));
}

function matchedSegmentLabel(
  segmentId: string,
  segmentById: Map<string, CoreContextPreviewResponse["selectedSegments"][number]>,
  displayLabels: DisplayIdLabels
): string {
  const segment = segmentById.get(segmentId);
  return segment ? formatSegmentLabel(segment, undefined, displayLabels) : formatShortId(segmentId, displayLabels);
}

function estimateStatusLabel(status: CoreTranslationContextEstimateStatus): string {
  const labels: Record<CoreTranslationContextEstimateStatus, string> = {
    ok: "OK",
    caution: "注意",
    warning: "警告",
    too_large: "大きすぎます"
  };

  return labels[status];
}

function estimateStatusLabelI18n(t: TranslateFn, status: CoreTranslationContextEstimateStatus): string {
  const keys: Record<CoreTranslationContextEstimateStatus, I18nKey> = {
    ok: "segments.estimate.statusOk",
    caution: "segments.estimate.statusCaution",
    warning: "segments.estimate.statusWarning",
    too_large: "segments.estimate.statusTooLarge"
  };

  return t(keys[status]);
}

function estimateStatusClass(status: CoreTranslationContextEstimateStatus): string {
  const classes: Record<CoreTranslationContextEstimateStatus, string> = {
    ok: "preview-status-ready",
    caution: "preview-status-caution",
    warning: "preview-status-warning",
    too_large: "preview-status-danger"
  };

  return classes[status];
}

function translationProfileDescription(profile: CoreTranslationProfile): string {
  const descriptions: Record<CoreTranslationProfile, string> = {
    general: "バランス重視",
    novel: "地の文と文脈を重視",
    visual_novel: "会話とキャラクター性を重視",
    game: "用語と目的の明確さを重視",
    system_ui: "短く直接的なUI文言向け",
    custom: "現時点では汎用と同じ挙動です"
  };

  return descriptions[profile];
}

function translationProfileDescriptionI18n(t: TranslateFn, profile: CoreTranslationProfile): string {
  const keys: Record<CoreTranslationProfile, I18nKey> = {
    general: "segments.profileDescription.general",
    novel: "segments.profileDescription.novel",
    visual_novel: "segments.profileDescription.visualNovel",
    game: "segments.profileDescription.game",
    system_ui: "segments.profileDescription.systemUi",
    custom: "segments.profileDescription.custom"
  };

  return t(keys[profile]);
}

function translationProfileLabel(profile: CoreTranslationProfile): string {
  return TRANSLATION_PROFILE_OPTIONS.find((option) => option.value === profile)?.label ?? "汎用";
}

function translationProfileLabelI18n(t: TranslateFn, profile: CoreTranslationProfile): string {
  const keys: Record<CoreTranslationProfile, I18nKey> = {
    general: "segments.profile.general",
    novel: "segments.profile.novel",
    visual_novel: "segments.profile.visualNovel",
    game: "segments.profile.game",
    system_ui: "segments.profile.systemUi",
    custom: "segments.profile.custom"
  };

  return t(keys[profile]);
}

function translationStatusLabelForI18n(t: TranslateFn, status: NonNullable<SegmentRow["translationStatus"]> | string): string {
  const keys: Record<NonNullable<SegmentRow["translationStatus"]>, I18nKey> = {
    untranslated: "segments.status.untranslated",
    machine_translated: "segments.status.machineTranslated",
    needs_review: "segments.status.needsReview",
    reviewed: "segments.status.reviewed",
    manual_fixed: "segments.status.manualFixed",
    error: "segments.status.error"
  };

  if (status === "unknown") return t("segments.recovery.uncertain");
  return isCoreTranslationStatus(status) ? t(keys[status]) : status;
}

function segmentColumnLabel(t: TranslateFn, column: SegmentTableColumnKey): string {
  const keys: Record<SegmentTableColumnKey, I18nKey> = {
    chapter: "segments.table.chapter",
    scene: "segments.table.scene",
    status: "segments.table.status",
    speaker: "segments.table.speaker",
    listener: "segments.table.listener",
    tags: "segments.table.tags",
    source: "segments.table.source",
    translation: "segments.table.translation",
    format: "segments.table.format"
  };

  return t(keys[column]);
}

function isCoreTranslationStatus(status: string): status is NonNullable<SegmentRow["translationStatus"]> {
  return (
    status === "untranslated" ||
    status === "machine_translated" ||
    status === "needs_review" ||
    status === "reviewed" ||
    status === "manual_fixed" ||
    status === "error"
  );
}

function localizedSegmentMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "未保存": "Unsaved",
    "保存中": "Saving",
    "保存中...": "Saving...",
    "保存しました": "Saved.",
    "翻訳結果は未保存です": "Translation result is not saved.",
    "結果はまだ保存されていません": "Result is not saved yet.",
    "まだ実行していません": "Not run yet.",
    "セグメントを選択してください": "Select a segment.",
    "コンテキストは未読込です": "Context has not been loaded.",
    "サンプル翻訳は未実行です": "Sample translation has not been run.",
    "サンプル翻訳を実行中": "Running sample translation.",
    "翻訳量の目安は未計算です": "Translation size estimate has not been calculated.",
    "分割計画は未作成です": "Translation plan has not been created.",
    "翻訳実行は未開始です": "Translation run has not started.",
    "まとめてプレビューは未実行です": "Batch preview has not been run.",
    "まとめて保存は未実行です": "Batch save has not been run.",
    "並べ替え対象は未選択です": "No rows selected for reordering.",
    "キャラクター候補は未読込": "Character candidates have not been loaded.",
    "キャラクター候補を読込中": "Loading character candidates.",
    "Dashboardでプロジェクトを開いてからキャラクター候補を読込してください": "Open a project from Dashboard before loading character candidates.",
    "プロジェクトデータ表示時のみ保存できます": "Saving is available only for project data.",
    "プロジェクトデータ表示時のみ実行できます": "This action is available only for project data.",
    "プロジェクトを開いてください": "Open a project.",
    "前回のプロジェクト保存場所を復元しました。プロジェクトを開いてください": "Restored the previous project folder. Open the project to continue.",
    "実行前に翻訳計画を作成してください": "Create a translation plan before running.",
    "未翻訳行を対象にできます": "Untranslated rows can be targeted.",
    "チェックした行を選択してください": "Select checked rows.",
    "翻訳対象が変わりました。実行前に翻訳計画を作成してください": "Translation target changed. Create a translation plan before running.",
    "翻訳対象が変わりました。必要に応じて分割計画を作成してください": "Translation target changed. Create a split plan if needed.",
    "翻訳対象が変わりました。まとめてプレビューは未実行です": "Translation target changed. Batch preview has not been run.",
    "選択範囲のAI翻訳を実行中": "Running AI translation for the selected range.",
    "AI翻訳を実行中": "Running AI translation.",
    "まとめて翻訳を停止しました": "Batch translation stopped.",
    "まとめて翻訳を停止しました。必要に応じて新しい翻訳計画を作成してください": "Batch translation stopped. Create a new translation plan if needed.",
    "完了したbatchの成功分はCore側で保存されました": "Successful rows from completed batches were saved by Core.",
    "停止しました。残りを実行する場合は翻訳計画を作成してください。": "Stopped. Create a translation plan before running the remaining work.",
    "まとめて結果を読み込みました。まだ保存していません": "Batch result loaded. It has not been saved.",
    "プレビュー結果はまだ保存されていません": "Preview result has not been saved.",
    "まとめてプレビューを実行しました": "Batch preview completed.",
    "結果を読み込みました。まだ保存していません": "Result loaded. It has not been saved.",
    "翻訳結果を保存しました。一覧も更新済みです": "Translation result saved. The list is also updated.",
    "翻訳結果を保存しました。セグメント一覧の再読込は手動で確認してください": "Translation result saved. Reload the segment list manually if needed.",
    "保存できるまとめてプレビュー結果がありません": "There is no batch preview result to save.",
    "選択が変わったため保存できません。同じ行を選び直すか、再プレビューしてください": "Selection changed. Select the same rows again or preview again.",
    "まとめて保存中...": "Saving batch result...",
    "コンテキストを読み込みました": "Context loaded.",
    "コンテキストを再読み込み中": "Reloading context.",
    "コンテキストを自動読み込み中": "Loading context automatically.",
    "翻訳量の目安を計算中": "Calculating translation size estimate.",
    "翻訳量の目安を計算しました。これは安全側の概算です": "Translation size estimate calculated. This is a conservative estimate.",
    "コンテキスト上限は1以上の整数で入力してください": "Enter a context limit as an integer of 1 or greater.",
    "翻訳量の目安は20件まで選択できます。範囲を分けてください": "Estimate supports up to 20 selected segments. Split the range.",
    "AI翻訳設定の接続先を入力してください": "Enter the AI translation endpoint.",
    "AI翻訳設定のモデル名を入力してください": "Enter the AI translation model name.",
    "AI翻訳設定のAPIキーを入力してください": "Enter the AI translation API key.",
    "APIキーを入力してください。": "Enter an API key.",
    "モデル名を入力してください。": "Enter a model name.",
    "AI翻訳設定の温度は数値で入力してください": "Enter AI translation temperature as a number.",
    "AI翻訳設定のタイムアウトは整数で入力してください": "Enter AI translation timeout as an integer.",
    "プロジェクトを開くとキャラクター候補を自動読込します": "Open a project to automatically load character candidates.",
    "必要に応じて分割計画を作成してください。": "Create a split plan if needed.",
    "必要に応じて目安を計算してください。": "Calculate an estimate if needed.",
    "キャラクター候補がありません": "No character candidates.",
    "順序を変更しました。必要に応じて分割計画を作成してください": "Order changed. Create a split plan if needed.",
    "保存完了": "Saved",
    "一部保存失敗": "Some saves failed",
    "未保存プレビューあり": "Unsaved preview available",
    "選択範囲をAI翻訳中": "Translating selected range",
    "翻訳量を計算中": "Calculating translation size",
    "セグメント読込でエラーが発生しました": "Segment loading failed.",
    "保存でエラーが発生しました": "Save failed.",
    "原文を戻せませんでした": "Could not restore the source text.",
    "サンプル翻訳でエラーが発生しました": "Sample translation failed.",
    "翻訳結果の保存に失敗しました": "Could not save the translation result.",
    "キャラクター候補の読込でエラーが発生しました": "Character candidates could not be loaded.",
    "並べ替えでエラーが発生しました": "Reordering failed.",
    "コンテキスト読込でエラーが発生しました": "Context loading failed.",
    "翻訳量の目安を計算できませんでした": "Could not calculate the translation size estimate.",
    "分割計画を作成できませんでした": "Could not create the split plan.",
    "AI翻訳でエラーが発生しました": "AI translation failed.",
    "まとめてAI翻訳でエラーが発生しました": "Batch AI translation failed.",
    "このbatchは保存されませんでした": "This batch was not saved.",
    "このbatchの実行結果を確認できませんでした": "Could not confirm this batch result."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  const characterCandidateMatch = message.match(/^(\d+)件のキャラクター候補を読込$/u);
  if (characterCandidateMatch?.[1]) {
    const count = Number(characterCandidateMatch[1]);

    if (language === "en") {
      const { t } = createI18n("en");
      return t(count === 1 ? "segments.characterCandidates.loadedOne" : "segments.characterCandidates.loadedMany", { count });
    }

    return createI18n("ja").t("segments.characterCandidates.loadedMany", { count });
  }

  let localized = message;
  localized = localized.replace(/^(\d+)件中 (\d+)件を読み込みました$/, "Loaded $2 of $1.");
  localized = localized.replace(/^(\d+)件選択中$/, "$1 selected");
  localized = localized.replace(/^(\d+)件を保存しました。一覧を更新済みです$/, "$1 saved. The list is updated.");
  localized = localized.replace(/^(\d+)件のプレビュー結果を保存しました$/, "$1 preview results saved.");
  localized = localized.replace(/^(\d+)件を保存、(\d+)件は未保存です$/, "$1 saved, $2 not saved.");
  localized = localized.replace(/^(\d+)件を保存しました。(\d+)件は失敗したため、未保存プレビューとして残しています$/, "$1 saved. $2 failed and remain as unsaved previews.");
  localized = localized.replace(/^(\d+)件をAI翻訳として保存しました。確認画面でレビューしてください$/, "$1 saved as AI translations. Review them on the Review screen.");

  return localizeKnownErrorMessage(language === "en" ? "en" : "ja", localized);
}

function isTranslationConflict(error: unknown) {
  return error instanceof Error && "code" in error && (error.code === "translation_conflict" || error.code === "segment_conflict");
}

function localizedErrorMessage(language: string, error: unknown, fallback: string): string {
  if (isTranslationConflict(error)) {
    return language === "en"
      ? "The row changed elsewhere. Copy your input before reloading the row."
      : "別の画面で行が変更されたため、上書きしませんでした。必要な入力をコピーしてから再読み込みしてください。";
  }
  const message = error instanceof Error ? error.message : fallback;
  return localizedSegmentMessage(language, message);
}

function translationRunFailureSummary(
  language: string,
  savedSegments: number,
  failedBatches: number,
  action: TranslationRunAction,
  rowRefreshFailed: boolean
): string {
  if (language === "en") {
    return `${savedSegments} saved, ${failedBatches} batch${failedBatches === 1 ? "" : "es"} ${
      action === "retry" ? "still failed after retry" : "failed"
    }.${rowRefreshFailed ? " Reload the list manually if needed." : ""}`;
  }

  return `${savedSegments}件を保存、${failedBatches} batch は${action === "retry" ? "再実行後も" : ""}失敗しました${
    rowRefreshFailed ? "。一覧の再読込は手動で確認してください" : ""
  }`;
}

function translationRunSavedSummary(language: string, savedSegments: number, rowRefreshFailed: boolean): string {
  if (language === "en") {
    return `${savedSegments} saved as AI translations. Review them on the Review screen.${
      rowRefreshFailed ? " Reload the list manually if needed." : ""
    }`;
  }

  return `${savedSegments}件をAI翻訳として保存しました。確認画面でレビューしてください${
    rowRefreshFailed ? "。一覧の再読込は手動で確認してください" : ""
  }`;
}

function translationRunStoppedSummary(language: string, summary: TranslationRunStopSummary): string {
  const unstartedBatches = Math.max(0, summary.totalBatches - summary.completedBatches);

  if (language === "en") {
    const failedBatchLabel = summary.failedBatches === 1 ? "batch" : "batches";
    return `Stopped: ${summary.completedBatches} / ${summary.totalBatches} batches completed, ${summary.savedSegments} saved, ${summary.failedSegments} failed in ${summary.failedBatches} ${failedBatchLabel}, ${unstartedBatches} unstarted.${
      summary.rowRefreshFailed ? " Reload the list manually if needed." : ""
    }`;
  }

  return `停止しました: ${summary.completedBatches} / ${summary.totalBatches} batch 完了、${summary.savedSegments}件保存、失敗${summary.failedSegments}件 / ${summary.failedBatches} batch、未実行 ${unstartedBatches} batch${
    summary.rowRefreshFailed ? "。一覧の再読込は手動で確認してください" : ""
  }`;
}

function buildRunPlanTarget(
  mode: RunPlanTargetMode,
  selectedSegmentIds: string[],
  filters: CoreSegmentListFilters | undefined
): CoreTranslationRunPlanTarget | null {
  if (mode === "untranslated") {
    return { type: "untranslated" };
  }

  if (mode === "errors") {
    return { type: "filtered", filters: { translationStatus: "error" } };
  }

  if (mode === "filtered") {
    return { type: "filtered", filters: filters ?? {} };
  }

  if (selectedSegmentIds.length === 0) {
    return null;
  }

  if (mode === "range") {
    return {
      type: "range",
      startSegmentId: selectedSegmentIds[0],
      endSegmentId: selectedSegmentIds[selectedSegmentIds.length - 1]
    };
  }

  return {
    type: "segmentIds",
    segmentIds: selectedSegmentIds
  };
}

function segmentIdsFromRunPlan(response: CoreTranslationRunPlanPreviewResponse): string[] {
  const segmentIds: string[] = [];

  for (const batch of response.runPlan.batches) {
    segmentIds.push(...batch.segmentIds);
  }

  return segmentIds;
}

function normalizeTranslationRunBatchResult(
  response: CoreTranslationRunExecuteResponse,
  plannedBatch: TranslationRunClientBatch
): CoreTranslationRunExecuteBatchResult {
  const result = response.batchResults[0];

  if (!result) {
    return {
      batchIndex: plannedBatch.batchIndex,
      segmentIds: plannedBatch.segmentIds,
      displayOrderStart: plannedBatch.displayOrderStart,
      displayOrderEnd: plannedBatch.displayOrderEnd,
      status: "failed",
      savedSegmentIds: [],
      skippedSegmentIds: [],
      failedSegmentIds: plannedBatch.segmentIds,
      error: {
        code: "run_execute_empty_result",
        message: "このbatchの実行結果を確認できませんでした"
      }
    };
  }

  return {
    ...result,
    batchIndex: plannedBatch.batchIndex,
    segmentIds: plannedBatch.segmentIds,
    displayOrderStart: plannedBatch.displayOrderStart,
    displayOrderEnd: plannedBatch.displayOrderEnd
  };
}

function failedTranslationRunBatchResult(
  language: string,
  batch: TranslationRunClientBatch,
  error: unknown
): CoreTranslationRunExecuteBatchResult {
  return {
    batchIndex: batch.batchIndex,
    segmentIds: batch.segmentIds,
    displayOrderStart: batch.displayOrderStart,
    displayOrderEnd: batch.displayOrderEnd,
    status: "failed",
    savedSegmentIds: [],
    skippedSegmentIds: [],
    failedSegmentIds: [], // Only Core can confirm which rows failed and can be retried.
    error: {
      code: error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "run_execute_failed",
      message: localizedErrorMessage(language, error, "このbatchは保存されませんでした")
    }
  };
}

function aggregateTranslationRunResponse({
  project,
  batchResults,
  totalTargetSegments,
  totalBatches,
  translationProfile,
  targetMode,
  providerCalled,
  persisted,
  persistedRunMetadata
}: {
  project: CoreTranslationRunExecuteResponse["project"] | CoreTranslationRunPlanPreviewResponse["project"] | undefined;
  batchResults: CoreTranslationRunExecuteBatchResult[];
  totalTargetSegments: number;
  totalBatches: number;
  translationProfile: CoreTranslationProfile;
  targetMode: CoreTranslationRunPlanPreviewResponse["trace"]["targetMode"];
  providerCalled: boolean;
  persisted: boolean;
  persistedRunMetadata: boolean;
}): CoreTranslationRunExecuteResponse {
  const savedSegments = batchResults.reduce((total, result) => total + result.savedSegmentIds.length, 0);
  const skippedSegments = batchResults.reduce((total, result) => total + result.skippedSegmentIds.length, 0);
  const failedSegments = batchResults.reduce((total, result) => total + result.failedSegmentIds.length, 0);

  return {
    project: project ?? {
      projectId: "",
      displayName: "",
      sourceLanguage: "",
      targetLanguage: ""
    },
    runSummary: {
      totalTargetSegments,
      batchCount: totalBatches,
      succeededBatches: batchResults.filter((result) => result.status === "saved").length,
      failedBatches: batchResults.filter((result) => result.status === "failed").length,
      savedSegments,
      skippedSegments,
      failedSegments
    },
    batchResults,
    trace: {
      generatedAt: new Date().toISOString(),
      translationProfile,
      selectedOrder: "display_order",
      targetMode,
      providerCalled,
      persisted,
      persistedRunMetadata,
      persistedPrompts: false,
      persistedRawProviderResponses: false,
      apiKeyPersisted: false
    }
  };
}

function needsProgressCheck(batch: CoreTranslationRunExecuteBatchResult) {
  return ["network_error", "invalid_json_response", "invalid_response", "http_error",
    "run_execute_failed", "run_execute_empty_result", "progress_changed",
    "progress_error", "segment_conflict", "translation_conflict", "provider_timeout", "provider_connection_failed",
    "internal_error"].includes(batch.error?.code ?? "");
}

function retryableBatches(response: CoreTranslationRunExecuteResponse | null) {
  return (response?.batchResults ?? [])
    .filter(batch => batch.status === "failed" && !needsProgressCheck(batch) && batch.failedSegmentIds.length)
    .map(batch => ({ ...batch, segmentIds: batch.failedSegmentIds }));
}

function failedSegmentIdsFromTranslationRun(response: CoreTranslationRunExecuteResponse | null): string[] {
  if (!response) {
    return [];
  }

  const seen = new Set<string>();
  const segmentIds: string[] = [];

  for (const batch of retryableBatches(response)) {

    for (const segmentId of batch.segmentIds) {
      if (seen.has(segmentId)) {
        continue;
      }

      seen.add(segmentId);
      segmentIds.push(segmentId);
    }
  }

  return segmentIds;
}

function displayOrderRangeLabel(batch: { displayOrderStart: number; displayOrderEnd: number }): string {
  if (batch.displayOrderStart === batch.displayOrderEnd) {
    return `#${batch.displayOrderStart}`;
  }

  return `#${batch.displayOrderStart}〜#${batch.displayOrderEnd}`;
}

function translationStatusLabel(status: string): string {
  if (
    status === "untranslated" ||
    status === "machine_translated" ||
    status === "needs_review" ||
    status === "reviewed" ||
    status === "manual_fixed" ||
    status === "error"
  ) {
    return translationStatusLabelFor(status);
  }

  return status;
}

function providerBatchRunStatus({
  isLoadingContextEstimate,
  isLoadingProviderTranslationBatch,
  isSavingProviderTranslationBatch,
  providerBatchMessage,
  providerBatchPreview,
  providerBatchSaveMessage
}: {
  isLoadingContextEstimate: boolean;
  isLoadingProviderTranslationBatch: boolean;
  isSavingProviderTranslationBatch: boolean;
  providerBatchMessage: string;
  providerBatchPreview: BatchPreview | null;
  providerBatchSaveMessage: string;
}): { label: string; className: string } | null {
  if (isSavingProviderTranslationBatch) {
    return { label: "保存中", className: "preview-status-loading" };
  }

  if (isLoadingProviderTranslationBatch) {
    return { label: "選択範囲をAI翻訳中", className: "preview-status-loading" };
  }

  if (isLoadingContextEstimate) {
    return { label: "翻訳量を計算中", className: "preview-status-loading" };
  }

  if (providerBatchPreview?.saveFailed) {
    return { label: "一部保存失敗", className: "preview-status-warning" };
  }

  if (providerBatchSaveMessage.includes("保存しました") || providerBatchMessage.includes("保存しました")) {
    return { label: "保存完了", className: "preview-status-ready" };
  }

  if (providerBatchPreview) {
    return { label: "未保存プレビューあり", className: "preview-status-warning" };
  }

  return null;
}

function formatProviderBatchOrderSummary(t: TranslateFn, segmentOrder: string[], rowNumberBySegmentId: Map<string, number>): string {
  const orderedRowNumbers = segmentOrder
    .map((segmentId) => rowNumberBySegmentId.get(segmentId))
    .filter((rowNumber): rowNumber is number => rowNumber !== undefined);
  const count = segmentOrder.length;

  if (!orderedRowNumbers.length) {
    return t("segments.batch.orderSummaryRows", { count });
  }

  const first = orderedRowNumbers[0];
  const last = orderedRowNumbers[orderedRowNumbers.length - 1];

  if (first === last) {
    return t("segments.batch.orderSummarySingle", { first, count });
  }

  return t("segments.batch.orderSummaryRange", { first, last, count });
}

function estimateBucketLabel(key: ContextEstimateBucket["key"]): string {
  const labels: Record<ContextEstimateBucket["key"], string> = {
    selected_source_segments: "選択セグメント",
    surrounding_context: "周辺コンテキスト",
    work_context: "作品文脈",
    character_cards: "キャラクター",
    relation_cards: "関係性",
    glossary_hits: "用語",
    layer_applications: "セグメント別適用指示",
    prompt_instructions: "指示文の目安",
    provider_prompt_overhead: "Provider呼び出し上の余裕",
    provider_response_overhead: "出力・隠れ処理の余裕",
    expected_output_json: "出力JSONの目安"
  };

  return labels[key];
}

function estimateBucketLabelI18n(t: TranslateFn, key: ContextEstimateBucket["key"]): string {
  const keys: Record<ContextEstimateBucket["key"], I18nKey> = {
    selected_source_segments: "segments.estimate.bucketSelectedSource",
    surrounding_context: "segments.estimate.bucketSurrounding",
    work_context: "segments.estimate.bucketWorkContext",
    character_cards: "segments.estimate.bucketCharacters",
    relation_cards: "segments.estimate.bucketRelations",
    glossary_hits: "segments.estimate.bucketGlossary",
    layer_applications: "segments.estimate.bucketApplications",
    prompt_instructions: "segments.estimate.bucketInstructions",
    provider_prompt_overhead: "segments.estimate.bucketProviderPrompt",
    provider_response_overhead: "segments.estimate.bucketProviderResponse",
    expected_output_json: "segments.estimate.bucketOutputJson"
  };

  return t(keys[key]);
}

function estimateRecommendationLabel(recommendation: string): string {
  const labels: Record<string, string> = {
    "If preview quality drops, reduce surrounding context or selected range.":
      "翻訳品質が不安定な場合は、選択範囲または周辺コンテキストを減らしてください。",
    "Reduce selected range.": "選択範囲を減らしてください。",
    "Reduce surroundingBefore or surroundingAfter.": "周辺コンテキストの前後件数を減らしてください。",
    "Exclude weak or unconfirmed context.": "未確認の文脈を外すことを検討してください。",
    "Include only glossary hits relevant to the selected range.": "選択範囲に関係する用語だけに絞ってください。",
    "Split the range into smaller batches.": "選択範囲を小さく分けてください。"
  };

  return labels[recommendation] ?? "選択範囲や周辺情報を調整してください。";
}

function estimateRecommendationLabelI18n(t: TranslateFn, recommendation: string): string {
  const keys: Record<string, I18nKey> = {
    "If preview quality drops, reduce surrounding context or selected range.":
      "segments.estimate.recommendReduceIfQualityDrops",
    "Reduce selected range.": "segments.estimate.recommendReduceSelected",
    "Reduce surroundingBefore or surroundingAfter.": "segments.estimate.recommendReduceSurrounding",
    "Exclude weak or unconfirmed context.": "segments.estimate.recommendExcludeWeak",
    "Include only glossary hits relevant to the selected range.": "segments.estimate.recommendGlossaryRelevant",
    "Split the range into smaller batches.": "segments.estimate.recommendSplitRange"
  };

  return keys[recommendation] ? t(keys[recommendation]) : t("segments.estimate.recommendAdjust");
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("ja-JP").format(value);
}

function PreviewSection({
  children,
  defaultOpen = false,
  title,
  tone = "normal"
}: {
  children: ReactNode;
  defaultOpen?: boolean;
  title: string;
  tone?: "normal" | "warning" | "subtle-warning";
}) {
  return (
    <details className={`context-preview-section context-preview-section-${tone}`} open={defaultOpen}>
      <summary>{title}</summary>
      <div className="context-preview-section-body">{children}</div>
    </details>
  );
}

function characterCandidateOption(character: CoreCharacterDto): CharacterCandidateOption {
  return {
    id: character.id,
    displayName: character.displayName,
    targetName: character.targetName,
    shortId: formatSavedId(character.id)
  };
}

function displayNameForCharacterId(
  t: TranslateFn,
  characterId: string | null | undefined,
  fallbackLabel: string,
  characterLabelById: Map<string, string>
): string {
  if (!characterId) {
    return fallbackLabel;
  }

  return characterLabelById.get(characterId) ?? t("tagging.unresolvedCharacter", { id: formatShortId(characterId) });
}

type SegmentFilterRequestState = {
  chapter: SegmentValueFilter;
  listener: SegmentValueFilter;
  scene: SegmentValueFilter;
  search: string;
  speaker: SegmentValueFilter;
  status: SegmentStatusFilter;
  type: SegmentTypeFilter;
  format: SegmentFormatFilter;
};

function buildCoreSegmentListFilters(state: SegmentFilterRequestState): CoreSegmentListFilters | undefined {
  const filters: CoreSegmentListFilters = {};

  if (state.status !== "all") {
    filters.translationStatus = state.status;
  }

  if (state.type !== SEGMENT_FILTER_ALL) {
    filters.segmentType = state.type;
  }

  if (state.speaker === SEGMENT_FILTER_UNSET) {
    filters.speakerUnset = true;
  } else {
    const speakerId = rawValueFromSegmentFilter(state.speaker);
    if (speakerId) {
      filters.speakerId = speakerId;
    }
  }

  if (state.listener === SEGMENT_FILTER_UNSET) {
    filters.listenerUnset = true;
  } else {
    const listenerId = rawValueFromSegmentFilter(state.listener);
    if (listenerId) {
      filters.listenerId = listenerId;
    }
  }

  if (state.chapter === SEGMENT_FILTER_UNSET) {
    filters.chapterUnset = true;
  } else {
    const chapterContextId = rawValueFromSegmentFilter(state.chapter);
    if (chapterContextId) {
      filters.chapterContextId = chapterContextId;
    }
  }

  if (state.scene === SEGMENT_FILTER_UNSET) {
    filters.sceneUnset = true;
  } else {
    const sceneContextId = rawValueFromSegmentFilter(state.scene);
    if (sceneContextId) {
      filters.sceneContextId = sceneContextId;
    }
  }

  if (state.format !== SEGMENT_FILTER_ALL) {
    filters.sourceFormat = state.format;
  }

  const textSearch = state.search.trim();
  if (textSearch) {
    filters.textSearch = textSearch;
  }

  return Object.keys(filters).length ? filters : undefined;
}

function stableCoreSegmentFiltersKey(filters: CoreSegmentListFilters | undefined): string {
  if (!filters) {
    return "filters:none";
  }

  return JSON.stringify({
    chapterContextId: filters.chapterContextId ?? null,
    chapterUnset: filters.chapterUnset ?? false,
    listenerId: filters.listenerId ?? null,
    listenerUnset: filters.listenerUnset ?? false,
    sceneContextId: filters.sceneContextId ?? null,
    sceneUnset: filters.sceneUnset ?? false,
    segmentType: filters.segmentType ?? null,
    sourceFormat: filters.sourceFormat ?? null,
    speakerId: filters.speakerId ?? null,
    speakerUnset: filters.speakerUnset ?? false,
    textSearch: filters.textSearch ?? null,
    translationStatus: filters.translationStatus ?? null
  });
}

function buildCharacterSegmentFilterOptions(t: TranslateFn, characters: CharacterCandidateOption[]): SegmentFilterOption[] {
  return [
    { value: SEGMENT_FILTER_ALL, label: t("segments.filter.all") },
    { value: SEGMENT_FILTER_UNSET, label: t("segments.filter.unset") },
    ...characters.map((character) => ({
      value: segmentFilterValueFor(character.id),
      label: character.displayName
    }))
  ];
}

function buildWorkContextSegmentFilterOptions(
  t: TranslateFn,
  workContexts: CoreWorkContextDto[],
  scopeTypes: Array<CoreWorkContextDto["scopeType"]>
): SegmentFilterOption[] {
  const scopeTypeSet = new Set(scopeTypes);
  const options = workContexts
    .filter((context) =>
      scopeTypeSet.has(context.scopeType) &&
      (context.status === "confirmed" || context.status === "manual_fixed") &&
      Boolean(context.startSegmentId) &&
      Boolean(context.endSegmentId)
    )
    .map((context) => ({
      value: segmentFilterValueFor(context.id),
      label: context.name
    }));

  return [
    { value: SEGMENT_FILTER_ALL, label: t("segments.filter.all") },
    { value: SEGMENT_FILTER_UNSET, label: t("segments.filter.unset") },
    ...options
  ];
}

function segmentTypeLabel(t: TranslateFn, segmentType: CoreSegmentType): string {
  const keys: Record<CoreSegmentType, I18nKey> = {
    unknown: "segments.type.unknown",
    dialogue: "segments.type.dialogue",
    narration: "segments.type.narration",
    choice: "segments.type.choice",
    system: "segments.type.system"
  };
  return t(keys[segmentType]);
}

function mappingStatusLabel(t: TranslateFn, status: string): string {
  const keys: Record<string, I18nKey> = {
    raw_imported: "segments.mapping.rawImported",
    auto_detected: "segments.mapping.autoDetected",
    ai_suggested: "segments.mapping.aiSuggested",
    needs_review: "segments.mapping.needsReview",
    confirmed: "segments.mapping.confirmed",
    manual_fixed: "segments.mapping.manualFixed"
  };
  return t(keys[status] ?? "segments.type.unknown");
}

function validSegmentFilterValue(current: SegmentValueFilter, options: SegmentFilterOption[]): SegmentValueFilter {
  return options.some((option) => option.value === current) ? current : SEGMENT_FILTER_ALL;
}

function activeFilterSummary(
  t: TranslateFn,
  filters: Array<{ labelKey: I18nKey; value: string; options?: SegmentFilterOption[]; label?: string }>
): string {
  return filters
    .filter((filter) => filter.value !== SEGMENT_FILTER_ALL)
    .map((filter) => {
      const label = filter.label ?? filter.options?.find((option) => option.value === filter.value)?.label ?? String(filter.value);
      return `${t(filter.labelKey)}: ${label}`;
    })
    .join(" / ");
}

function segmentFilterValueFor(value: string): SegmentValueFilter {
  return `value:${value}` as SegmentValueFilter;
}

function rawValueFromSegmentFilter(filter: SegmentValueFilter): string | null {
  return filter.startsWith("value:") ? filter.slice("value:".length) : null;
}

function detailFromSegmentRow(row: SegmentRow | undefined, dataSource: SegmentDataSource): SegmentDetailView {
  if (!row) {
    if (dataSource === "core") {
      return {
        updatedBy: "プロジェクト",
        updatedAt: "-",
        statusLabel: "未設定",
        scope: "-",
        importSource: "-",
        speaker: "-",
        listener: "-",
        tags: "-",
        source: "セグメントがありません。再読み込みするか、TXTを取り込んでください。",
        translation: "-",
        workMemo: "作業メモは未接続です。",
        effectiveContext: "対象セグメントがありません。"
      };
    }

    return selectedSegmentDetail;
  }

  return {
    updatedBy: dataSource === "core" ? "プロジェクト" : selectedSegmentDetail.updatedBy,
    updatedAt: dataSource === "core" ? "-" : selectedSegmentDetail.updatedAt,
    statusLabel: row.translationStatus ? translationStatusLabelFor(row.translationStatus) : statusLabelFor(row.status),
    scope: `${row.chapter} / ${row.scene}`,
    importSource: row.importSource ?? "-",
    speaker: row.speaker,
    listener: row.listener,
    tags: row.tags.join(", "),
    source: row.source,
    translation: row.translation,
    workMemo: dataSource === "core" ? "読み込み済みデータです。作業メモは未接続です。" : selectedSegmentDetail.workMemo,
    effectiveContext:
      dataSource === "core"
        ? "コンテキストでは、読み込み済みのキャラクター・関係性・用語・作品文脈を表示します。"
        : selectedSegmentDetail.effectiveContext
  };
}

function statusLabelFor(status: WorkStatus): string {
  const labels: Record<WorkStatus, string> = {
    unset: "未設定",
    ai: "AI候補",
    confirmed: "確認済み",
    review: "要確認",
    translated: "翻訳済み",
    issue: "問題あり",
    inherited: "継承中",
    override: "上書きあり"
  };

  return labels[status];
}

function translationStatusLabelFor(status: NonNullable<SegmentRow["translationStatus"]>): string {
  const labels: Record<NonNullable<SegmentRow["translationStatus"]>, string> = {
    untranslated: "未翻訳",
    machine_translated: "AI翻訳",
    needs_review: "要確認",
    reviewed: "確認済み",
    manual_fixed: "修正済み",
    error: "エラー"
  };

  return labels[status];
}

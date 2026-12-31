import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  listCharacters,
  listSegments,
  listWorkContexts,
  updateSegment,
  type CoreCharacterDto,
  type CoreProjectDto,
  type CoreSegmentDto,
  type CoreWorkContextDto
} from "../api/coreClient";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { StatusBadge } from "../components/StatusBadge";
import { displayIdLabelsFor, useI18n, type I18nKey } from "../i18n";
import { formatSegmentLabel, formatShortId } from "../lib/displayIds";
import { coreStatusToWorkStatus } from "../lib/segmentRows";
import { DEFAULT_SEGMENT_PAGE_SIZE } from "../lib/segmentTableColumns";
import {
  TAGGING_DEFAULT_FILTERS,
  TAGGING_FILTER_ALL,
  TAGGING_FORMAT_OPTIONS,
  TAGGING_SEGMENT_TYPE_OPTIONS,
  activeTaggingFilterSummary,
  buildCharacterTaggingFilterOptions,
  buildTaggingCoreSegmentFilters,
  buildWorkContextTaggingFilterOptions,
  segmentTypeFilterLabel,
  translationStatusFilterLabel,
  validTaggingFilterValue,
  type TaggingFormatFilter,
  type TaggingSegmentFilterState,
  type TaggingStatusFilter,
  type TaggingTypeFilter,
  type TaggingValueFilter
} from "../lib/taggingSegmentFilters";
import type { CoreConnectionConfig, ScreenId } from "../types/ui";

type ListenerTaggingScreenProps = {
  advanceToNextUnset: boolean;
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
  onAdvanceToNextUnsetChange: (enabled: boolean) => void;
  onNavigate: (screen: ScreenId) => void;
  onShortcutMapChange: (shortcutMap: Record<string, string>) => void;
  shortcutMap: Record<string, string>;
  segmentPageSize?: 100 | 200 | 500;
};

type PendingAssignmentMap = Record<string, string | null>;

export function ListenerTaggingScreen({
  advanceToNextUnset,
  coreConnection,
  currentProject,
  onAdvanceToNextUnsetChange,
  onNavigate,
  onShortcutMapChange,
  shortcutMap,
  segmentPageSize = DEFAULT_SEGMENT_PAGE_SIZE
}: ListenerTaggingScreenProps) {
  const { language, t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const [segments, setSegments] = useState<CoreSegmentDto[]>([]);
  const [characters, setCharacters] = useState<CoreCharacterDto[]>([]);
  const [workContexts, setWorkContexts] = useState<CoreWorkContextDto[]>([]);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | undefined>();
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("セグメント / キャラクターは未読込");
  // Keep the read versions with the assignment even when its page is unloaded.
  const assignmentVersions = useRef(new Map<string, { expectedRevision: number; expectedInputRevision: number }>());
  const [pendingListeners, setPendingListeners] = useState<PendingAssignmentMap>({});
  const [segmentTotal, setSegmentTotal] = useState(0);
  const [projectTotal, setProjectTotal] = useState(0);
  const [segmentLimit, setSegmentLimit] = useState<number>(segmentPageSize);
  const [segmentOffset, setSegmentOffset] = useState(0);
  const [segmentFilters, setSegmentFilters] = useState<TaggingSegmentFilterState>(TAGGING_DEFAULT_FILTERS);
  const [segmentTextSearchInput, setSegmentTextSearchInput] = useState("");
  const loadedProjectPathRef = useRef<string | null>(null);
  const loadedPageSizeRef = useRef<number | null>(null);
  const segmentPageSizeRef = useRef(segmentPageSize);
  segmentPageSizeRef.current = segmentPageSize;
  const loadRequestSeqRef = useRef(0);
  const saveRequestInFlightRef = useRef(false);
  const lifecycleGenerationRef = useRef(0);

  const characterNameById = useMemo(() => {
    return new Map(characters.map((character) => [character.id, character.displayName]));
  }, [characters]);
  const shortcutActions = useMemo(() => {
    const actions = new Map<string, string | null>();

    characters.forEach((character) => {
      const key = normalizeShortcutKey(shortcutMap[character.id]);

      if (key) {
        actions.set(key, character.id);
      }
    });

    const unsetKey = normalizeShortcutKey(shortcutMap[unsetShortcutCandidateKey]);

    if (unsetKey) {
      actions.set(unsetKey, null);
    }

    return actions;
  }, [characters, shortcutMap]);
  const duplicateShortcutKeys = useMemo(() => {
    return duplicatedShortcutKeys([...characters.map((character) => shortcutMap[character.id]), shortcutMap[unsetShortcutCandidateKey]]);
  }, [characters, shortcutMap]);
  const filterOptions = useMemo(
    () => ({
      chapter: buildWorkContextTaggingFilterOptions(t, workContexts, ["chapter"]),
      scene: buildWorkContextTaggingFilterOptions(t, workContexts, ["scene", "selection"]),
      listener: buildCharacterTaggingFilterOptions(t, characters)
    }),
    [characters, t, workContexts]
  );
  const coreSegmentFilters = useMemo(
    () => buildTaggingCoreSegmentFilters(segmentFilters, "listenerId"),
    [segmentFilters]
  );
  const activeFilterSummary = useMemo(
    () =>
      activeTaggingFilterSummary(t, [
        { labelKey: "segments.filter.chapter", value: segmentFilters.chapter, options: filterOptions.chapter },
        { labelKey: "segments.filter.scene", value: segmentFilters.scene, options: filterOptions.scene },
        { labelKey: "segments.filter.listener", value: segmentFilters.assignment, options: filterOptions.listener },
        {
          labelKey: "segments.filter.status",
          value: segmentFilters.status,
          label: segmentFilters.status === TAGGING_FILTER_ALL ? t("segments.filter.all") : translationStatusFilterLabel(t, segmentFilters.status)
        },
        {
          labelKey: "segments.filter.segmentType",
          value: segmentFilters.type,
          label: segmentFilters.type === TAGGING_FILTER_ALL ? t("segments.filter.all") : segmentTypeFilterLabel(t, segmentFilters.type)
        },
        {
          labelKey: "segments.filter.format",
          value: segmentFilters.format,
          label: segmentFilters.format === TAGGING_FILTER_ALL ? t("segments.filter.all") : segmentFilters.format
        },
        {
          labelKey: "segments.filter.textSearch",
          value: segmentFilters.search ? `value:${segmentFilters.search}` : TAGGING_FILTER_ALL,
          label: segmentFilters.search
        }
      ]),
    [filterOptions, segmentFilters, t]
  );
  const selectedSegment = segments.find((segment) => segment.id === selectedSegmentId);
  const selectedSegmentIndex = selectedSegment ? segments.findIndex((segment) => segment.id === selectedSegment.id) : -1;
  const selectedSegmentTranslation = selectedSegment?.translatedText?.trim() ? selectedSegment.translatedText : null;
  const selectedSegmentPreviewText = selectedSegmentTranslation ?? selectedSegment?.sourceText;
  const selectedHasPending = selectedSegment ? hasPendingAssignment(pendingListeners, selectedSegment.id) : false;
  const selectedPendingListenerId = selectedSegment && selectedHasPending ? pendingListeners[selectedSegment.id] : undefined;
  const pendingCount = Object.keys(pendingListeners).length;
  const currentProjectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === currentProjectPath);
  const canUseCore = isProjectOpen;
  const hasLoadedCoreData = Boolean(currentProjectPath && loadedProjectPathRef.current === currentProjectPath);
  const characterCountLabel = isLoading
    ? t("tagging.status.loading")
    : hasLoadedCoreData
      ? t("tagging.characterCount", { count: characters.length })
      : t("tagging.status.notLoaded");
  const displayedMessage = localizedListenerTaggingMessage(language, message);
  const pageStart = segments.length > 0 ? segmentOffset + 1 : 0;
  const pageEnd = Math.min(segmentOffset + segments.length, segmentTotal);
  const canUsePagination = canUseCore && !isLoading && !isSaving;
  const canGoPreviousPage = segmentOffset > 0 && canUsePagination;
  const canGoNextPage = segmentOffset + segmentLimit < segmentTotal && canUsePagination;
  const hasProjectWideFilters = Boolean(coreSegmentFilters);

  useLayoutEffect(() => {
    loadedProjectPathRef.current = null;
    loadedPageSizeRef.current = null;
    setIsLoading(false);
    setIsSaving(false);
    return () => {
      lifecycleGenerationRef.current += 1;
      loadRequestSeqRef.current += 1;
      saveRequestInFlightRef.current = false;
    };
  }, [currentProjectPath, coreConnection.baseUrl, coreConnection.token]);

  useEffect(() => {
    loadedProjectPathRef.current = null;
    setIsLoading(false);
    setIsSaving(false);
    setSegments([]);
    setCharacters([]);
    setWorkContexts([]);
    setSelectedSegmentId(undefined);
    assignmentVersions.current.clear();
    setPendingListeners({});
    setSegmentTotal(0);
    setProjectTotal(0);
    setSegmentLimit(segmentPageSize);
    setSegmentOffset(0);
    setSegmentFilters(TAGGING_DEFAULT_FILTERS);
    setSegmentTextSearchInput("");
    loadRequestSeqRef.current += 1;
    setMessage(
      currentProjectPath
        ? "Dashboardでプロジェクトを開くと受話者タグ付け対象を自動読込します"
        : "Dashboardでプロジェクトを作成または開いてください"
    );
  }, [currentProjectPath]);

  useEffect(() => {
    setSegmentFilters((current) => ({
      ...current,
      assignment: validTaggingFilterValue(current.assignment, filterOptions.listener),
      chapter: validTaggingFilterValue(current.chapter, filterOptions.chapter),
      scene: validTaggingFilterValue(current.scene, filterOptions.scene)
    }));
  }, [filterOptions]);

  const loadCoreData = async (
    successMessage = "受話者タグ付け対象を読み込みました",
    nextOffset = segmentOffset,
    nextFilters = coreSegmentFilters,
    selectionMode: "first" | "clear" | "preserve" = "first",
    refreshMetadata = loadedProjectPathRef.current !== currentProjectPath
  ) => {
    if (saveRequestInFlightRef.current) return;
    const projectPath = currentProjectPath;
    const requestSeq = loadRequestSeqRef.current + 1;
    loadRequestSeqRef.current = requestSeq;
    const requestedPageSize = segmentPageSize;
    const isCurrentRequest = () =>
      loadRequestSeqRef.current === requestSeq && segmentPageSizeRef.current === requestedPageSize;

    if (!projectPath) {
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    if (!isProjectOpen) {
      setMessage("Dashboardでプロジェクトを開いてから受話者タグ付け対象を読み込んでください");
      return;
    }

    setIsLoading(true);
    setMessage("読み込み中");

    try {
      const metadataPromise = refreshMetadata
        ? Promise.all([
            listCharacters(coreConnection, { projectPath }),
            listWorkContexts(coreConnection, { projectPath })
          ])
        : Promise.resolve(null);
      const [segmentResponse, metadataResponse] = await Promise.all([
        listSegments(coreConnection, { projectPath, limit: requestedPageSize, offset: Math.max(0, nextOffset), filters: nextFilters }),
        metadataPromise
      ]);

      if (!isCurrentRequest()) {
        return;
      }

      loadedProjectPathRef.current = projectPath;
      loadedPageSizeRef.current = requestedPageSize;
      setSegments(segmentResponse.segments);
      if (metadataResponse) {
        const [characterResponse, workContextResponse] = metadataResponse;
        setCharacters(characterResponse.characters);
        setWorkContexts(workContextResponse.workContexts);
      }
      setSegmentTotal(segmentResponse.total);
      setProjectTotal(segmentResponse.projectTotal);
      setSegmentLimit(segmentResponse.limit);
      setSegmentOffset(segmentResponse.offset);
      setSelectedSegmentId((current) => {
        if (selectionMode === "clear") {
          return undefined;
        }

        if (selectionMode === "preserve" && current && segmentResponse.segments.some((segment) => segment.id === current)) {
          return current;
        }

        return segmentResponse.segments[0]?.id;
      });
      setMessage(
        `${successMessage}: セグメント${segmentResponse.segments.length}件 / キャラクター${
          metadataResponse ? metadataResponse[0].characters.length : characters.length
        }件`
      );
    } catch (error) {
      if (isCurrentRequest()) {
        setMessage(error instanceof Error ? error.message : "読込でエラーが発生しました");
      }
    } finally {
      if (isCurrentRequest()) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    const projectPath = currentProjectPath;

    if (!isProjectOpen || !projectPath || saveRequestInFlightRef.current ||
        (loadedProjectPathRef.current === projectPath && loadedPageSizeRef.current === segmentPageSize)) {
      return;
    }

    void loadCoreData("自動読み込みしました", 0, coreSegmentFilters, "first");
  }, [currentProject?.projectPath, currentProjectPath, isProjectOpen, coreConnection.baseUrl, coreConnection.token, segmentPageSize, isSaving]);

  const applyFilterChange = async (overrides: Partial<TaggingSegmentFilterState>) => {
    if (saveRequestInFlightRef.current) return;
    const nextState = { ...segmentFilters, ...overrides };
    const nextFilters = buildTaggingCoreSegmentFilters(nextState, "listenerId");
    setSegmentFilters(nextState);
    setSegmentOffset(0);
    setSelectedSegmentId(undefined);
    await loadCoreData("絞り込みを更新しました", 0, nextFilters, "clear", false);
  };

  const applyTextSearch = async () => {
    if (saveRequestInFlightRef.current) return;
    const nextSearch = segmentTextSearchInput.trim();
    await applyFilterChange({ search: nextSearch });
  };

  const clearTextSearch = async () => {
    if (saveRequestInFlightRef.current) return;
    if (!segmentTextSearchInput.trim() && !segmentFilters.search) {
      return;
    }

    setSegmentTextSearchInput("");
    await applyFilterChange({ search: "" });
  };

  const loadPage = async (nextOffset: number) => {
    if (saveRequestInFlightRef.current) return;
    setSelectedSegmentId(undefined);
    await loadCoreData("ページを読み込みました", Math.max(0, nextOffset), coreSegmentFilters, "clear", false);
  };

  const refreshSegmentsAfterSave = async (successMessage: string, generation: number) => {
    const requestSeq = ++loadRequestSeqRef.current;
    const requestedPageSize = segmentPageSizeRef.current;
    const isCurrent = () => generation === lifecycleGenerationRef.current && requestSeq === loadRequestSeqRef.current &&
      requestedPageSize === segmentPageSizeRef.current;
    try {
      let response = await listSegments(coreConnection, {
        projectPath: coreConnection.projectPath,
        limit: requestedPageSize,
        offset: segmentLimit === requestedPageSize ? segmentOffset : 0,
        filters: coreSegmentFilters
      });

      if (!isCurrent()) return;
      if (!response.segments.length && response.total > 0 && response.offset > 0) {
        const lastPageOffset = Math.max(0, Math.floor((response.total - 1) / response.limit) * response.limit);
        response = await listSegments(coreConnection, {
          projectPath: coreConnection.projectPath,
          limit: requestedPageSize,
          offset: lastPageOffset,
          filters: coreSegmentFilters
        });
      }

      if (!isCurrent()) return;
      setSegments(response.segments);
      loadedPageSizeRef.current = requestedPageSize;
      setSegmentTotal(response.total);
      setProjectTotal(response.projectTotal);
      setSegmentLimit(response.limit);
      setSegmentOffset(response.offset);
      setSelectedSegmentId(undefined);
      setMessage(successMessage);
    } catch {
      if (!isCurrent()) return;
      setMessage(`${successMessage}。一覧の再読み込みに失敗しました。必要なら再読み込みしてください。`);
    }
  };

  const selectSegment = (segmentId: string) => {
    if (saveRequestInFlightRef.current) return;
    setSelectedSegmentId(segmentId);
  };

  const assignPendingListener = (listenerId: string | null) => {
    if (saveRequestInFlightRef.current) return;
    if (!selectedSegment) {
      setMessage("受話者を設定するセグメントを選択してください");
      return;
    }

    if (!hasPendingAssignment(pendingListeners, selectedSegment.id)) {
      assignmentVersions.current.set(selectedSegment.id, {
        expectedRevision: selectedSegment.translationRevision ?? 0,
        expectedInputRevision: selectedSegment.inputRevision ?? 0
      });
    }
    const nextPending = { ...pendingListeners, [selectedSegment.id]: listenerId };
    const nextSegmentId = advanceToNextUnset
      ? nextUnsetSegmentIdAfter(segments, selectedSegment.id, "listenerId", nextPending)
      : nextSegmentIdAfter(segments, selectedSegment.id);

    setPendingListeners(nextPending);
    setSelectedSegmentId(nextSegmentId ?? selectedSegment.id);
    setMessage(
      `仮割り当て: ${characterLabel(t, listenerId, characterNameById)}。${nextSegmentId ? "次の未設定行へ移動しました。" : ""}最後にまとめて保存してください。`
    );
  };

  const discardPendingListeners = () => {
    if (saveRequestInFlightRef.current) return;
    if (!pendingCount) {
      setMessage("未保存の割り当てはありません");
      return;
    }

    assignmentVersions.current.clear();
    setPendingListeners({});
    setMessage("未保存の割り当てを破棄しました");
  };

  const savePendingListeners = async () => {
    if (saveRequestInFlightRef.current || isLoading) return;
    if (!canUseCore) {
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    const entries = Object.entries(pendingListeners);

    if (!entries.length) {
      setMessage("未保存の割り当てはありません");
      return;
    }

    saveRequestInFlightRef.current = true;
    const generation = lifecycleGenerationRef.current;
    const isCurrentSave = () => generation === lifecycleGenerationRef.current;
    loadRequestSeqRef.current += 1;
    setIsLoading(false);
    setIsSaving(true);
    setMessage("未保存の受話者割り当てを保存中");

    const versions = new Map(assignmentVersions.current);
    const remaining: PendingAssignmentMap = { ...pendingListeners };
    const updatedSegments: CoreSegmentDto[] = [];

    try {
      for (const [segmentId, listenerId] of entries) {
        const original = versions.get(segmentId);
        if (!original) throw new Error(t("segments.recovery.changed"));
        const response = await updateSegment(coreConnection, {
          ...original,
          projectPath: coreConnection.projectPath,
          segmentId,
          listenerId
        });

        updatedSegments.push(response.segment);
        delete remaining[segmentId];
      }

      if (!isCurrentSave()) return;
      setSegments((current) => applyUpdatedSegments(current, updatedSegments));
      assignmentVersions.current.clear();
      setPendingListeners({});
      await refreshSegmentsAfterSave(`${entries.length}件の受話者割り当てを保存しました`, generation);
    } catch (error) {
      if (!isCurrentSave()) return;
      setSegments((current) => applyUpdatedSegments(current, updatedSegments));
      setPendingListeners(remaining);
      setMessage(
        `一部の保存に失敗しました。保存済み${updatedSegments.length}件 / 未保存${Object.keys(remaining).length}件。${
          error instanceof Error ? error.message : "保存でエラーが発生しました"
        }`
      );
    } finally {
      if (isCurrentSave()) {
        saveRequestInFlightRef.current = false;
        setIsSaving(false);
      }
    }
  };

  const setShortcutKey = (candidateKey: string, key: string) => {
    const nextShortcutMap = { ...shortcutMap };

    if (key) {
      nextShortcutMap[candidateKey] = key;
    } else {
      delete nextShortcutMap[candidateKey];
    }

    onShortcutMapChange(nextShortcutMap);
  };

  const moveToNextUnsetListener = () => {
    if (saveRequestInFlightRef.current) return;
    if (!selectedSegment) {
      setMessage("セグメントがありません。再読み込みしてください");
      return;
    }

    const nextSegmentId = nextUnsetSegmentIdAfter(segments, selectedSegment.id, "listenerId", pendingListeners);

    if (!nextSegmentId) {
      setMessage("この後ろに受話者未設定の行はありません");
      return;
    }

    selectSegment(nextSegmentId);
    setMessage("次の受話者未設定行へ移動しました");
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isLoading || isSaving || !selectedSegment || isShortcutBlockedTarget(event.target)) {
        return;
      }

      if (event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        selectSegment(adjacentSegmentId(segments, selectedSegment.id, event.key === "ArrowDown" ? 1 : -1));
        return;
      }

      if (event.key === "Enter" && pendingCount > 0) {
        event.preventDefault();
        void savePendingListeners();
        return;
      }

      const key = normalizeShortcutKey(event.key);

      if (!key || !shortcutActions.has(key)) {
        return;
      }

      event.preventDefault();
      assignPendingListener(shortcutActions.get(key) ?? null);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [advanceToNextUnset, isLoading, isSaving, pendingCount, pendingListeners, selectedSegment, segments, shortcutActions]);

  return (
    <>
      <ScreenHeader
        title={t("listenerTagging.title")}
        copy={t("listenerTagging.copy")}
        actions={
          <>
            <button disabled={isLoading || isSaving || !canUseCore} onClick={() => loadCoreData("再読み込みしました", segmentOffset, coreSegmentFilters, "preserve", true)} type="button">
              {t("tagging.action.reload")}
            </button>
            <button disabled={isSaving || !selectedSegment} onClick={moveToNextUnsetListener} type="button">
              {t("tagging.action.nextUnset")}
            </button>
            <button className="primary-button" onClick={() => onNavigate("relations")} type="button">
              {t("listenerTagging.action.relations")}
            </button>
          </>
        }
      />
      <div className="core-read-bar">
        <span className={`connection-pill connection-${canUseCore ? "connected" : "unchecked"}`}>
          {canUseCore ? t("tagging.project.open") : currentProjectPath ? t("tagging.project.notOpen") : t("tagging.project.unset")}
        </span>
        <span className="muted small">{displayedMessage}</span>
        <span className="muted small">
          {duplicateShortcutKeys.length
            ? t("tagging.shortcut.duplicate", { keys: duplicateShortcutKeys.join(", ") })
            : t("tagging.shortcut.help")}
        </span>
      </div>
      <div className="filter-bar">
        <span className="muted small">{t("segments.filter.projectWideHelp")}</span>
        <label>
          {t("segments.filter.chapter")}
          <select
            disabled={isLoading || isSaving || !canUseCore}
            onChange={(event) => void applyFilterChange({ chapter: event.target.value as TaggingValueFilter })}
            value={segmentFilters.chapter}
          >
            {filterOptions.chapter.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.scene")}
          <select
            disabled={isLoading || isSaving || !canUseCore}
            onChange={(event) => void applyFilterChange({ scene: event.target.value as TaggingValueFilter })}
            value={segmentFilters.scene}
          >
            {filterOptions.scene.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.listener")}
          <select
            disabled={isLoading || isSaving || !canUseCore}
            onChange={(event) => void applyFilterChange({ assignment: event.target.value as TaggingValueFilter })}
            value={segmentFilters.assignment}
          >
            {filterOptions.listener.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.status")}
          <select
            disabled={isLoading || isSaving || !canUseCore}
            onChange={(event) => void applyFilterChange({ status: event.target.value as TaggingStatusFilter })}
            value={segmentFilters.status}
          >
            <option value={TAGGING_FILTER_ALL}>{t("segments.filter.all")}</option>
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
            disabled={isLoading || isSaving || !canUseCore}
            onChange={(event) => void applyFilterChange({ type: event.target.value as TaggingTypeFilter })}
            value={segmentFilters.type}
          >
            <option value={TAGGING_FILTER_ALL}>{t("segments.filter.all")}</option>
            {TAGGING_SEGMENT_TYPE_OPTIONS.map((option) => (
              <option key={option} value={option}>{segmentTypeFilterLabel(t, option)}</option>
            ))}
          </select>
        </label>
        <label>
          {t("segments.filter.format")}
          <select
            disabled={isLoading || isSaving || !canUseCore}
            onChange={(event) => void applyFilterChange({ format: event.target.value as TaggingFormatFilter })}
            value={segmentFilters.format}
          >
            <option value={TAGGING_FILTER_ALL}>{t("segments.filter.all")}</option>
            {TAGGING_FORMAT_OPTIONS.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
        <label className="segment-search-filter">
          {t("segments.filter.textSearch")}
          <input
            disabled={isLoading || isSaving || !canUseCore}
            maxLength={200}
            onChange={(event) => setSegmentTextSearchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void applyTextSearch();
              }
            }}
            placeholder={t("segments.filter.textSearchPlaceholder")}
            value={segmentTextSearchInput}
          />
        </label>
        <button
          className="compact-secondary-button"
          disabled={isLoading || isSaving || !canUseCore}
          onClick={() => void applyTextSearch()}
          type="button"
        >
          {t("segments.filter.applySearch")}
        </button>
        {segmentTextSearchInput.trim() || segmentFilters.search ? (
          <button
            aria-label={t("segments.filter.clearSearchLabel")}
            className="compact-secondary-button"
            disabled={isLoading || isSaving || !canUseCore}
            onClick={() => void clearTextSearch()}
            type="button"
          >
            {t("segments.filter.clearSearch")}
          </button>
        ) : null}
      </div>
      <div className="layout-grid grid-2">
        <Panel
          title={t("listenerTagging.candidates")}
          meta={<span className="muted small">{t("tagging.candidateMeta", { candidates: characterCountLabel, pending: pendingCount })}</span>}
        >
          <label className="checkbox-row">
            <input
              checked={advanceToNextUnset}
              onChange={(event) => onAdvanceToNextUnsetChange(event.target.checked)}
              type="checkbox"
            />
            <span>{t("listenerTagging.advanceAfterAssign")}</span>
          </label>
          <p className="muted small">{t("tagging.temporaryHelp")}</p>
          <div className="inline-toolbar">
            <button className="primary-button" disabled={isLoading || isSaving || !pendingCount || !canUseCore} onClick={() => void savePendingListeners()} type="button">
              {isSaving ? t("tagging.action.saving") : t("tagging.action.saveAll")}
            </button>
            <button disabled={isSaving || !pendingCount} onClick={discardPendingListeners} type="button">
              {t("tagging.action.discard")}
            </button>
            <span className="preview-status-pill preview-status-warning">{t("tagging.unsavedAssignments", { count: pendingCount })}</span>
          </div>
          <div className="shortcut-grid">
            {characters.map((character) => (
              <div className={`shortcut-item ${selectedPendingListenerId === character.id ? "shortcut-item-pending" : ""}`} key={character.id}>
                <button
                  aria-pressed={selectedPendingListenerId === character.id}
                  disabled={isSaving || !selectedSegment}
                  onClick={() => assignPendingListener(character.id)}
                  type="button"
                >
                  {character.displayName}
                </button>
                <span className="muted small">{character.targetName ? t("tagging.targetName", { name: character.targetName }) : t("tagging.targetNameUnset")}</span>
                <input
                  aria-label={`${character.displayName} shortcut`}
                  className="input shortcut-key-input"
                  maxLength={1}
                  onChange={(event) => {
                    const key = normalizeShortcutKey(event.target.value);
                    setShortcutKey(character.id, key);
                  }}
                  placeholder="key"
                  value={shortcutMap[character.id] ?? ""}
                />
              </div>
            ))}
            <div className={`shortcut-item ${selectedHasPending && selectedPendingListenerId === null ? "shortcut-item-pending" : ""}`}>
              <button
                aria-pressed={selectedHasPending && selectedPendingListenerId === null}
                disabled={isSaving || !selectedSegment}
                onClick={() => assignPendingListener(null)}
                type="button"
              >
                {t("tagging.unset")}
              </button>
              <span className="muted small">{t("listenerTagging.clearRole")}</span>
              <input
                aria-label="unset listener shortcut"
                className="input shortcut-key-input"
                maxLength={1}
                onChange={(event) => setShortcutKey(unsetShortcutCandidateKey, normalizeShortcutKey(event.target.value))}
                placeholder="key"
                value={shortcutMap[unsetShortcutCandidateKey] ?? ""}
              />
            </div>
          </div>
          {!isLoading && hasLoadedCoreData && !characters.length ? (
            <div className="human-note-copy">{t("tagging.noCharacters")}</div>
          ) : null}
        </Panel>
        <Panel title={t("tagging.selectedRow")}>
          {selectedSegment ? (
            <div className="field-grid">
              <div className="field-label">{t("tagging.field.segment")}</div>
              <div>
                {formatSegmentLabel(
                  {
                    sourceText: selectedSegment.sourceText,
                    sourceOrderIndex: segmentDisplayNumber(selectedSegment, selectedSegmentIndex, segmentOffset) - 1
                  },
                  undefined,
                  displayLabels
                )}
              </div>
              <div className="field-label">{t("speakerTagging.currentSpeaker")}</div>
              <div>{characterLabel(t, selectedSegment.speakerId, characterNameById)}</div>
              <div className="field-label">{t("listenerTagging.currentListener")}</div>
              <div>{characterLabel(t, selectedSegment.listenerId, characterNameById)}</div>
              <div className="field-label">{t("tagging.field.pendingAssignment")}</div>
              <div>
                {!selectedHasPending ? (
                  <span className="muted small">{t("tagging.noUnsavedForRow")}</span>
                ) : (
                  <>
                    {characterLabel(t, selectedPendingListenerId ?? null, characterNameById)}
                    <span className="preview-status-pill preview-status-warning">{t("tagging.unsaved")}</span>
                  </>
                )}
              </div>
              <div className="field-label">
                {selectedSegmentTranslation ? t("tagging.field.translation") : t("tagging.field.source")}
              </div>
              <div>{selectedSegmentPreviewText}</div>
            </div>
          ) : (
            <div className="human-note-copy">{segments.length ? t("tagging.empty.noSelection") : t("tagging.empty.noSegments")}</div>
          )}
        </Panel>
        <Panel
          title={t("listenerTagging.targets")}
          meta={
            <span className="muted small">
              {segmentTotal > 0 ? `${t("segments.list.pageRange", { start: pageStart, end: pageEnd, total: segmentTotal })} / ` : ""}
              {hasProjectWideFilters
                ? t("segments.list.projectFilterCount", { filtered: segmentTotal, total: projectTotal })
                : t("segments.list.count", { count: segments.length })}
              {activeFilterSummary
                ? ` / ${t("segments.list.activeFilters", { filters: activeFilterSummary })}`
                : ""}
            </span>
          }
        >
          {segmentTotal > segmentLimit ? (
            <div className="pagination-toolbar">
              <span className="muted small">
                {t("segments.list.pageRange", { start: pageStart, end: pageEnd, total: segmentTotal })}
              </span>
              <button
                className="pagination-button"
                disabled={!canGoPreviousPage}
                onClick={() => void loadPage(segmentOffset - segmentLimit)}
                type="button"
              >
                {t("shared.pagination.previous")}
              </button>
              <button
                className="pagination-button"
                disabled={!canGoNextPage}
                onClick={() => void loadPage(segmentOffset + segmentLimit)}
                type="button"
              >
                {t("shared.pagination.next")}
              </button>
            </div>
          ) : null}
          <div className="table-wrap">
            <table className="tagging-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t("tagging.table.status")}</th>
                  <th>{t("tagging.table.speaker")}</th>
                  <th>{t("tagging.table.listener")}</th>
                  <th>{t("tagging.table.source")}</th>
                </tr>
              </thead>
              <tbody>
                {segments.map((segment, index) => (
                  <tr
                    className={segment.id === selectedSegment?.id ? "selected" : ""}
                    key={segment.id}
                    onClick={() => selectSegment(segment.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        selectSegment(segment.id);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                  >
                    <td>{segmentDisplayNumber(segment, index, segmentOffset)}</td>
                    <td><StatusBadge status={coreStatusToWorkStatus(segment.mappingStatus, segment.translationStatus)} /></td>
                    <td>{characterLabel(t, segment.speakerId, characterNameById)}</td>
                    <td>
                      {characterLabel(t, effectiveSegmentCharacterId(segment, "listenerId", pendingListeners), characterNameById)}
                      {hasPendingAssignment(pendingListeners, segment.id) ? (
                        <span className="preview-status-pill preview-status-warning">{t("tagging.unsaved")}</span>
                      ) : null}
                    </td>
                    <td>{segment.sourceText}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function characterLabel(t: TranslateFn, characterId: string | null | undefined, characterNameById: Map<string, string>): string {
  if (!characterId) {
    return t("tagging.unset");
  }

  return characterNameById.get(characterId) ?? t("tagging.unresolvedCharacter", { id: formatShortId(characterId) });
}

function nextSegmentIdAfter(segments: CoreSegmentDto[], currentSegmentId: string): string | undefined {
  const currentIndex = segments.findIndex((segment) => segment.id === currentSegmentId);

  if (currentIndex === -1 || currentIndex >= segments.length - 1) {
    return undefined;
  }

  return segments[currentIndex + 1].id;
}

function adjacentSegmentId(segments: CoreSegmentDto[], currentSegmentId: string, direction: -1 | 1): string {
  const currentIndex = segments.findIndex((segment) => segment.id === currentSegmentId);

  if (currentIndex === -1) {
    return segments[0]?.id ?? currentSegmentId;
  }

  const nextIndex = Math.max(0, Math.min(segments.length - 1, currentIndex + direction));

  return segments[nextIndex]?.id ?? currentSegmentId;
}

function nextUnsetSegmentIdAfter(
  segments: CoreSegmentDto[],
  currentSegmentId: string,
  field: "speakerId" | "listenerId",
  pendingAssignments: PendingAssignmentMap = {}
): string | undefined {
  const currentIndex = segments.findIndex((segment) => segment.id === currentSegmentId);

  if (currentIndex === -1 || currentIndex >= segments.length - 1) {
    return undefined;
  }

  return segments
    .slice(currentIndex + 1)
    .find((segment) => isUnsetSegmentField(effectiveSegmentCharacterId(segment, field, pendingAssignments)))?.id;
}

function isUnsetSegmentField(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === "";
}

function hasPendingAssignment(pendingAssignments: PendingAssignmentMap, segmentId: string): boolean {
  return Object.prototype.hasOwnProperty.call(pendingAssignments, segmentId);
}

function effectiveSegmentCharacterId(
  segment: CoreSegmentDto,
  field: "speakerId" | "listenerId",
  pendingAssignments: PendingAssignmentMap
): string | null | undefined {
  return hasPendingAssignment(pendingAssignments, segment.id) ? pendingAssignments[segment.id] : segment[field];
}

function applyUpdatedSegments(segments: CoreSegmentDto[], updatedSegments: CoreSegmentDto[]): CoreSegmentDto[] {
  if (!updatedSegments.length) {
    return segments;
  }

  const updatedById = new Map(updatedSegments.map((segment) => [segment.id, segment]));
  return segments.map((segment) => updatedById.get(segment.id) ?? segment);
}

function segmentDisplayNumber(segment: CoreSegmentDto, index: number, offset: number): number {
  return segment.displayOrder > 0 ? segment.displayOrder : offset + index + 1;
}

function normalizeShortcutKey(value: string | undefined): string {
  const rawKey = (value ?? "").trim().toLowerCase();

  if (blockedShortcutKeys.has(rawKey) || rawKey.length !== 1) {
    return "";
  }

  const key = rawKey.slice(-1);

  if (!key || key === " " || blockedShortcutKeys.has(key)) {
    return "";
  }

  return key;
}

function duplicatedShortcutKeys(values: Array<string | undefined>): string[] {
  const counts = new Map<string, number>();

  values.forEach((value) => {
    const key = normalizeShortcutKey(value);

    if (key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  });

  return [...counts.entries()].filter(([, count]) => count > 1).map(([key]) => key);
}

function isShortcutBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName) || target.isContentEditable;
}

const unsetShortcutCandidateKey = "__unset__";
const blockedShortcutKeys = new Set(["escape", "tab", "enter", "backspace", "delete"]);

function localizedListenerTaggingMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "セグメント / キャラクターは未読込": "Segments / characters are not loaded.",
    "Dashboardでプロジェクトを開くと受話者タグ付け対象を自動読込します": "Open a project on the Dashboard to load listener tagging targets automatically.",
    "Dashboardでプロジェクトを作成または開いてください": "Create or open a project on the Dashboard.",
    "受話者タグ付け対象を読み込みました": "Listener tagging targets loaded.",
    "Dashboardでプロジェクトを開いてから受話者タグ付け対象を読み込んでください": "Open a project on the Dashboard before loading listener tagging targets.",
    "読み込み中": "Loading...",
    "自動読み込みしました": "Loaded automatically.",
    "再読み込みしました": "Reloaded.",
    "絞り込みを更新しました": "Filters updated.",
    "ページを読み込みました": "Page loaded.",
    "読込でエラーが発生しました": "Failed to load.",
    "受話者を設定するセグメントを選択してください": "Select a segment before setting a listener.",
    "未保存の割り当てはありません": "No unsaved assignments.",
    "未保存の割り当てを破棄しました": "Discarded unsaved assignments.",
    "未保存の受話者割り当てを保存中": "Saving unsaved listener assignments...",
    "セグメントがありません。再読み込みしてください": "No segments are available. Reload segments.",
    "この後ろに受話者未設定の行はありません": "No later rows have an unset listener.",
    "次の受話者未設定行へ移動しました": "Moved to the next row with an unset listener.",
    "保存でエラーが発生しました": "Failed to save."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  let localized = message;
  localized = localized.replace(
    /^(.+): セグメント(\d+)件 \/ キャラクター(\d+)件$/,
    (_match, prefix: string, segments: string, characters: string) =>
      `${localizedListenerTaggingMessage(language, prefix)}: ${segments} segments / ${characters} characters`
  );
  localized = localized.replace(
    /^仮割り当て: (.+)。(.+)?最後にまとめて保存してください。$/,
    (_match, name: string, moved: string | undefined) =>
      `Temporary assignment: ${name}. ${moved ? "Moved to the next unset row. " : ""}Save all to apply it.`
  );
  localized = localized.replace(/^(\d+)件の受話者割り当てを保存しました$/, "Saved $1 listener assignments.");
  localized = localized.replace(
    /^(\d+)件の受話者割り当てを保存しました。一覧の再読み込みに失敗しました。必要なら再読み込みしてください。$/,
    "Saved $1 listener assignments. Could not reload the list. Reload if needed."
  );
  localized = localized.replace(
    /^一部の保存に失敗しました。保存済み(\d+)件 \/ 未保存(\d+)件。(.*)$/,
    "Some assignments failed to save. Saved $1 / unsaved $2. $3"
  );

  return localized;
}

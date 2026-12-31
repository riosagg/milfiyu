import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import {
  isCoreNetworkError,
  listCharacters,
  listSegments,
  listTranslations,
  restoreTranslation,
  translationHistory,
  type TranslationHistoryEntry,
  updateTranslation,
  type CoreProjectDto,
  type CoreSegmentDto,
  type CoreSourceRef,
  type CoreTranslationDto,
  type CoreTranslationStatus
} from "../api/coreClient";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { isFormatTag, normalizeFormatTag, visibleFormatTags, visibleSemanticTags } from "../components/SegmentTable";
import { useI18n, type I18nKey } from "../i18n";
import { formatShortId } from "../lib/displayIds";
import { coreSegmentToRow, formatSegmentSceneLabel } from "../lib/segmentRows";
import { logDiagnostic, safeErrorDetails, safePathLabel, warnDiagnostic } from "../lib/safeDiagnostics";
import type { CoreConnectionConfig, SegmentRow } from "../types/ui";

export type ReviewScreenHandle = { requestLeave: (proceed: () => void) => void };
type ReviewPrompt =
  | { kind: "leave"; proceed: () => void }
  | { kind: "delete"; proceed?: () => void }
  | { kind: "restore"; id: number }
  | { kind: "clear" };

type ReviewScreenProps = {
  ref?: Ref<ReviewScreenHandle>;
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
};

type MessageState = {
  kind: "idle" | "success" | "warning" | "error";
  text: string;
};

type ReviewValueFilter = "__all" | "__unset" | `value:${string}`;
type ReviewStatusFilter = "all" | CoreTranslationStatus;
type ReviewFilters = {
  chapter: ReviewValueFilter;
  format: ReviewValueFilter;
  listener: ReviewValueFilter;
  scene: ReviewValueFilter;
  search: string;
  speaker: ReviewValueFilter;
  status: ReviewStatusFilter;
  tag: ReviewValueFilter;
};

type ReviewFilterOption = {
  label: string;
  value: ReviewValueFilter;
};
type ReviewLoadReason = "manual-reload" | "page" | "screen-or-status";

const translationStatuses: CoreTranslationStatus[] = [
  "untranslated",
  "machine_translated",
  "needs_review",
  "reviewed",
  "manual_fixed",
  "error"
];

const translationStatusClasses: Record<CoreTranslationStatus, string> = {
  untranslated: "status-unset",
  machine_translated: "status-ai",
  needs_review: "status-review",
  reviewed: "status-confirmed",
  manual_fixed: "status-translated",
  error: "status-issue"
};

const textRequiredStatuses: CoreTranslationStatus[] = ["machine_translated", "reviewed", "manual_fixed"];
const REVIEW_FILTER_ALL: ReviewValueFilter = "__all";
const REVIEW_FILTER_UNSET: ReviewValueFilter = "__unset";
const REVIEW_PAGE_LIMIT = 50;
const REVIEW_METADATA_CACHE_LIMIT = 1_000;
const reviewFormatValues = ["txt", "markdown", "csv", "tsv", "po", "xliff_1_2", "xliff_2_0", "tbx", "tmx"];

const defaultReviewFilters: ReviewFilters = {
  chapter: REVIEW_FILTER_ALL,
  format: REVIEW_FILTER_ALL,
  listener: REVIEW_FILTER_ALL,
  scene: REVIEW_FILTER_ALL,
  search: "",
  speaker: REVIEW_FILTER_ALL,
  status: "all",
  tag: REVIEW_FILTER_ALL
};

export function ReviewScreen(props: ReviewScreenProps) {
  // Pending actions and drafts belong to one project, even when row IDs overlap.
  const project = props.currentProject;
  const key = project && project.projectPath === props.coreConnection.projectPath.trim()
    ? JSON.stringify([project.projectId, project.projectPath])
    : "closed";
  return <ReviewSession key={key} {...props} />;
}

function ReviewSession({ coreConnection, currentProject, ref }: ReviewScreenProps) {
  const { language, t } = useI18n();
  const projectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === projectPath);
  const [translations, setTranslations] = useState<CoreTranslationDto[]>([]);
  const [characterNameById, setCharacterNameById] = useState<Map<string, string>>(new Map());
  const [reviewRowsBySegmentId, setReviewRowsBySegmentId] = useState<Map<string, SegmentRow>>(new Map());
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [draftStatus, setDraftStatus] = useState<CoreTranslationStatus>("untranslated");
  const [prompt, setPrompt] = useState<ReviewPrompt | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isReviewPageLoading, setIsReviewPageLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [advanceAfterSave, setAdvanceAfterSave] = useState(true);
  const [reviewTotal, setReviewTotal] = useState(0);
  const [reviewLimit, setReviewLimit] = useState(REVIEW_PAGE_LIMIT);
  const [reviewOffset, setReviewOffset] = useState(0);
  const [message, setMessage] = useState<MessageState>({
    kind: "idle",
    text: "プロジェクトを開くと翻訳レビュー行を自動読み込みします"
  });
  const [reviewFilters, setReviewFilters] = useState<ReviewFilters>(defaultReviewFilters);
  const requestedReviewKeyRef = useRef<string | null>(null);
  const pendingReviewLoadRef = useRef(false);
  const reviewMetadataKeyRef = useRef<string | null>(null);
  const reviewListRequestSeqRef = useRef(0);
  const reviewListRequestInFlightRef = useRef(false);
  const reviewPageRequestInFlightRef = useRef(false);
  const saveRequestInFlightRef = useRef(false);
  useLayoutEffect(() => () => {
    // A late save response must not navigate away from a different project.
    saveRequestInFlightRef.current = false;
  }, []);

  const selectedTranslation = useMemo(
    () => translations.find((translation) => translation.segmentId === selectedSegmentId) ?? null,
    [selectedSegmentId, translations]
  );
  const textChanged = draftText !== (selectedTranslation?.translatedText ?? "");
  const hasDraft = selectedTranslation !== null && (textChanged || draftStatus !== selectedTranslation.translationStatus);
  const needsStatus = draftStatus === "untranslated" && draftText.length > 0;

  const reviewFilterOptions = useMemo(
    () => buildReviewFilterOptions(t, translations, characterNameById, reviewRowsBySegmentId),
    [characterNameById, reviewRowsBySegmentId, t, translations]
  );
  const filteredTranslations = useMemo(
    () =>
      translations.filter((translation) =>
        reviewTranslationMatchesFilters(t, translation, reviewFilters, characterNameById, reviewRowsBySegmentId)
      ),
    [characterNameById, reviewFilters, reviewRowsBySegmentId, t, translations]
  );
  const selectedFilteredIndex = useMemo(
    () => filteredTranslations.findIndex((translation) => translation.segmentId === selectedSegmentId),
    [filteredTranslations, selectedSegmentId]
  );
  const hasClientReviewFilters = hasReviewClientFilters(reviewFilters);
  const reviewPageStart = translations.length > 0 ? reviewOffset + 1 : 0;
  const reviewPageEnd = Math.min(reviewOffset + translations.length, reviewTotal);
  const reviewCountLabel = hasClientReviewFilters
    ? t("review.filteredPageCount", { visible: filteredTranslations.length, page: translations.length, total: reviewTotal })
    : t("review.pageRange", { start: reviewPageStart, end: reviewPageEnd, total: reviewTotal });
  const canUseReviewPagination = !isLoading && !isReviewPageLoading && !isSaving;
  const canGoPreviousReviewPage = isProjectOpen && reviewOffset > 0 && canUseReviewPagination;
  const canGoNextReviewPage = isProjectOpen && reviewOffset + reviewLimit < reviewTotal && canUseReviewPagination;

  const applySelectedTranslation = (translation: CoreTranslationDto | null) => {
    if (!translation) {
      setSelectedSegmentId(null);
      setDraftText("");
      setDraftStatus("untranslated");
      return;
    }

    setSelectedSegmentId(translation.segmentId);
    setDraftText(translation.translatedText ?? "");
    setDraftStatus(translation.translationStatus);
  };

  const loadReviewMetadata = async (requestSeq: number, reason: ReviewLoadReason, forceRefresh: boolean) => {
    if (!forceRefresh && reviewMetadataKeyRef.current === projectPath) {
      return {
        characterNameById,
        reviewRowsBySegmentId,
        loaded: false
      };
    }

    logDiagnostic("review.metadata.start", {
      seq: requestSeq,
      reason,
      endpoints: ["/api/projects/characters/list", "/api/projects/segments/list"],
      coreStatus: reviewCoreStatus(coreConnection),
      managedByTauri: coreConnection.managedByTauri === true
    });

    const [characterResult, segmentResult] = await Promise.allSettled([
      listCharacters(coreConnection, { projectPath }),
      listSegments(coreConnection, { projectPath, limit: 500, offset: 0 })
    ]);

    if (characterResult.status === "rejected") {
      warnDiagnostic("review.metadata.error", {
        seq: requestSeq,
        reason,
        endpoint: "/api/projects/characters/list",
        latest: requestSeq === reviewListRequestSeqRef.current,
        ...safeErrorDetails(characterResult.reason)
      });
    }

    if (segmentResult.status === "rejected") {
      warnDiagnostic("review.metadata.error", {
        seq: requestSeq,
        reason,
        endpoint: "/api/projects/segments/list",
        latest: requestSeq === reviewListRequestSeqRef.current,
        ...safeErrorDetails(segmentResult.reason)
      });
    }

    const loaded = characterResult.status === "fulfilled" && segmentResult.status === "fulfilled";
    logDiagnostic("review.metadata.success", {
      seq: requestSeq,
      reason,
      loaded,
      characterLoaded: characterResult.status === "fulfilled",
      segmentLoaded: segmentResult.status === "fulfilled"
    });

    return {
      characterNameById:
        characterResult.status === "fulfilled"
          ? new Map(characterResult.value.characters.map((character) => [character.id, character.displayName]))
          : characterNameById,
      reviewRowsBySegmentId:
        segmentResult.status === "fulfilled"
          ? buildReviewRowsBySegmentId(segmentResult.value.segments)
          : reviewRowsBySegmentId,
      loaded
    };
  };

  const loadTranslationRows = async (
    nextSelectedSegmentId?: string | null,
    successMessage?: string,
    nextOffset = reviewOffset,
    reason: ReviewLoadReason = "screen-or-status"
  ) => {
    if (saveRequestInFlightRef.current) return;
    if (!isProjectOpen) {
      reviewListRequestSeqRef.current += 1;
      reviewListRequestInFlightRef.current = false;
      reviewPageRequestInFlightRef.current = false;
      setTranslations([]);
      setCharacterNameById(new Map());
      setReviewRowsBySegmentId(new Map());
      setReviewTotal(0);
      setReviewLimit(REVIEW_PAGE_LIMIT);
      setReviewOffset(0);
      setIsReviewPageLoading(false);
      applySelectedTranslation(null);
      requestedReviewKeyRef.current = null;
      pendingReviewLoadRef.current = false;
      setIsLoading(false);
      reviewMetadataKeyRef.current = null;
      setMessage({ kind: "idle", text: "プロジェクトを開くと、保存済みの翻訳を確認できます" });
      return;
    }

    if (reviewListRequestInFlightRef.current) {
      logDiagnostic("review.request.skip", {
        reason,
        blockedByInFlight: true,
        requestedOffset: nextOffset,
        currentOffset: reviewOffset,
        limit: reviewLimit,
        total: reviewTotal
      });
      return;
    }

    const requestSeq = reviewListRequestSeqRef.current + 1;
    const isStale = () => requestSeq !== reviewListRequestSeqRef.current || pendingReviewLoadRef.current;
    reviewListRequestSeqRef.current = requestSeq;
    reviewListRequestInFlightRef.current = true;
    setIsLoading(true);
    setMessage({ kind: "idle", text: "翻訳レビュー行を読み込み中..." });

    try {
      const requestedOffset = Math.max(0, nextOffset);
      const serverStatusFilter = reviewFilters.status === "all" ? undefined : reviewFilters.status;
      const reviewRequestDetails = {
        seq: requestSeq,
        reason,
        endpoint: "/api/projects/translations/list",
        offset: requestedOffset,
        limit: REVIEW_PAGE_LIMIT,
        status: serverStatusFilter ?? "all",
        coreStatus: reviewCoreStatus(coreConnection),
        managedByTauri: coreConnection.managedByTauri === true
      };
      logDiagnostic("review.request.start", reviewRequestDetails);
      const metadataRequest =
        reason === "page"
          ? Promise.resolve({
              characterNameById,
              reviewRowsBySegmentId,
              loaded: false
            })
          : loadReviewMetadata(requestSeq, reason, reason === "manual-reload");
      const [response, metadata] = await Promise.all([
        listTranslations(coreConnection, {
          projectPath,
          limit: REVIEW_PAGE_LIMIT,
          offset: requestedOffset,
          status: serverStatusFilter
        }),
        metadataRequest
      ]);
      const nextRows = response.translations;
      const preferredSelection =
        nextRows.find((translation) => translation.segmentId === nextSelectedSegmentId) ??
        nextRows.find((translation) => translation.segmentId === selectedSegmentId) ??
        nextRows[0] ??
        null;

      if (isStale()) {
        logDiagnostic("review.request.stale_success", {
          ...reviewRequestDetails,
          latestSeq: reviewListRequestSeqRef.current
        });
        return;
      }

      // The two list APIs use the same status predicate and display order.
      // Fill only a missing visible page, never scan the project for metadata.
      if (nextRows.some((row) => !metadata.reviewRowsBySegmentId.has(row.segmentId))) {
        try {
          const pageMetadata = await listSegments(coreConnection, {
            projectPath,
            limit: REVIEW_PAGE_LIMIT,
            offset: requestedOffset,
            filters: serverStatusFilter ? { translationStatus: serverStatusFilter } : undefined
          });
          if (isStale()) return;
          const merged = new Map(metadata.reviewRowsBySegmentId);
          for (const [id, row] of buildReviewRowsBySegmentId(pageMetadata.segments)) merged.set(id, row);
          const visibleIds = new Set(nextRows.map((row) => row.segmentId));
          for (const id of merged.keys()) {
            if (merged.size <= REVIEW_METADATA_CACHE_LIMIT) break;
            if (!visibleIds.has(id)) merged.delete(id);
          }
          metadata.reviewRowsBySegmentId = merged;
        } catch (error) {
          if (isStale()) return;
          warnDiagnostic("review.metadata.error", {
            seq: requestSeq, reason, endpoint: "/api/projects/segments/list", latest: true,
            ...safeErrorDetails(error)
          });
        }
      }

      setTranslations(nextRows);
      setCharacterNameById(metadata.characterNameById);
      setReviewRowsBySegmentId(metadata.reviewRowsBySegmentId);
      setReviewTotal(response.total);
      setReviewLimit(REVIEW_PAGE_LIMIT);
      setReviewOffset(requestedOffset);
      applySelectedTranslation(preferredSelection);
      if (metadata.loaded) {
        reviewMetadataKeyRef.current = projectPath;
      }
      logDiagnostic("review.request.success", {
        ...reviewRequestDetails,
        rows: nextRows.length,
        total: response.total,
        metadataLoaded: metadata.loaded
      });
      setMessage({
        kind: "success",
        text: successMessage ?? (nextRows.length ? `${response.total}件中 ${requestedOffset + 1}〜${requestedOffset + nextRows.length}件を読み込みました` : "翻訳レビュー行はありません")
      });
    } catch (error) {
      if (isStale()) {
        warnDiagnostic("review.request.stale_error", {
          seq: requestSeq,
          reason,
          endpoint: "/api/projects/translations/list",
          latestSeq: reviewListRequestSeqRef.current,
          latest: false,
          ...safeErrorDetails(error)
        });
        return;
      }

      warnDiagnostic("review.request.error", {
        seq: requestSeq,
        reason,
        endpoint: "/api/projects/translations/list",
        offset: Math.max(0, nextOffset),
        limit: REVIEW_PAGE_LIMIT,
        latest: true,
        coreStatus: reviewCoreStatus(coreConnection),
        managedByTauri: coreConnection.managedByTauri === true,
        ...safeErrorDetails(error)
      });
      const text = error instanceof Error ? error.message : "翻訳レビュー行の読込に失敗しました";
      setMessage({ kind: "error", text });
    } finally {
      if (requestSeq === reviewListRequestSeqRef.current) {
        reviewListRequestInFlightRef.current = false;
        setIsLoading(false);
      }
    }
  };

  const requestLeave = (proceed: () => void) => {
    if (saveRequestInFlightRef.current || prompt) return;
    if (hasDraft) setPrompt({ kind: "leave", proceed });
    else proceed();
  };

  useImperativeHandle(ref, () => ({ requestLeave }));

  const updateFilters = (patch: Partial<ReviewFilters>) => {
    if (saveRequestInFlightRef.current) return;
    const next = { ...reviewFilters, ...patch };
    const apply = () => setReviewFilters(next);
    const hidesSelection = selectedTranslation &&
      !reviewTranslationMatchesFilters(t, selectedTranslation, next, characterNameById, reviewRowsBySegmentId);
    if (next.status !== reviewFilters.status || hidesSelection) {
      requestLeave(apply);
    } else {
      apply();
    }
  };

  useEffect(() => {
    if (!isProjectOpen) {
      reviewListRequestSeqRef.current += 1;
      reviewListRequestInFlightRef.current = false;
      reviewPageRequestInFlightRef.current = false;
      setTranslations([]);
      applySelectedTranslation(null);
      requestedReviewKeyRef.current = null;
      pendingReviewLoadRef.current = false;
      setIsLoading(false);
      reviewMetadataKeyRef.current = null;
      setCharacterNameById(new Map());
      setReviewRowsBySegmentId(new Map());
      setReviewTotal(0);
      setReviewLimit(REVIEW_PAGE_LIMIT);
      setReviewOffset(0);
      setIsReviewPageLoading(false);
      setMessage({ kind: "idle", text: "プロジェクトを開くと、保存済みの翻訳を確認できます" });
      return;
    }

    const key = reviewLoadKey(projectPath, reviewFilters.status);
    if (requestedReviewKeyRef.current !== key) {
      requestedReviewKeyRef.current = key;
      pendingReviewLoadRef.current = true;
      setTranslations([]);
      applySelectedTranslation(null);
      setReviewOffset(0);
      setReviewTotal(0);
    }

    // Keep one list read in flight. Its completion wakes this effect with the
    // latest project and status, even if the user switched back to "all".
    if (!pendingReviewLoadRef.current || isLoading || isSaving || reviewListRequestInFlightRef.current) return;
    pendingReviewLoadRef.current = false;
    void loadTranslationRows(null, undefined, 0, "screen-or-status");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath, isProjectOpen, reviewFilters.status, isLoading, isSaving]);

  useEffect(() => {
    setReviewFilters((current) => {
      const next: ReviewFilters = {
        ...current,
        chapter: validReviewValueFilter(current.chapter, reviewFilterOptions.chapter),
        scene: validReviewValueFilter(current.scene, reviewFilterOptions.scene),
        speaker: validReviewValueFilter(current.speaker, reviewFilterOptions.speaker),
        listener: validReviewValueFilter(current.listener, reviewFilterOptions.listener),
        tag: validReviewValueFilter(current.tag, reviewFilterOptions.tag),
        format: validReviewValueFilter(current.format, reviewFilterOptions.format)
      };

      return reviewFiltersEqual(current, next) ? current : next;
    });
  }, [reviewFilterOptions]);

  useEffect(() => {
    if (saveRequestInFlightRef.current || hasDraft || !translations.length) {
      return;
    }

    if (selectedSegmentId && filteredTranslations.some((translation) => translation.segmentId === selectedSegmentId)) {
      return;
    }

    applySelectedTranslation(filteredTranslations[0] ?? null);
  }, [filteredTranslations, hasDraft, isSaving, selectedSegmentId, translations.length]);

  const handleSelectTranslation = (translation: CoreTranslationDto) => {
    if (isLoading || translation.segmentId === selectedSegmentId) return;
    requestLeave(() => applySelectedTranslation(translation));
  };

  const loadReviewPage = async (nextOffset: number) => {
    if (reviewPageRequestInFlightRef.current || reviewListRequestInFlightRef.current || isLoading || isSaving) {
      logDiagnostic("review.request.skip", {
        reason: "page",
        blockedByPageInFlight: reviewPageRequestInFlightRef.current,
        blockedByInFlight: reviewListRequestInFlightRef.current,
        isLoading,
        isSaving,
        currentOffset: reviewOffset,
        requestedOffset: nextOffset,
        limit: reviewLimit,
        total: reviewTotal
      });
      return;
    }

    reviewPageRequestInFlightRef.current = true;
    setIsReviewPageLoading(true);
    const boundedOffset = Math.max(0, nextOffset);

    try {
      await loadTranslationRows(null, undefined, boundedOffset, "page");
    } finally {
      reviewPageRequestInFlightRef.current = false;
      setIsReviewPageLoading(false);
    }
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (prompt || event.ctrlKey || event.altKey || event.metaKey || isFormControlTarget(event.target)) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (selectedFilteredIndex === -1) return;

    const nextIndex = selectedFilteredIndex + (event.key === "ArrowDown" ? 1 : -1);
    if (!filteredTranslations[nextIndex]) return;
    event.preventDefault();
    handleSelectTranslation(filteredTranslations[nextIndex]);
  });

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleClearDraft = () => {
    if (saveRequestInFlightRef.current) return;
    setDraftText("");
    setDraftStatus("untranslated");
    setMessage({ kind: "idle", text: "訳文をクリアするには、この状態で変更を保存してください" });
  };

  const handleSave = async (
    statusOverride?: CoreTranslationStatus, proceed?: () => void, deletionConfirmed = false, historyId?: number
  ) => {
    if (saveRequestInFlightRef.current || reviewListRequestInFlightRef.current) return;
    if (!isProjectOpen) {
      setMessage({ kind: "error", text: "Dashboardでプロジェクトを作成または開いてください" });
      return;
    }

    if (!selectedTranslation) {
      setMessage({ kind: "error", text: "保存する翻訳行を選択してください" });
      return;
    }

    const trimmedText = draftText.trim();
    const nextStatus = statusOverride ?? draftStatus;

    if (historyId && hasDraft) return;
    if (!historyId && !statusOverride && needsStatus) {
      setMessage({ kind: "warning", text: t("review.message.chooseStatus") });
      document.getElementById("review-translation-status")?.focus();
      return;
    }

    if (!historyId && textRequiredStatuses.includes(nextStatus) && !trimmedText) {
      setMessage({
        kind: "error",
        text: t("review.message.textRequired", { status: translationStatusLabel(t, nextStatus) })
      });
      return;
    }

    if (!historyId && !deletionConfirmed && selectedTranslation.translatedText && !trimmedText) {
      setPrompt({ kind: "delete", proceed });
      return;
    }

    saveRequestInFlightRef.current = true;
    setIsSaving(true);
    setMessage({ kind: "idle", text: "翻訳レビュー行を保存中..." });

    try {
      const row = {
        projectPath,
        segmentId: selectedTranslation.segmentId,
        expectedInputRevision: selectedTranslation.inputRevision ?? 0,
        expectedRevision: selectedTranslation.translationRevision ?? 0
      };
      const response = historyId
        ? await restoreTranslation(coreConnection, { ...row, historyId })
        : await updateTranslation(coreConnection, {
            ...row,
            translatedText: nextStatus === "untranslated" ? null : draftText,
            translationStatus: nextStatus
          });
      if (!saveRequestInFlightRef.current) return;

      setTranslations((current) =>
        current.map((translation) =>
          translation.segmentId === response.translation.segmentId ? response.translation : translation
        )
      );
      if (historyId) {
        applySelectedTranslation(response.translation);
        setMessage({ kind: "success", text: t("review.history.restored") });
      } else if (!proceed && advanceAfterSave && selectedFilteredIndex !== -1 && selectedFilteredIndex < filteredTranslations.length - 1) {
        applySelectedTranslation(filteredTranslations[selectedFilteredIndex + 1]);
        setMessage({
          kind: "success",
          text: statusOverride === "reviewed" ? "確認済みにしました。次の行へ移動しました" : "変更を保存しました。次の行へ移動しました"
        });
      } else {
        applySelectedTranslation(response.translation);
        setMessage({ kind: "success", text: statusOverride === "reviewed" ? "確認済みにしました" : "変更を保存しました" });
      }
    } catch (error) {
      const text = error instanceof Error && "code" in error && (error.code === "translation_conflict" || error.code === "segment_conflict")
        ? t("review.history.conflict")
        : isCoreNetworkError(error) ? saveResultUnknownMessage(language)
        : historyId ? t("review.history.restoreError")
        : error instanceof Error ? error.message : "翻訳レビュー行の保存に失敗しました";
      setMessage({ kind: isCoreNetworkError(error) ? "warning" : "error", text });
      return;
    } finally {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
    }
    proceed?.();
  };

  const hasProjectPath = isProjectOpen;
  const messageClass = message.kind === "error" ? "connection-error" : message.kind === "warning" ? "connection-warning" : message.kind === "success" ? "connection-connected" : "connection-unchecked";
  const displayedMessage = localizedReviewMessage(language, message.text);

  return (
    <>
      <ScreenHeader
        title={t("review.title")}
        copy={t("review.copy")}
        actions={
          <button
            type="button"
            onClick={() => requestLeave(() => void loadTranslationRows(selectedSegmentId, "再読み込みしました", reviewOffset, "manual-reload"))}
            disabled={!hasProjectPath || isLoading || isSaving}
          >
            {isLoading ? t("review.action.loading") : t("review.action.reload")}
          </button>
        }
      />

      <div className="core-read-bar">
        <span className={`connection-pill ${messageClass}`}>
          {message.kind === "error" ? t("review.state.error") : message.kind === "warning" ? t("review.state.warning") : message.kind === "success" ? t("review.state.loaded") : t("review.state.notLoaded")}
        </span>
        <span className="small" role="status">{displayedMessage}</span>
        <span className="small">{t("review.projectPath")}: {isProjectOpen ? safePathLabel(projectPath) : t("review.unset")}</span>
        <span className="small">{t("review.savedContent")}: {t("review.savedContentCurrent")}</span>
      </div>

      <div className="review-controls-bar">
        <span className="muted small">{t("review.keyboardHelp")}</span>
        <span className="muted small">{t("review.errorHelp")}</span>
        <label className="checkbox-row review-advance-toggle">
          <input
            checked={advanceAfterSave}
            disabled={isSaving}
            onChange={(event) => setAdvanceAfterSave(event.target.checked)}
            type="checkbox"
          />
          {t("review.advanceAfterSave")}
        </label>
      </div>

      <div className="filter-bar review-filter-bar">
        <label>
          {t("review.filters.chapter")}
          <select disabled={isSaving} value={reviewFilters.chapter} onChange={(event) => updateFilters({ chapter: event.target.value as ReviewValueFilter })}>
            {reviewFilterOptions.chapter.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.scene")}
          <select disabled={isSaving} value={reviewFilters.scene} onChange={(event) => updateFilters({ scene: event.target.value as ReviewValueFilter })}>
            {reviewFilterOptions.scene.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.status")}
          <select disabled={isSaving} value={reviewFilters.status} onChange={(event) => updateFilters({ status: event.target.value as ReviewStatusFilter })}>
            <option value="all">{t("segments.filter.all")}</option>
            {translationStatuses.map((status) => (
              <option key={status} value={status}>
                {translationStatusLabel(t, status)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.tag")}
          <select disabled={isSaving} value={reviewFilters.tag} onChange={(event) => updateFilters({ tag: event.target.value as ReviewValueFilter })}>
            {reviewFilterOptions.tag.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.format")}
          <select disabled={isSaving} value={reviewFilters.format} onChange={(event) => updateFilters({ format: event.target.value as ReviewValueFilter })}>
            {reviewFilterOptions.format.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.speaker")}
          <select disabled={isSaving} value={reviewFilters.speaker} onChange={(event) => updateFilters({ speaker: event.target.value as ReviewValueFilter })}>
            {reviewFilterOptions.speaker.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.listener")}
          <select disabled={isSaving} value={reviewFilters.listener} onChange={(event) => updateFilters({ listener: event.target.value as ReviewValueFilter })}>
            {reviewFilterOptions.listener.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("review.filters.search")}
          <input
            className="input"
            onChange={(event) => updateFilters({ search: event.target.value })}
            disabled={isSaving}
            placeholder={t("review.filters.search")}
            type="search"
            value={reviewFilters.search}
          />
        </label>
      </div>

      {reviewTotal > reviewLimit ? (
        <div className="pagination-toolbar">
          <span className="muted small">
            {t("review.pageRange", { start: reviewPageStart, end: reviewPageEnd, total: reviewTotal })}
          </span>
          <button
            className="pagination-button"
            disabled={!canGoPreviousReviewPage}
            onClick={() => requestLeave(() => void loadReviewPage(reviewOffset - reviewLimit))}
            type="button"
          >
            {t("shared.pagination.previous")}
          </button>
          <button
            className="pagination-button"
            disabled={!canGoNextReviewPage}
            onClick={() => requestLeave(() => void loadReviewPage(reviewOffset + reviewLimit))}
            type="button"
          >
            {t("shared.pagination.next")}
          </button>
          <span className="muted small">
            {reviewFilters.status === "all"
              ? t("review.pageHelp")
              : t("review.pageHelpStatus", { status: translationStatusLabel(t, reviewFilters.status) })}
          </span>
        </div>
      ) : null}

      <div className="split-list-detail review-layout">
        <Panel title={t("review.list.title")} meta={<span className="muted small">{reviewCountLabel}</span>}>
          {filteredTranslations.length ? (
            <div className="review-row-list">
              {filteredTranslations.map((translation, index) => (
                <button
                  className={`list-item review-row-item ${translation.segmentId === selectedSegmentId ? "active" : ""}`}
                  key={translation.segmentId}
                  type="button"
                  onClick={() => handleSelectTranslation(translation)}
                  disabled={isSaving || isLoading}
                >
                  <span className="list-item-title">
                    <span>#{reviewDisplayNumber(translation, reviewOffset, index)}</span>
                    <span className={`status-badge ${translationStatusClasses[translation.translationStatus]}`}>
                      {translationStatusLabel(t, translation.translationStatus)}
                    </span>
                  </span>
                  <span className="review-row-source">{translation.sourceText}</span>
                  <span className="review-row-translation">
                    {translation.translatedText || t("review.noTranslationText")}
                  </span>
                  <span className="review-row-meta muted small">{characterPairLabel(t, translation, characterNameById)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted small">
              {hasProjectPath ? (translations.length ? t("review.empty.noMatches") : t("review.empty.notLoaded")) : t("review.empty.noProject")}
            </p>
          )}
        </Panel>

        <Panel
          title={t("review.editor.title")}
          meta={
            selectedTranslation ? (
              <span className={`status-badge ${translationStatusClasses[selectedTranslation.translationStatus]}`}>
                {translationStatusLabel(t, selectedTranslation.translationStatus)}
              </span>
            ) : (
              <span className="muted small">{t("review.unselected")}</span>
            )
          }
        >
          {selectedTranslation ? (
            <div className="review-editor">
              <div className="field-grid review-edit-grid">
                <span className="field-label">{t("review.source")}</span>
                <p className="review-source-block">{selectedTranslation.sourceText}</p>

                <label className="field-label" htmlFor="review-translated-text">
                  {t("review.translation")}
                </label>
                <textarea
                  id="review-translated-text"
                  disabled={isSaving || isLoading}
                  className="textarea review-translation-textarea"
                  value={draftText}
                  onChange={(event) => setDraftText(event.target.value)}
                  placeholder={t("review.translationPlaceholder")}
                />

                <label className="field-label" htmlFor="review-translation-status">
                  {t("review.status")}
                </label>
                <select
                  id="review-translation-status"
                  aria-describedby="review-status-help"
                  disabled={isSaving || isLoading}
                  className="select"
                  value={draftStatus}
                  onChange={(event) => setDraftStatus(event.target.value as CoreTranslationStatus)}
                >
                  {translationStatuses.map((status) => (
                    <option key={status} value={status}>
                      {translationStatusLabel(t, status)}
                    </option>
                  ))}
                </select>
              </div>

              <TranslationHistory
                key={JSON.stringify([selectedTranslation.segmentId, selectedTranslation.translationRevision])}
                config={coreConnection}
                current={selectedTranslation}
                hasDraft={hasDraft}
                busy={isLoading || isSaving}
                onRestore={(id) => setPrompt({ kind: "restore", id })}
              />

              <details className="review-details">
                <summary>{t("review.details")}</summary>
                <div className="field-grid wide-labels review-details-grid">
                  <span className="field-label">segmentId</span>
                  <span className="muted small text-wrap-anywhere">{formatReviewSavedId(t, selectedTranslation.segmentId)}</span>

                  <span className="field-label">speakerId</span>
                  <span className="muted small text-wrap-anywhere">{formatReviewSavedId(t, selectedTranslation.speakerId)}</span>

                  <span className="field-label">listenerId</span>
                  <span className="muted small text-wrap-anywhere">{formatReviewSavedId(t, selectedTranslation.listenerId)}</span>

                  <span className="field-label">sourceRef</span>
                  <span className="muted small text-wrap-anywhere">{formatSourceRef(selectedTranslation.sourceRef)}</span>

                  <span className="field-label">{t("review.updatedAt")}</span>
                  <span className="muted small">
                    {formatUpdatedAt(selectedTranslation.updatedAt)} / raw: {selectedTranslation.updatedAt}
                  </span>
                </div>
              </details>

              <div className="human-note-copy" id="review-status-help">
                {needsStatus ? t("review.message.chooseStatus") : t("review.requiredHelp")}
              </div>

              <div className="lower-toolbar toolbar">
                <button className="primary-button" type="button" onClick={() => void handleSave()} disabled={isSaving || isLoading}>
                  {isSaving ? t("review.action.saving") : t("review.action.saveChanges")}
                </button>
                <button type="button" onClick={() => void handleSave("reviewed")} disabled={isSaving || isLoading}>
                  {t("review.action.markReviewed")}
                </button>
                <button
                  type="button"
                  onClick={() => textChanged && draftText ? setPrompt({ kind: "clear" }) : handleClearDraft()}
                  disabled={isSaving || isLoading}
                >
                  {t("review.action.clearTranslation")}
                </button>
                <span className="muted small">
                  {advanceAfterSave ? t("review.advanceHelp") : t("review.stayHelp")}
                </span>
              </div>
            </div>
          ) : (
            <p className="muted small">{t("review.selectRow")}</p>
          )}
        </Panel>
      </div>
      {prompt && (
        <ConfirmDialog
          key={prompt.kind}
          open
          title={t(`review.${prompt.kind}.title`)}
          body={t(`review.${prompt.kind}.body`)}
          cancelLabel={t("deleteConfirm.cancel")}
          confirmLabel={t(`review.${prompt.kind}.confirm`)}
          onCancel={() => setPrompt(null)}
          onConfirm={() => {
            setPrompt(null);
            if (prompt.kind === "restore") {
              void handleSave(undefined, undefined, false, prompt.id);
            } else if (prompt.kind === "clear") {
              handleClearDraft();
            } else if (prompt.kind === "delete") {
              void handleSave(undefined, prompt.proceed, true);
            } else {
              applySelectedTranslation(selectedTranslation);
              prompt.proceed();
            }
          }}
          saveAction={prompt.kind === "leave" ? {
            label: t("review.leave.save"),
            onSave: () => {
              setPrompt(null);
              void handleSave(undefined, prompt.proceed);
            }
          } : undefined}
        />
      )}
    </>
  );
}

function TranslationHistory({ config, current, hasDraft, busy, onRestore }: {
  config: CoreConnectionConfig;
  current: CoreTranslationDto;
  hasDraft: boolean;
  busy: boolean;
  onRestore: (id: number) => void;
}) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<TranslationHistoryEntry[]>([]);
  const [more, setMore] = useState(false);
  const [before, setBefore] = useState<number>();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);
  const { projectPath, baseUrl, token } = config;
  useEffect(() => {
    if (!open) return;
    let active = true;
    setState("loading");
    void translationHistory({ baseUrl, token }, {
      projectPath: projectPath.trim(), segmentId: current.segmentId, beforeId: before
    }).then((page) => {
      if (!active) return;
      setEntries((old) => before ? [...old, ...page.entries] : page.entries);
      setMore(page.hasMore);
      setState("ready");
    }).catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [open, before, retry, projectPath, baseUrl, token, current.segmentId]);

  return (
    <details className="review-details review-history" onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open) {
        setEntries([]);
        setBefore(undefined);
        setState("loading");
      }
    }}>
      <summary>{t("review.history.title")}</summary>
      {open && <>
        {hasDraft && <p className="small">{t("review.history.draft")}</p>}
        {state === "ready" && !entries.length && <p className="muted small">{t("review.history.empty")}</p>}
        <div className="review-history-list">
          {entries.map((entry) => (
            <article key={entry.id}>
              <div className="toolbar">
                <span className={`status-badge ${translationStatusClasses[entry.translationStatus]}`}>
                  {translationStatusLabel(t, entry.translationStatus)}
                </span>
                <span className="muted small">
                  {t("review.history.replaced")} {new Date(entry.replacedAtMs).toLocaleString(language)}
                </span>
                <button type="button" className="compact-secondary-button"
                  disabled={busy || hasDraft || (entry.translatedText === current.translatedText &&
                    entry.translationStatus === current.translationStatus)}
                  onClick={() => onRestore(entry.id)}>{t("review.history.restore")}</button>
              </div>
              <p className="review-source-block">{entry.translatedText || t("review.history.blank")}</p>
            </article>
          ))}
          {state === "loading" && <span role="status" className="small">{t("review.action.loading")}</span>}
          {state === "error" && <div role="alert" className="small">
            {t("review.history.loadError")} <button type="button" onClick={() => setRetry(retry + 1)}>
              {t("review.action.reload")}
            </button>
          </div>}
          {state === "ready" && more && <button type="button" onClick={() => setBefore(entries.at(-1)?.id)}>
            {t("review.history.more")}
          </button>}
        </div>
      </>}
    </details>
  );
}

function saveResultUnknownMessage(language: string): string {
  return language === "en"
    ? "Could not confirm the save result. Review your input and save again if needed."
    : "保存結果を確認できませんでした。入力内容を確認し、必要ならもう一度保存してください。";
}

function isFormControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName = target.tagName.toLowerCase();

  return target.isContentEditable || tagName === "input" || tagName === "textarea" || tagName === "select" || tagName === "button";
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function translationStatusLabel(t: TranslateFn, status: CoreTranslationStatus): string {
  const keys: Record<CoreTranslationStatus, I18nKey> = {
    untranslated: "segments.status.untranslated",
    machine_translated: "segments.status.machineTranslated",
    needs_review: "segments.status.needsReview",
    reviewed: "segments.status.reviewed",
    manual_fixed: "segments.status.manualFixed",
    error: "segments.status.error"
  };

  return t(keys[status]);
}

function characterPairLabel(t: TranslateFn, translation: CoreTranslationDto, characterNameById: Map<string, string>): string {
  return `${characterDisplayName(t, translation.speakerId, characterNameById)} → ${characterDisplayName(
    t,
    translation.listenerId,
    characterNameById
  )}`;
}

function characterDisplayName(t: TranslateFn, characterId: string | null, characterNameById: Map<string, string>): string {
  if (!characterId) {
    return t("review.unset");
  }

  return characterNameById.get(characterId) ?? t("review.unset");
}

function buildReviewRowsBySegmentId(segments: CoreSegmentDto[]): Map<string, SegmentRow> {
  return new Map(segments.map((segment, index) => [segment.id, coreSegmentToRow(segment, index)]));
}

function buildReviewFilterOptions(
  t: TranslateFn,
  translations: CoreTranslationDto[],
  characterNameById: Map<string, string>,
  reviewRowsBySegmentId: Map<string, SegmentRow>
): Record<"chapter" | "scene" | "speaker" | "listener" | "tag" | "format", ReviewFilterOption[]> {
  return {
    chapter: buildReviewValueOptions(t, translations.map((translation) => reviewChapterValue(translation, reviewRowsBySegmentId))),
    scene: buildReviewValueOptions(t, translations.map((translation) => reviewSceneValue(t, translation, reviewRowsBySegmentId))),
    speaker: buildReviewValueOptions(t, translations.map((translation) => reviewCharacterFilterValue(translation.speakerId, characterNameById))),
    listener: buildReviewValueOptions(t, translations.map((translation) => reviewCharacterFilterValue(translation.listenerId, characterNameById))),
    tag: buildReviewValueOptions(t, translations.flatMap((translation) => reviewSemanticTags(translation, reviewRowsBySegmentId))),
    format: buildReviewValueOptions(t, translations.flatMap((translation) => reviewFormatTags(translation, reviewRowsBySegmentId)), reviewFormatValues)
  };
}

function buildReviewValueOptions(t: TranslateFn, values: string[], extraValues: string[] = []): ReviewFilterOption[] {
  const rawValues = new Set<string>();
  let hasUnset = false;

  for (const value of values) {
    const normalized = value.trim();

    if (isUnsetReviewFilterValue(normalized)) {
      hasUnset = true;
    } else {
      rawValues.add(normalized);
    }
  }

  for (const value of extraValues) {
    const normalized = value.trim();

    if (normalized) {
      rawValues.add(normalized);
    }
  }

  const options: ReviewFilterOption[] = [{ value: REVIEW_FILTER_ALL, label: t("segments.filter.all") }];

  if (hasUnset) {
    options.push({ value: REVIEW_FILTER_UNSET, label: t("segments.filter.unset") });
  }

  for (const value of [...rawValues].sort((a, b) => a.localeCompare(b, "ja"))) {
    options.push({ value: reviewFilterValueFor(value), label: value });
  }

  return options;
}

function reviewTranslationMatchesFilters(
  t: TranslateFn,
  translation: CoreTranslationDto,
  filters: ReviewFilters,
  characterNameById: Map<string, string>,
  reviewRowsBySegmentId: Map<string, SegmentRow>
): boolean {
  if (filters.status !== "all" && translation.translationStatus !== filters.status) {
    return false;
  }

  if (!reviewFilterMatches(filters.chapter, [reviewChapterValue(translation, reviewRowsBySegmentId)])) {
    return false;
  }

  if (!reviewFilterMatches(filters.scene, [reviewSceneValue(t, translation, reviewRowsBySegmentId)])) {
    return false;
  }

  if (!reviewFilterMatches(filters.speaker, [reviewCharacterFilterValue(translation.speakerId, characterNameById)])) {
    return false;
  }

  if (!reviewFilterMatches(filters.listener, [reviewCharacterFilterValue(translation.listenerId, characterNameById)])) {
    return false;
  }

  if (!reviewFilterMatches(filters.tag, reviewSemanticTags(translation, reviewRowsBySegmentId))) {
    return false;
  }

  if (!reviewFilterMatches(filters.format, reviewFormatTags(translation, reviewRowsBySegmentId))) {
    return false;
  }

  const search = filters.search.trim().toLocaleLowerCase();

  if (search) {
    const sourceText = translation.sourceText.toLocaleLowerCase();
    const translatedText = (translation.translatedText ?? "").toLocaleLowerCase();

    return sourceText.includes(search) || translatedText.includes(search);
  }

  return true;
}

function reviewFilterMatches(filter: ReviewValueFilter, values: string[]): boolean {
  if (filter === REVIEW_FILTER_ALL) {
    return true;
  }

  const normalizedValues = values.map((value) => value.trim()).filter(Boolean);

  if (filter === REVIEW_FILTER_UNSET) {
    return normalizedValues.length === 0 || normalizedValues.every(isUnsetReviewFilterValue);
  }

  const rawValue = rawValueFromReviewFilter(filter);
  return Boolean(rawValue && normalizedValues.includes(rawValue));
}

function validReviewValueFilter(current: ReviewValueFilter, options: ReviewFilterOption[]): ReviewValueFilter {
  return options.some((option) => option.value === current) ? current : REVIEW_FILTER_ALL;
}

function reviewFiltersEqual(left: ReviewFilters, right: ReviewFilters): boolean {
  return (
    left.chapter === right.chapter &&
    left.format === right.format &&
    left.listener === right.listener &&
    left.scene === right.scene &&
    left.search === right.search &&
    left.speaker === right.speaker &&
    left.status === right.status &&
    left.tag === right.tag
  );
}

function hasReviewClientFilters(filters: ReviewFilters): boolean {
  return (
    filters.chapter !== REVIEW_FILTER_ALL ||
    filters.format !== REVIEW_FILTER_ALL ||
    filters.listener !== REVIEW_FILTER_ALL ||
    filters.scene !== REVIEW_FILTER_ALL ||
    Boolean(filters.search.trim()) ||
    filters.speaker !== REVIEW_FILTER_ALL ||
    filters.tag !== REVIEW_FILTER_ALL
  );
}

function reviewCoreStatus(coreConnection: CoreConnectionConfig): string {
  const candidate = coreConnection as CoreConnectionConfig & { status?: unknown };
  return typeof candidate.status === "string" ? candidate.status : "unknown";
}

function reviewLoadKey(projectPath: string, status: ReviewStatusFilter): string {
  return `${projectPath}::${status}`;
}

function reviewDisplayNumber(translation: CoreTranslationDto, offset: number, index: number): number {
  return translation.displayOrder > 0 ? translation.displayOrder : offset + index + 1;
}

function reviewFilterValueFor(value: string): ReviewValueFilter {
  return `value:${value}` as ReviewValueFilter;
}

function rawValueFromReviewFilter(filter: ReviewValueFilter): string | null {
  return filter.startsWith("value:") ? filter.slice("value:".length) : null;
}

function isUnsetReviewFilterValue(value: string): boolean {
  return !value || value === "-";
}

function reviewChapterValue(translation: CoreTranslationDto, reviewRowsBySegmentId: Map<string, SegmentRow>): string {
  return reviewRowsBySegmentId.get(translation.segmentId)?.chapter ?? sourceRefString(translation.sourceRef, ["chapter", "chapterName"]);
}

function reviewSceneValue(t: TranslateFn, translation: CoreTranslationDto, reviewRowsBySegmentId: Map<string, SegmentRow>): string {
  const row = reviewRowsBySegmentId.get(translation.segmentId);

  return row
    ? formatSegmentSceneLabel(row, { selectionRange: t("segments.context.selectionRange") })
    : sourceRefString(translation.sourceRef, ["scene", "sceneName"]);
}

function reviewCharacterFilterValue(characterId: string | null, characterNameById: Map<string, string>): string {
  if (!characterId) {
    return "";
  }

  return characterNameById.get(characterId) ?? characterId;
}

function reviewSemanticTags(translation: CoreTranslationDto, reviewRowsBySegmentId: Map<string, SegmentRow>): string[] {
  const row = reviewRowsBySegmentId.get(translation.segmentId);

  if (row) {
    return visibleSemanticTags(row.tags);
  }

  const tags = [
    ...sourceRefStringArray(translation.sourceRef, "tags"),
    sourceRefString(translation.sourceRef, ["tag", "segmentType", "blockType", "category"])
  ];

  return uniqueSorted(tags.map((tag) => tag.trim()).filter((tag) => tag && !isFormatTag(tag)));
}

function reviewFormatTags(translation: CoreTranslationDto, reviewRowsBySegmentId: Map<string, SegmentRow>): string[] {
  const row = reviewRowsBySegmentId.get(translation.segmentId);

  if (row) {
    return visibleFormatTags(row);
  }

  const formats = [
    sourceRefString(translation.sourceRef, ["format", "sourceFormat"]),
    ...sourceRefStringArray(translation.sourceRef, "formats")
  ];

  return uniqueSorted(
    formats
      .map(normalizeFormatTag)
      .filter((format) => format && isFormatTag(format))
  );
}

function sourceRefString(sourceRef: CoreSourceRef, keys: string[]): string {
  for (const key of keys) {
    const value = sourceRef[key];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return "";
}

function sourceRefStringArray(sourceRef: CoreSourceRef, key: string): string[] {
  const value = sourceRef[key];

  if (Array.isArray(value)) {
    return value.flatMap((item) => (typeof item === "string" ? [item.trim()] : []));
  }

  if (typeof value === "string") {
    return value
      .split(/[,;|]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, "ja"));
}

function formatReviewSavedId(t: TranslateFn, id: string | null | undefined): string {
  return `${t("review.savedId")}: ${id ? formatShortId(id) : t("review.unset")}`;
}

function localizedReviewMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "プロジェクトを開くと翻訳レビュー行を自動読み込みします": "Open a project to automatically load review rows.",
    "プロジェクトを開くと、保存済みの翻訳を確認できます": "Open a project to review saved translations.",
    "翻訳レビュー行を読み込み中...": "Loading review rows...",
    "翻訳レビュー行はありません": "No review rows.",
    "翻訳レビュー行の読込に失敗しました": "Failed to load review rows.",
    "訳文をクリアするには、この状態で変更を保存してください": "Save changes in this state to clear the translation.",
    "Dashboardでプロジェクトを作成または開いてください": "Create or open a project on the Dashboard.",
    "保存する翻訳行を選択してください": "Select a translation row to save.",
    "翻訳レビュー行を保存中...": "Saving review row...",
    "確認済みにしました。次の行へ移動しました": "Marked as reviewed. Moved to the next row.",
    "変更を保存しました。次の行へ移動しました": "Changes saved. Moved to the next row.",
    "確認済みにしました": "Marked as reviewed.",
    "変更を保存しました": "Changes saved.",
    "翻訳レビュー行の保存に失敗しました": "Failed to save review row.",
    "再読み込みしました": "Reloaded."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  let localized = message;
  localized = localized.replace(/^(\d+)件中 (\d+)件を読み込みました$/, "Loaded $2 of $1.");

  return localized;
}

function formatUpdatedAt(value: string): string {
  const parsedDate = parseUpdatedAt(value);

  if (!parsedDate) {
    return "不明";
  }

  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(parsedDate);
}

function parseUpdatedAt(value: string): Date | null {
  const trimmed = value.trim();
  const unixValue = trimmed.startsWith("unix:") ? trimmed.slice("unix:".length) : "";

  if (unixValue) {
    const numeric = Number(unixValue);

    if (Number.isFinite(numeric)) {
      const milliseconds = numeric > 10_000_000_000 ? numeric : numeric * 1000;
      return new Date(milliseconds);
    }
  }

  const timestamp = Date.parse(trimmed);

  if (Number.isNaN(timestamp)) {
    return null;
  }

  return new Date(timestamp);
}

function formatSourceRef(sourceRef: CoreSourceRef) {
  const fileName = typeof sourceRef.fileName === "string" ? sourceRef.fileName : null;
  const lineNumber = typeof sourceRef.lineNumber === "number" ? sourceRef.lineNumber : null;

  if (fileName && lineNumber !== null) {
    return `${fileName}:${lineNumber}`;
  }

  if (fileName) {
    return fileName;
  }

  if (lineNumber !== null) {
    return `line ${lineNumber}`;
  }

  return JSON.stringify(sourceRef);
}

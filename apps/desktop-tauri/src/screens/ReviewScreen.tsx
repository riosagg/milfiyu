import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import {
  isCoreNetworkError,
  searchTranslations,
  type ReviewSearchFilters,
  type ReviewSearchOptions,
  restoreTranslation,
  translationHistory,
  type TranslationHistoryEntry,
  updateTranslation,
  type CoreProjectDto,
  type CoreSourceRef,
  type CoreTranslationDto,
  type CoreTranslationStatus
} from "../api/coreClient";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { useI18n, type I18nKey } from "../i18n";
import { formatShortId } from "../lib/displayIds";
import { safePathLabel } from "../lib/safeDiagnostics";
import type { CoreConnectionConfig } from "../types/ui";

export type ReviewScreenHandle = { requestLeave: (proceed: () => void) => void };
type ReviewPrompt =
  | { kind: "leave"; proceed: () => void }
  | { kind: "delete"; proceed?: () => void }
  | { kind: "restore"; entry: TranslationHistoryEntry }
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
  target: "source" | "translation" | "both";
  speaker: ReviewValueFilter;
  status: ReviewStatusFilter;
  tag: ReviewValueFilter;
};

type ReviewFilterOption = {
  label: string;
  value: ReviewValueFilter;
};
type ReviewLoad = {
  filters: ReviewFilters;
  offset: number;
  anchor?: string;
  index?: number;
  success?: string;
  savedId?: string;
  refreshOptions?: boolean;
};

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

const defaultReviewFilters: ReviewFilters = {
  chapter: REVIEW_FILTER_ALL,
  format: REVIEW_FILTER_ALL,
  listener: REVIEW_FILTER_ALL,
  scene: REVIEW_FILTER_ALL,
  search: "",
  target: "both",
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
  const [options, setOptions] = useState<ReviewSearchOptions | null>(null);
  const [applied, setApplied] = useState(defaultReviewFilters);
  const [projectTotal, setProjectTotal] = useState<number | null>(null);
  const displayOptions = useMemo(() => options && reviewDisplayOptions(t, options), [t, options]);
  const characterNameById = useMemo(() => new Map(displayOptions?.characters.map(v => [v.id, v.label])), [displayOptions]);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const row = selectedRow.current;
    const list = row?.parentElement;
    if (!row || !list) return;
    // Reveal the restored selection without moving the entire editor or stealing focus.
    const bounds = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
  }, [selectedSegmentId, translations]);
  const [draftText, setDraftText] = useState("");
  const [draftStatus, setDraftStatus] = useState<CoreTranslationStatus>("untranslated");
  const [prompt, setPrompt] = useState<ReviewPrompt | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [advanceAfterSave, setAdvanceAfterSave] = useState(true);
  const [reviewTotal, setReviewTotal] = useState(0);
  const reviewLimit = REVIEW_PAGE_LIMIT;
  const [reviewOffset, setReviewOffset] = useState(0);
  const [nextSegmentId, setNextSegmentId] = useState<string>();
  const [message, setMessage] = useState<MessageState>({
    kind: "idle",
    text: "プロジェクトを開くと翻訳レビュー行を自動読み込みします"
  });
  const [reviewFilters, setReviewFilters] = useState<ReviewFilters>(defaultReviewFilters);
  const pendingReviewLoadRef = useRef<ReviewLoad | null>(null);
  const reviewListRequestSeqRef = useRef(0);
  const reviewListRequestInFlightRef = useRef(false);
  const saveRequestInFlightRef = useRef(false);
  // A committed edit can still need a read. Never retain a write or a navigation callback here.
  const savedReadRef = useRef<ReviewLoad | null>(null);
  useLayoutEffect(() => () => {
    reviewListRequestSeqRef.current++;
    reviewListRequestInFlightRef.current = false;
    pendingReviewLoadRef.current = null;
    savedReadRef.current = null;
    saveRequestInFlightRef.current = false;
  }, []);

  const selectedTranslation = useMemo(
    () => translations.find((translation) => translation.segmentId === selectedSegmentId) ?? null,
    [selectedSegmentId, translations]
  );
  const textChanged = draftText !== (selectedTranslation?.translatedText ?? "");
  const hasDraft = selectedTranslation !== null && (textChanged || draftStatus !== selectedTranslation.translationStatus);
  const needsStatus = draftStatus === "untranslated" && draftText.length > 0;

  const reviewFilterOptions = useMemo(() => buildReviewFilterOptions(t, displayOptions, reviewFilters), [t, displayOptions, reviewFilters]);
  const summary = describeFilters(t, applied, reviewFilterOptions);
  const pending = Object.keys(applied).some(key => {
    const field = key as keyof ReviewFilters;
    return field === "search" ? reviewFilters.search.trim() !== applied.search : reviewFilters[field] !== applied[field];
  });
  const selectedFilteredIndex = translations.findIndex(row => row.segmentId === selectedSegmentId);
  const reviewPageStart = translations.length > 0 ? reviewOffset + 1 : 0;
  const reviewPageEnd = Math.min(reviewOffset + translations.length, reviewTotal);
  const reviewCountLabel = projectTotal === null ? "" : t("review.search.count", {
    project: projectTotal, total: reviewTotal, start: reviewPageStart, end: reviewPageEnd
  });
  const canUseReviewPagination = !isLoading && !isSaving;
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

  const requestLeave = (proceed: () => void) => {
    if (saveRequestInFlightRef.current || prompt) return;
    if (hasDraft) setPrompt({ kind: "leave", proceed });
    else proceed();
  };

  useImperativeHandle(ref, () => ({ requestLeave }));

  // Only one request runs at a time. Replace the queued intent, never the active page,
  // when a newer search arrives before this one finishes.
  const load = async (intent: ReviewLoad) => {
    if (!isProjectOpen) return;
    pendingReviewLoadRef.current = intent;
    if (reviewListRequestInFlightRef.current) return;
    const generation = ++reviewListRequestSeqRef.current;
    reviewListRequestInFlightRef.current = true;
    setIsLoading(true);
    setMessage({ kind: "idle", text: "翻訳レビュー行を読み込み中..." });
    try {
      while (pendingReviewLoadRef.current && generation === reviewListRequestSeqRef.current) {
        const job: ReviewLoad = pendingReviewLoadRef.current;
        pendingReviewLoadRef.current = null;
        const stale = () => generation !== reviewListRequestSeqRef.current || pendingReviewLoadRef.current !== null;
        const request = {
          projectPath, limit: REVIEW_PAGE_LIMIT, offset: job.offset,
          filters: searchFilters(job.filters), anchorSegmentId: job.anchor,
          includeOptions: !options || !!job.refreshOptions
        };
        try {
          let page = await searchTranslations(coreConnection, request);
          if (stale()) continue;
          if (!request.includeOptions && options && missingChoices(page.translations, options)) {
            page = await searchTranslations(coreConnection, { ...request, includeOptions: true });
            if (stale()) continue;
          }
          const rows = page.translations;
          const anchor = rows.find(row => row.segmentId === job.anchor);
          const fallback = page.offset < job.offset ? rows.length - 1 : Math.min(job.index ?? 0, rows.length - 1);
          setTranslations(rows);
          if (page.options) setOptions(page.options);
          setReviewOffset(page.offset);
          setNextSegmentId(page.nextSegmentId);
          setReviewTotal(page.total);
          setProjectTotal(page.projectTotal);
          setApplied(job.filters);
          applySelectedTranslation(anchor ?? rows[fallback] ?? null);
          const removed = job.savedId && !rows.some(row => row.segmentId === job.savedId) &&
            (job.filters.status !== "all" || (!!job.filters.search.trim() && job.filters.target !== "source"));
          setMessage({ kind: "success", text: removed ? t("review.search.removed") :
            job.success ?? t("review.search.loaded") });
          savedReadRef.current = null;
        } catch (error) {
          if (stale()) continue;
          const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
          setMessage({ kind: "error", text: savedReadRef.current ? t("review.search.savedError")
            : code === "not_found" ? t("review.search.unsupported")
            : code === "invalid_response" || code === "invalid_json_response" ? t("review.search.invalid")
            : isCoreNetworkError(error) ? t("review.search.network") : t("review.search.failed") });
        }
      }
    } finally {
      if (generation === reviewListRequestSeqRef.current) {
        reviewListRequestInFlightRef.current = false;
        setIsLoading(false);
      }
    }
  };

  const initialRead = useEffectEvent(() => void load({ filters: defaultReviewFilters, offset: 0 }));
  useEffect(() => {
    if (isProjectOpen) initialRead();
  }, [isProjectOpen]);

  const updateFilters = (patch: Partial<ReviewFilters>) => {
    if (!saveRequestInFlightRef.current) setReviewFilters(current => ({ ...current, ...patch }));
  };

  const search = () => requestLeave(() => void load({
    filters: { ...reviewFilters, search: reviewFilters.search.trim() }, offset: 0
  }));

  const clearFilters = () => requestLeave(() => {
    setReviewFilters(defaultReviewFilters);
    void load({ filters: defaultReviewFilters, offset: 0, anchor: selectedSegmentId ?? undefined });
  });

  const loadPosition = (offset: number, anchor?: string) => {
    const intent = { filters: applied, offset, anchor };
    if (savedReadRef.current) savedReadRef.current = intent;
    void load(intent);
  };

  const handleSelectTranslation = (translation: CoreTranslationDto) => {
    if (isLoading || translation.segmentId === selectedSegmentId) return;
    requestLeave(() => {
      if (savedReadRef.current) {
        loadPosition(reviewOffset, translation.segmentId);
      } else applySelectedTranslation(translation);
    });
  };

  const reload = () => requestLeave(() => {
    const position = savedReadRef.current ?? {
      filters: applied, offset: reviewOffset, anchor: selectedSegmentId ?? undefined,
      index: Math.max(0, selectedFilteredIndex)
    };
    void load({ ...position, refreshOptions: true, success: "再読み込みしました" });
  });

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (prompt || event.ctrlKey || event.altKey || event.metaKey || isFormControlTarget(event.target)) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (selectedFilteredIndex === -1) return;

    const nextIndex = selectedFilteredIndex + (event.key === "ArrowDown" ? 1 : -1);
    if (!translations[nextIndex]) return;
    event.preventDefault();
    handleSelectTranslation(translations[nextIndex]);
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
    statusOverride?: CoreTranslationStatus, proceed?: () => void, deletionConfirmed = false, restore?: TranslationHistoryEntry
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

    if (restore && hasDraft) return;
    if (!restore && !statusOverride && needsStatus) {
      setMessage({ kind: "warning", text: t("review.message.chooseStatus") });
      document.getElementById("review-translation-status")?.focus();
      return;
    }

    if (!restore && textRequiredStatuses.includes(nextStatus) && !trimmedText) {
      setMessage({
        kind: "error",
        text: t("review.message.textRequired", { status: translationStatusLabel(t, nextStatus) })
      });
      return;
    }

    if (!restore && !deletionConfirmed && selectedTranslation.translatedText && !trimmedText) {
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
      const response = restore
        ? await restoreTranslation(coreConnection, { ...row, historyId: restore.id })
        : await updateTranslation(coreConnection, {
            ...row,
            translatedText: nextStatus === "untranslated" ? null : draftText,
            translationStatus: nextStatus
          });
      if (!saveRequestInFlightRef.current) return;

      // Core trims edits using Rust str::trim. Restores use the exact snapshot, including null.
      const expectedText = restore ? restore.translatedText :
        nextStatus === "untranslated" ? null : draftText.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
      const saved = response.translation;
      const changed = saved.translatedText !== selectedTranslation.translatedText ||
        saved.translationStatus !== selectedTranslation.translationStatus;
      if (saved.translatedText !== expectedText || saved.translationStatus !== (restore?.translationStatus ?? nextStatus) ||
          (changed && saved.translationRevision === row.expectedRevision)) {
        setMessage({ kind: "warning", text: saveResultUnknownMessage(language) });
        return;
      }

      setTranslations(current => current.map(item => item.segmentId === saved.segmentId ? saved : item));
      const success = restore ? t("review.history.restored") :
        statusOverride === "reviewed" ? "確認済みにしました" : "変更を保存しました";
      const next = !proceed && !restore && advanceAfterSave ? translations[selectedFilteredIndex + 1] : undefined;
      // Only status and translated text can change membership on a translation write.
      // Keep Core responsible for all text matching, even when both sides are searched.
      const needsRefresh = savedReadRef.current !== null ||
        (applied.status !== "all" && saved.translationStatus !== selectedTranslation.translationStatus) ||
        (applied.search !== "" && applied.target !== "source" && saved.translatedText !== selectedTranslation.translatedText) ||
        saved.displayOrder !== selectedTranslation.displayOrder;
      if (!proceed && !needsRefresh) {
        applySelectedTranslation(next ?? saved);
        setMessage({ kind: "success", text: success });
        return;
      }
      applySelectedTranslation(saved);
      // Manual retry keeps the committed row when possible, otherwise its former position.
      const position = {
        filters: applied, offset: reviewOffset, index: selectedFilteredIndex,
        anchor: saved.segmentId, savedId: saved.segmentId
      };
      savedReadRef.current = position;
      if (!proceed) {
        void load({ ...position, anchor: next?.segmentId ?? position.anchor, success });
      }
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      const uncertain = isCoreNetworkError(error) || code === "invalid_response" || code === "invalid_json_response";
      const text = code === "translation_conflict" || code === "segment_conflict"
        ? t("review.history.conflict")
        : uncertain ? saveResultUnknownMessage(language)
        : restore ? t("review.history.restoreError")
        : error instanceof Error ? error.message : "翻訳レビュー行の保存に失敗しました";
      setMessage({ kind: uncertain ? "warning" : "error", text });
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
            onClick={reload}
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
        <div className="review-search-controls">
          <label>
            {t("review.search.target")}
            <select disabled={isSaving} value={reviewFilters.target} onChange={event => updateFilters({ target: event.target.value as ReviewFilters["target"] })}>
              {(["both", "source", "translation"] as const).map(target =>
                <option key={target} value={target}>{t(`review.search.${target}`)}</option>)}
            </select>
          </label>
          <input className="input" type="search" aria-label={t("review.filters.search")}
            placeholder={t("review.search.placeholder")} value={reviewFilters.search} disabled={isSaving}
            onChange={event => updateFilters({ search: event.target.value })}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && hasProjectPath) {
                event.preventDefault();
                search();
              }
            }} />
          <button className="primary-button" type="button" disabled={isSaving || !hasProjectPath} onClick={search}>{t("review.filters.search")}</button>
          <button type="button" disabled={isSaving || !hasProjectPath} onClick={clearFilters}>{t("review.search.clear")}</button>
        </div>
        <div className="review-search-summary small">
          <div role="status">
            <strong>{reviewCountLabel}</strong>
            {summary && <span className="muted">{summary}</span>}
            {pending && <strong className="connection-warning">{t("review.search.pending")}</strong>}
          </div>
          {reviewTotal > reviewLimit && (
            <div className="pagination-toolbar">
              <button
                className="pagination-button"
                disabled={!canGoPreviousReviewPage}
                onClick={() => requestLeave(() => loadPosition(reviewOffset - reviewLimit))}
                type="button"
              >
                {t("shared.pagination.previous")}
              </button>
              <button
                className="pagination-button"
                disabled={!canGoNextReviewPage}
                onClick={() => requestLeave(() => loadPosition(reviewOffset + reviewLimit, nextSegmentId))}
                type="button"
              >
                {t("shared.pagination.next")}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="split-list-detail review-layout">
        <Panel title={t("review.list.title")}>
          {translations.length ? (
            <div className="review-row-list">
              {translations.map((translation, index) => (
                <button
                  className={`list-item review-row-item ${translation.segmentId === selectedSegmentId ? "active" : ""}`}
                  key={translation.segmentId}
                  ref={translation.segmentId === selectedSegmentId ? selectedRow : undefined}
                  aria-current={translation.segmentId === selectedSegmentId ? "true" : undefined}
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
              {hasProjectPath ? (projectTotal === null ? t("review.empty.notLoaded") : projectTotal === 0 ? t("review.search.noRows") : t("review.empty.noMatches")) : t("review.empty.noProject")}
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
                onRestore={(entry) => setPrompt({ kind: "restore", entry })}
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
              void handleSave(undefined, undefined, false, prompt.entry);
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
  onRestore: (entry: TranslationHistoryEntry) => void;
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
                  onClick={() => onRestore(entry)}>{t("review.history.restore")}</button>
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

  return characterNameById.get(characterId) ?? t("review.search.missing");
}

function searchFilters(filters: ReviewFilters): ReviewSearchFilters {
  const value = (v: ReviewValueFilter) => v.startsWith("value:") ? v.slice(6) : undefined;
  return {
    text: filters.search.trim() || undefined, textTarget: filters.target,
    status: filters.status === "all" ? undefined : filters.status,
    chapterContextId: value(filters.chapter), chapterUnset: filters.chapter === REVIEW_FILTER_UNSET,
    sceneContextId: value(filters.scene), sceneUnset: filters.scene === REVIEW_FILTER_UNSET,
    speakerId: value(filters.speaker), speakerUnset: filters.speaker === REVIEW_FILTER_UNSET,
    listenerId: value(filters.listener), listenerUnset: filters.listener === REVIEW_FILTER_UNSET,
    tag: value(filters.tag), tagUnset: filters.tag === REVIEW_FILTER_UNSET,
    sourceFormat: value(filters.format), sourceFormatUnset: filters.format === REVIEW_FILTER_UNSET
  };
}

function missingChoices(rows: Awaited<ReturnType<typeof searchTranslations>>["translations"], options: ReviewSearchOptions) {
  const characters = new Set(options.characters.map(v => v.id));
  const chapters = new Set(options.chapters.map(v => v.id));
  const scenes = new Set(options.scenes.map(v => v.id));
  return rows.some(({ speakerId, listenerId, reviewMeta: meta }) =>
    (speakerId && !characters.has(speakerId)) || (listenerId && !characters.has(listenerId)) ||
    (meta.chapterContextId && !chapters.has(meta.chapterContextId)) || (meta.sceneContextId && !scenes.has(meta.sceneContextId)) ||
    meta.tags.some(tag => !options.tags.includes(tag)) || meta.formats.some(format => !options.formats.includes(format)));
}

// Core cannot anticipate the UI language. Keep literal names ahead of generated
// selection prefixes, and keep system choices distinct in both rows and filters.
function reviewDisplayOptions(t: TranslateFn, data: ReviewSearchOptions): ReviewSearchOptions {
  function labels<T extends { label: string; scopeType?: string }>(items: T[]) {
    const used = new Set([t("segments.filter.all"), t("segments.filter.unset"), t("review.search.missing")]);
    const literal = new Set(items.filter(item => item.scopeType !== "selection").map(item => item.label));
    const names = items.map(item => item.scopeType === "selection"
      ? `${t("segments.context.selectionRange")}: ${item.label}` : item.label);
    const reserved = new Set(names);
    return items.map((item, index) => {
      const base = names[index];
      let label = base;
      if (used.has(base) || (item.scopeType === "selection" && literal.has(base))) {
        let number = 1;
        do { label = `${base} (${number++})`; } while (reserved.has(label) || used.has(label));
      }
      used.add(label);
      return label === item.label ? item : { ...item, label };
    });
  }
  return { ...data, characters: labels(data.characters), chapters: labels(data.chapters), scenes: labels(data.scenes) };
}

const choiceKeys = ["chapter", "scene", "tag", "format", "speaker", "listener"] as const;
function buildReviewFilterOptions(t: TranslateFn, data: ReviewSearchOptions | null, current: ReviewFilters) {
  function choices(key: typeof choiceKeys[number], values: {id: string; label: string}[] = []) {
    const rows: ReviewFilterOption[] = [
      { value: REVIEW_FILTER_ALL, label: t("segments.filter.all") },
      { value: REVIEW_FILTER_UNSET, label: t("segments.filter.unset") }
    ];
    for (const item of values) rows.push({ value: `value:${item.id}`, label: item.label });
    if (!rows.some(row => row.value === current[key])) {
      rows.push({ value: current[key], label: t("review.search.missing") });
    }
    return rows;
  }
  const literal = (id: string) => ({id, label:id});
  return {
    chapter: choices("chapter", data?.chapters),
    scene: choices("scene", data?.scenes),
    speaker: choices("speaker", data?.characters),
    listener: choices("listener", data?.characters),
    tag: choices("tag", data?.tags.map(literal)),
    format: choices("format", data?.formats.map(literal))
  };
}

function describeFilters(t: TranslateFn, filters: ReviewFilters, options: ReturnType<typeof buildReviewFilterOptions>) {
  const parts: string[] = [];
  if (filters.status !== "all") parts.push(t("review.filters.status") + " · " + translationStatusLabel(t, filters.status));
  for (const key of choiceKeys) {
    if (filters[key] === REVIEW_FILTER_ALL) continue;
    const label = options[key].find(row => row.value === filters[key])?.label ?? t("review.search.missing");
    parts.push(t(`review.filters.${key}`) + " · " + label);
  }
  if (filters.search) parts.push(t(`review.search.${filters.target}`) + " · " + filters.search);
  return parts.join(" / ");
}

function reviewDisplayNumber(translation: CoreTranslationDto, offset: number, index: number): number {
  return translation.displayOrder > 0 ? translation.displayOrder : offset + index + 1;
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

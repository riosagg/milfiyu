import { useEffect, useMemo, useRef, useState } from "react";
import {
  createWorkContext,
  deleteWorkContext,
  isCoreNetworkError,
  listSegments,
  listWorkContexts,
  updateWorkContext,
  type CoreProjectDto,
  type CoreSegmentDto,
  type CoreWorkContextDto,
  type CoreWorkContextScopeType,
  type CoreWorkContextStatus
} from "../api/coreClient";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { localizeKnownErrorMessage, useI18n, type I18nKey } from "../i18n";
import type { CoreConnectionConfig } from "../types/ui";

type ChapterSceneContextScreenProps = {
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
  onReloadCoreSegments?: (successMessage?: string) => Promise<unknown>;
};

type WorkContextEditMode = "edit" | "create";
type WorkContextMessageStatus = "idle" | "success" | "warning" | "error";
type WorkContextListFilter = "all" | CoreWorkContextScopeType;
type DeleteCandidate = {
  id: string;
  name: string;
};
type RangePickerTarget = "start" | "end";
type LoadWorkContextOptions = {
  failureMessage?: string;
  failureStatus?: WorkContextMessageStatus;
};

type WorkContextDraft = {
  scopeType: CoreWorkContextScopeType;
  name: string;
  summary: string;
  toneNote: string;
  narrationNote: string;
  translationNote: string;
  status: CoreWorkContextStatus;
  startSegmentId: string;
  endSegmentId: string;
};

const workContextScopeTypes: CoreWorkContextScopeType[] = ["project", "chapter", "scene", "selection"];
const workContextStatuses: CoreWorkContextStatus[] = ["raw_imported", "needs_review", "confirmed", "manual_fixed"];
const workContextListFilters: WorkContextListFilter[] = ["all", ...workContextScopeTypes];
const RANGE_PAGE_LIMIT = 100;

export function ChapterSceneContextScreen({ coreConnection, currentProject, onReloadCoreSegments }: ChapterSceneContextScreenProps) {
  const { language, t } = useI18n();
  const [workContexts, setWorkContexts] = useState<CoreWorkContextDto[]>([]);
  const [segmentCandidates, setSegmentCandidates] = useState<CoreSegmentDto[]>([]);
  const [selectedWorkContextId, setSelectedWorkContextId] = useState<string | undefined>();
  const [editMode, setEditMode] = useState<WorkContextEditMode>("create");
  const [draft, setDraft] = useState<WorkContextDraft>(() => emptyWorkContextDraft());
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<DeleteCandidate | null>(null);
  const [listFilter, setListFilter] = useState<WorkContextListFilter>("all");
  const [rangePickerTarget, setRangePickerTarget] = useState<RangePickerTarget | null>(null);
  const [rangePickerFilter, setRangePickerFilter] = useState("");
  const [messageStatus, setMessageStatus] = useState<WorkContextMessageStatus>("idle");
  const [message, setMessage] = useState("プロジェクトを開くと作品文脈を読み込みできます");
  const loadedProjectPathRef = useRef<string | null>(null);
  const lastProjectPathRef = useRef(coreConnection.projectPath);
  const loadRequestSequenceRef = useRef(0);
  const saveRequestInFlightRef = useRef(false);
  const deleteRequestInFlightRef = useRef(false);

  const selectedWorkContext = workContexts.find((context) => context.id === selectedWorkContextId);
  const currentProjectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === currentProjectPath);
  const canUseCore = isProjectOpen;
  const isWriting = isSaving || isDeleting;
  const canSave = canUseCore && editMode === "edit" && Boolean(selectedWorkContext) && !isSaving && !isDeleting;
  const canCreate = canUseCore && editMode === "create" && !isSaving && !isDeleting;
  const canDelete = canUseCore && editMode === "edit" && Boolean(selectedWorkContext) && !isSaving && !isDeleting;
  const panelTitle = editMode === "create" ? t("workContext.panel.new") : selectedWorkContext?.name ?? t("workContext.panel.unselected");
  const displayedMessage = localizedWorkContextMessage(language, message);
  const visibleWorkContexts = useMemo(() => filterWorkContexts(workContexts, listFilter), [listFilter, workContexts]);
  const visibleWorkContextGroups = useMemo(
    () => groupWorkContextsForDisplay(visibleWorkContexts),
    [visibleWorkContexts]
  );

  useEffect(() => {
    if (!selectedWorkContextId || visibleWorkContexts.some((context) => context.id === selectedWorkContextId)) {
      return;
    }

    setSelectedWorkContextId(undefined);
    setEditMode("create");
    setDraft(emptyWorkContextDraft());
    setRangePickerTarget(null);
    setRangePickerFilter("");
    setDeleteCandidate(null);
    setMessageStatus("idle");
    setMessage(t("workContext.list.selectionHidden"));
  }, [selectedWorkContextId, t, visibleWorkContexts]);

  useEffect(() => {
    const previousProjectPath = lastProjectPathRef.current;

    if (previousProjectPath === coreConnection.projectPath) {
      return;
    }

    lastProjectPathRef.current = coreConnection.projectPath;

    if (loadedProjectPathRef.current === previousProjectPath) {
      loadedProjectPathRef.current = null;
    }

    setWorkContexts([]);
    setSegmentCandidates([]);
    setSelectedWorkContextId(undefined);
    setEditMode("create");
    setDraft(emptyWorkContextDraft());
    setRangePickerTarget(null);
    setRangePickerFilter("");
    setMessageStatus("idle");
    setMessage(
      isProjectOpen
        ? "プロジェクトが切り替わりました。作品文脈を再読み込みしてください"
        : "プロジェクトを開くと、章・シーンごとの作品文脈を登録できます"
    );
  }, [coreConnection.projectPath, isProjectOpen]);

  const loadCoreWorkContexts = async (selectId?: string | null, successMessage?: string, options?: LoadWorkContextOptions) => {
    if (!isProjectOpen) {
      setMessageStatus("error");
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    const requestSequence = ++loadRequestSequenceRef.current;
    setIsLoading(true);
    setMessageStatus("idle");
    setMessage("作品文脈を読み込み中");

    try {
      const [response, segmentResponse] = await Promise.all([
        listWorkContexts(coreConnection, {
          projectPath: currentProjectPath
        }),
        listSegments(coreConnection, {
          projectPath: currentProjectPath,
          limit: RANGE_PAGE_LIMIT,
          offset: 0
        })
      ]);
      const selected =
        selectId === null
          ? undefined
          : response.workContexts.find((context) => context.id === selectId) ?? response.workContexts[0];

      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      loadedProjectPathRef.current = currentProjectPath;
      setWorkContexts(response.workContexts);
      // A manual reload also invalidates cached order labels after external reordering.
      setSegmentCandidates((current) => options ? mergeSegmentCandidates(current, segmentResponse.segments) : segmentResponse.segments);
      setSelectedWorkContextId(selected?.id);
      setEditMode(selected ? "edit" : "create");
      setDraft(selected ? draftFromCoreWorkContext(selected) : emptyWorkContextDraft());
      setMessageStatus("success");
      setMessage(successMessage ?? (selected ? `${response.total}件の作品文脈を読み込みました` : "作品文脈がありません"));
    } catch (error) {
      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      setMessageStatus(options?.failureStatus ?? "error");
      setMessage(options?.failureMessage ?? (error instanceof Error ? error.message : "作品文脈読込でエラーが発生しました"));
    } finally {
      if (requestSequence === loadRequestSequenceRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    const projectPath = currentProjectPath;

    if (!isProjectOpen || !projectPath || loadedProjectPathRef.current === projectPath) {
      return;
    }

    void loadCoreWorkContexts(undefined, "作品文脈を読み込みました");
  }, [currentProjectPath, isProjectOpen]);

  const startNewWorkContext = () => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setEditMode("create");
    setSelectedWorkContextId(undefined);
    setDraft(emptyWorkContextDraft());
    setRangePickerTarget(null);
    setRangePickerFilter("");

    if (!isProjectOpen) {
      setMessageStatus("error");
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    setMessageStatus("idle");
    setMessage("新しい作品文脈を入力してください");
  };

  const selectWorkContext = (context: CoreWorkContextDto) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setEditMode("edit");
    setSelectedWorkContextId(context.id);
    setDraft(draftFromCoreWorkContext(context));
    setRangePickerTarget(null);
    setRangePickerFilter("");
    setMessageStatus("idle");
    setMessage("未保存");
  };

  const saveWorkContext = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canSave || !selectedWorkContext) {
      setMessageStatus("error");
      setMessage("保存する作品文脈を選択してください");
      return;
    }

    saveRequestInFlightRef.current = true;
    loadRequestSequenceRef.current += 1;
    setIsLoading(false);
    setIsSaving(true);

    const validationError = validateDraft(draft);
    if (validationError) {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
      setMessageStatus("error");
      setMessage(validationError);
      return;
    }

    setMessageStatus("idle");
    setMessage("保存中");

    try {
      const response = await updateWorkContext(coreConnection, {
        projectPath: coreConnection.projectPath,
        workContextId: selectedWorkContext.id,
        ...draftToCorePayload(draft, segmentCandidates)
      });

      await loadCoreWorkContexts(response.workContext.id, "保存しました", {
        failureMessage: t("workContext.message.savedWorkContextReloadFailed"),
        failureStatus: "success"
      });
      await refreshSegmentRowsAfterWorkContextChange(
        t,
        onReloadCoreSegments,
        setMessageStatus,
        setMessage,
        "workContext.message.segmentReloadFailed"
      );
    } catch (error) {
      setMessageStatus(isCoreNetworkError(error) ? "warning" : "error");
      setMessage(isCoreNetworkError(error) ? saveResultUnknownMessage(language) : error instanceof Error ? error.message : "保存でエラーが発生しました");
    } finally {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const createNewWorkContext = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canCreate) {
      setMessageStatus("error");
      setMessage("新規作品文脈入力に切り替えてください");
      return;
    }

    saveRequestInFlightRef.current = true;
    loadRequestSequenceRef.current += 1;
    setIsLoading(false);
    setIsSaving(true);

    const validationError = validateDraft(draft);
    if (validationError) {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
      setMessageStatus("error");
      setMessage(validationError);
      return;
    }

    setMessageStatus("idle");
    setMessage("新規作成中");

    try {
      const response = await createWorkContext(coreConnection, {
        projectPath: coreConnection.projectPath,
        ...draftToCorePayload(draft, segmentCandidates)
      });

      await loadCoreWorkContexts(response.workContext.id, "作品文脈を作成しました", {
        failureMessage: t("workContext.message.createdWorkContextReloadFailed"),
        failureStatus: "success"
      });
      await refreshSegmentRowsAfterWorkContextChange(
        t,
        onReloadCoreSegments,
        setMessageStatus,
        setMessage,
        "workContext.message.segmentReloadFailed"
      );
    } catch (error) {
      setMessageStatus(isCoreNetworkError(error) ? "warning" : "error");
      setMessage(isCoreNetworkError(error) ? createResultUnknownMessage(language) : error instanceof Error ? error.message : "新規作成でエラーが発生しました");
    } finally {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const requestDeleteSelectedWorkContext = () => {
    if (deleteRequestInFlightRef.current || saveRequestInFlightRef.current) {
      return;
    }

    if (!canDelete || !selectedWorkContext) {
      setMessageStatus("error");
      setMessage("削除する作品文脈を選択してください");
      return;
    }

    setDeleteCandidate({
      id: selectedWorkContext.id,
      name: selectedWorkContext.name
    });
  };

  const renderWorkContextListItem = (context: CoreWorkContextDto) => (
    <button
      className={`list-item work-context-list-item ${context.id === selectedWorkContextId ? "active" : ""}`}
      key={context.id}
      onClick={() => selectWorkContext(context)}
      disabled={isWriting}
      type="button"
    >
      <span className="list-item-title">
        <span className="work-context-list-title-text">{context.name}</span>
        {visibleWorkContextStatusLabel(t, context.status) ? (
          <span className={`status-badge ${statusClassForWorkContext(context.status)}`}>
            {visibleWorkContextStatusLabel(t, context.status)}
          </span>
        ) : null}
      </span>
      <span className="work-context-meta-line">
        {workContextScopeLabel(t, context.scopeType)} / {rangeLabel(t, context, segmentCandidates)}
      </span>
      {context.summary ? <span className="work-context-summary-line">{context.summary}</span> : null}
    </button>
  );

  const deleteSelectedWorkContext = async () => {
    const target = deleteCandidate;

    if (deleteRequestInFlightRef.current || saveRequestInFlightRef.current || !target) {
      return;
    }

    deleteRequestInFlightRef.current = true;
    loadRequestSequenceRef.current += 1;
    setIsLoading(false);
    setIsDeleting(true);
    setMessageStatus("idle");
    setMessage("削除中");

    try {
      await deleteWorkContext(coreConnection, {
        projectPath: coreConnection.projectPath,
        workContextId: target.id
      });
      setDeleteCandidate(null);
      setSelectedWorkContextId(undefined);
      setEditMode("create");
      setDraft(emptyWorkContextDraft());
      setRangePickerTarget(null);
      setRangePickerFilter("");
      await loadCoreWorkContexts(null, t("workContext.delete.deleted"), {
        failureMessage: t("workContext.delete.deletedReloadFailed"),
        failureStatus: "success"
      });
      await refreshSegmentRowsAfterWorkContextChange(
        t,
        onReloadCoreSegments,
        setMessageStatus,
        setMessage,
        "workContext.delete.segmentReloadFailed"
      );
    } catch (error) {
      setMessageStatus(isCoreNetworkError(error) ? "warning" : "error");
      setMessage(isCoreNetworkError(error) ? deleteResultUnknownMessage(language) : error instanceof Error ? error.message : "削除でエラーが発生しました");
    } finally {
      deleteRequestInFlightRef.current = false;
      setIsDeleting(false);
    }
  };

  return (
    <>
      <ScreenHeader
        title={t("workContext.title")}
        copy={t("workContext.copy")}
        actions={
          <>
            <button disabled={isLoading || isSaving || isDeleting} onClick={() => loadCoreWorkContexts()} type="button">
              {t("workContext.action.reload")}
            </button>
            <button disabled={isSaving || isDeleting} onClick={startNewWorkContext} type="button">
              {t("workContext.action.new")}
            </button>
          </>
        }
      />
      <div className="core-read-bar work-context-status-bar">
        <span className={`connection-pill connection-${canUseCore ? "connected" : "unchecked"}`}>
          {t("workContext.displayData")}: {t("workContext.display.project")}
        </span>
        <span className={`connection-pill connection-${messageStatus === "success" ? "connected" : messageStatus === "warning" ? "warning" : messageStatus === "error" ? "error" : "unchecked"}`}>
          {displayedMessage}
        </span>
      </div>
      <div className="split-list-detail">
        <Panel
          title={t("workContext.list.title")}
          meta={
            <span className="muted small">
              {t("workContext.filteredCount", { shown: visibleWorkContexts.length, total: workContexts.length })}
            </span>
          }
        >
          <div className="work-context-list-controls">
            <label className="compact-field">
              <span>{t("workContext.listFilter.label")}</span>
              <select
                className="compact-select"
                onChange={(event) => setListFilter(event.target.value as WorkContextListFilter)}
                disabled={isWriting}
                value={listFilter}
              >
                {workContextListFilters.map((filter) => (
                  <option key={filter} value={filter}>
                    {workContextListFilterLabel(t, filter)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {visibleWorkContexts.length ? (
            visibleWorkContextGroups.map((group) => (
              <div className="work-context-list-group" key={group.key}>
                {listFilter === "all" ? (
                  <div className="work-context-list-group-title">{workContextScopeLabel(t, group.scopeType)}</div>
                ) : null}
                {group.contexts.map(renderWorkContextListItem)}
              </div>
            ))
          ) : (
            <div className="human-note-copy">
              {canUseCore
                ? workContexts.length
                  ? t("workContext.empty.filtered")
                  : t("workContext.empty.project")
                : t("workContext.empty.noProject")}
            </div>
          )}
        </Panel>
        <Panel title={panelTitle}>
          <div className="human-note-copy">
            {t("workContext.helper.scope")}
          </div>
          <div className="field-grid wide-labels">
            <div className="field-label">{t("workContext.field.scopeType")}</div>
            <select
              className="select"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, scopeType: event.target.value as CoreWorkContextScopeType }))}
              value={draft.scopeType}
            >
              {workContextScopeTypes.map((scopeType) => (
                <option key={scopeType} value={scopeType}>
                  {workContextScopeLabel(t, scopeType)}
                </option>
              ))}
            </select>
            <div className="field-label">{t("workContext.field.name")}</div>
            <input
              className="input"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              value={draft.name}
            />
            <div className="field-label">{t("workContext.field.startSegment")}</div>
            <RangeAnchorPicker
              coreConnection={coreConnection}
              projectPath={currentProjectPath}
              disabled={!canUseCore || isWriting}
              filter={rangePickerTarget === "start" ? rangePickerFilter : ""}
              isOpen={rangePickerTarget === "start"}
              onChange={(value, segment) => {
                if (segment) setSegmentCandidates((current) => mergeSegmentCandidates(current, [segment]));
                setDraft((current) => ({ ...current, startSegmentId: value }));
              }}
              onFilterChange={setRangePickerFilter}
              onToggle={() => {
                setRangePickerTarget((current) => (current === "start" ? null : "start"));
                setRangePickerFilter("");
              }}
              segments={segmentCandidates}
              t={t}
              value={draft.startSegmentId}
            />
            <div className="field-label">{t("workContext.field.endSegment")}</div>
            <RangeAnchorPicker
              coreConnection={coreConnection}
              projectPath={currentProjectPath}
              disabled={!canUseCore || isWriting}
              filter={rangePickerTarget === "end" ? rangePickerFilter : ""}
              isOpen={rangePickerTarget === "end"}
              onChange={(value, segment) => {
                if (segment) setSegmentCandidates((current) => mergeSegmentCandidates(current, [segment]));
                setDraft((current) => ({ ...current, endSegmentId: value }));
              }}
              onFilterChange={setRangePickerFilter}
              onToggle={() => {
                setRangePickerTarget((current) => (current === "end" ? null : "end"));
                setRangePickerFilter("");
              }}
              segments={segmentCandidates}
              t={t}
              value={draft.endSegmentId}
            />
            <div className="field-label">{t("workContext.field.rangeDisplay")}</div>
            <div className="field-helper-box">
              <span>{draftRangeLabel(t, draft, segmentCandidates)}</span>
            </div>
            <div className="field-label">{t("workContext.field.status")}</div>
            <select
              className="select"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as CoreWorkContextStatus }))}
              value={draft.status}
            >
              {workContextStatuses.map((status) => (
                <option key={status} value={status}>
                  {workContextStatusLabel(t, status)}
                </option>
              ))}
            </select>
            <div className="field-label">{t("workContext.field.applyRule")}</div>
            <div className="field-helper-box">
              {t("workContext.applyRule.help")}
            </div>
            <div className="field-label">{t("workContext.field.summary")}</div>
            <textarea
              className="textarea"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, summary: event.target.value }))}
              rows={3}
              value={draft.summary}
            />
            <div className="field-label">{t("workContext.field.toneNote")}</div>
            <textarea
              className="textarea"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, toneNote: event.target.value }))}
              rows={3}
              value={draft.toneNote}
            />
            <div className="field-label">{t("workContext.field.narrationNote")}</div>
            <textarea
              className="textarea"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, narrationNote: event.target.value }))}
              rows={3}
              value={draft.narrationNote}
            />
            <div className="field-label">{t("workContext.field.translationNote")}</div>
            <textarea
              className="textarea"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, translationNote: event.target.value }))}
              rows={4}
              value={draft.translationNote}
            />
          </div>
          <div className="inline-toolbar lower-toolbar">
            {editMode === "create" ? (
              <button className="primary-button" disabled={!canCreate} onClick={createNewWorkContext} type="button">
                {isSaving ? t("workContext.action.creating") : t("workContext.action.create")}
              </button>
            ) : (
              <button className="primary-button" disabled={!canSave} onClick={saveWorkContext} type="button">
                {isSaving ? t("workContext.action.saving") : t("workContext.action.save")}
              </button>
            )}
            {editMode === "edit" ? (
              <button
                className="compact-secondary-button danger-button"
                disabled={!canDelete}
                onClick={requestDeleteSelectedWorkContext}
                type="button"
              >
                {isDeleting ? t("workContext.action.deleting") : t("workContext.action.delete")}
              </button>
            ) : null}
          </div>
        </Panel>
      </div>
      <ConfirmDialog
        body={t("deleteConfirm.body", { name: deleteCandidate?.name ?? "" })}
        cancelLabel={t("deleteConfirm.cancel")}
        confirmLabel={t("deleteConfirm.primary")}
        disabled={isDeleting}
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={deleteSelectedWorkContext}
        open={Boolean(deleteCandidate)}
        title={t("deleteConfirm.title")}
      />
    </>
  );
}

function saveResultUnknownMessage(language: string): string {
  return language === "en"
    ? "Could not confirm the save result. Review your input and save again if needed."
    : "保存結果を確認できませんでした。入力内容を確認し、必要ならもう一度保存してください。";
}

function createResultUnknownMessage(language: string): string {
  return language === "en"
    ? "Could not confirm the create result. Reload and check whether it was created to avoid duplicates."
    : "作成結果を確認できませんでした。重複を避けるため、再読み込みして作成済みか確認してください。";
}

function deleteResultUnknownMessage(language: string): string {
  return language === "en"
    ? "Could not confirm the delete result. Reload and check the current state."
    : "削除結果を確認できませんでした。再読み込みして状態を確認してください。";
}

function emptyWorkContextDraft(): WorkContextDraft {
  return {
    scopeType: "project",
    name: "",
    summary: "",
    toneNote: "",
    narrationNote: "",
    translationNote: "",
    status: "needs_review",
    startSegmentId: "",
    endSegmentId: ""
  };
}

function draftFromCoreWorkContext(context: CoreWorkContextDto): WorkContextDraft {
  return {
    scopeType: context.scopeType,
    name: context.name,
    summary: context.summary ?? "",
    toneNote: context.toneNote ?? "",
    narrationNote: context.narrationNote ?? "",
    translationNote: context.translationNote ?? "",
    status: context.status,
    startSegmentId: context.startSegmentId ?? "",
    endSegmentId: context.endSegmentId ?? ""
  };
}

function draftToCorePayload(draft: WorkContextDraft, segments: CoreSegmentDto[]) {
  return {
    scopeType: draft.scopeType,
    name: draft.name.trim(),
    summary: nullableText(draft.summary),
    toneNote: nullableText(draft.toneNote),
    narrationNote: nullableText(draft.narrationNote),
    translationNote: nullableText(draft.translationNote),
    status: draft.status,
    startSegmentId: normalizedSegmentAnchor(draft.startSegmentId, segments),
    endSegmentId: normalizedSegmentAnchor(draft.endSegmentId, segments)
  };
}

function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function validateDraft(draft: WorkContextDraft): string | null {
  if (!draft.name.trim()) {
    return "名前を入力してください";
  }

  if (!workContextScopeTypes.includes(draft.scopeType)) {
    return "範囲タイプを選択してください";
  }

  if (!workContextStatuses.includes(draft.status)) {
    return "状態を選択してください";
  }

  return null;
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function rangeLabel(t: TranslateFn, context: CoreWorkContextDto, segments: CoreSegmentDto[]): string {
  return segmentRangeLabel(t, context.startSegmentId, context.endSegmentId, segments);
}

function draftRangeLabel(t: TranslateFn, draft: WorkContextDraft, segments: CoreSegmentDto[]): string {
  return segmentRangeLabel(t, nullableText(draft.startSegmentId), nullableText(draft.endSegmentId), segments);
}

function segmentRangeLabel(
  t: TranslateFn,
  startSegmentId: string | null | undefined,
  endSegmentId: string | null | undefined,
  segments: CoreSegmentDto[]
): string {
  const start = segmentRangePoint(startSegmentId, segments);
  const end = segmentRangePoint(endSegmentId, segments);

  if (start && start === end) {
    return t("workContext.range.single", { point: start });
  }

  if (start || end) {
    return t("workContext.range.pair", { start: start ?? t("workContext.unset"), end: end ?? t("workContext.unset") });
  }

  if (startSegmentId || endSegmentId) {
    return t("workContext.range.checking");
  }

  return t("workContext.range.unset");
}

function segmentRangePoint(segmentId: string | null | undefined, segments: CoreSegmentDto[]): string | null {
  const trimmed = segmentId?.trim();
  if (!trimmed) {
    return null;
  }

  const index = segments.findIndex((segment) => segment.id === trimmed);
  if (index !== -1) {
    return String(segments[index].displayOrder > 0 ? segments[index].displayOrder : index + 1);
  }

  const numericLabel = trimmed.match(/^#?(\d+)$/);
  if (numericLabel) {
    return numericLabel[1];
  }

  return null;
}

function normalizedSegmentAnchor(value: string, segments: CoreSegmentDto[]): string | null {
  const trimmed = nullableText(value);
  if (!trimmed) {
    return null;
  }

  if (segments.some((segment) => segment.id === trimmed)) {
    return trimmed;
  }

  const numericLabel = trimmed.match(/^#?(\d+)(?:\s|$)/);
  if (numericLabel) {
    const number = Number.parseInt(numericLabel[1], 10);
    return segments.find((segment) => segment.displayOrder === number)?.id ?? trimmed;
  }

  return trimmed;
}

function segmentAnchorLabel(segment: CoreSegmentDto, index: number): string {
  const preview = segment.sourceText.replace(/\s+/g, " ").trim();
  const shortPreview = preview.length > 42 ? `${preview.slice(0, 42)}...` : preview;

  const number = segment.displayOrder > 0 ? segment.displayOrder : index + 1;
  return shortPreview ? `#${number} ${shortPreview}` : `#${number}`;
}

function mergeSegmentCandidates(current: CoreSegmentDto[], incoming: CoreSegmentDto[]): CoreSegmentDto[] {
  const byId = new Map(current.map((segment) => [segment.id, segment]));
  incoming.forEach((segment) => byId.set(segment.id, segment));
  return [...byId.values()];
}

type RangeAnchorPickerProps = {
  coreConnection: CoreConnectionConfig;
  projectPath: string;
  disabled: boolean;
  filter: string;
  isOpen: boolean;
  onChange: (value: string, segment?: CoreSegmentDto) => void;
  onFilterChange: (value: string) => void;
  onToggle: () => void;
  segments: CoreSegmentDto[];
  t: TranslateFn;
  value: string;
};

function RangeAnchorPicker({
  coreConnection,
  projectPath,
  disabled,
  filter,
  isOpen,
  onChange,
  onFilterChange,
  onToggle,
  segments,
  t,
  value
}: RangeAnchorPickerProps) {
  const { language } = useI18n();
  const [query, setQuery] = useState({ search: "", offset: 0 });
  const [page, setPage] = useState<{ segments: CoreSegmentDto[]; total: number; offset: number }>({ segments: [], total: 0, offset: 0 });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSequenceRef = useRef(0);
  const selectedLabel = selectedSegmentAnchorLabel(t, value, segments);

  useEffect(() => {
    const sequence = ++requestSequenceRef.current;
    if (!isOpen || disabled) {
      setIsLoading(false);
      if (!isOpen) setQuery((current) => current.search || current.offset ? { search: "", offset: 0 } : current);
      return;
    }

    setIsLoading(true);
    setError(null);
    void listSegments(coreConnection, {
      projectPath,
      limit: RANGE_PAGE_LIMIT,
      offset: query.offset,
      filters: query.search ? { textSearch: query.search } : undefined
    }).then((response) => {
      if (sequence === requestSequenceRef.current) setPage(response);
    }).catch((failure) => {
      if (sequence === requestSequenceRef.current) {
        setPage({ segments: [], total: 0, offset: 0 });
        setError(failure instanceof Error ? failure.message : "");
      }
    }).finally(() => {
      if (sequence === requestSequenceRef.current) setIsLoading(false);
    });
    return () => { requestSequenceRef.current += 1; };
  }, [coreConnection.baseUrl, coreConnection.token, disabled, isOpen, projectPath, query]);

  const search = () => {
    const input = filter.trim();
    const number = /^#?\d+$/.test(input) ? Number(input.replace(/^#/, "")) : null;
    if (number !== null && (!Number.isSafeInteger(number) || number < 1)) return;
    setQuery({ search: number === null ? input : "", offset: number === null ? 0 : Math.floor((number - 1) / RANGE_PAGE_LIMIT) * RANGE_PAGE_LIMIT });
  };

  return (
    <div className="range-anchor-picker">
      <div className="range-anchor-control">
        <button
          className="range-anchor-summary"
          disabled={disabled}
          onClick={onToggle}
          title={selectedLabel}
          type="button"
        >
          {selectedLabel}
        </button>
        {value.trim() ? (
          <button
            className="compact-secondary-button range-anchor-clear"
            disabled={disabled}
            onClick={() => onChange("")}
            type="button"
          >
            {t("workContext.range.clear")}
          </button>
        ) : null}
      </div>
      {isOpen && !disabled ? (
        <div className="range-anchor-panel">
          <div className="range-anchor-panel-header">
            <input
              className="input range-anchor-filter"
              onChange={(event) => onFilterChange(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); search(); } }}
              maxLength={200}
              aria-label={t("workContext.range.filterPlaceholder")}
              placeholder={t("workContext.range.filterPlaceholder")}
              value={filter}
            />
            <button
              className="compact-secondary-button"
              disabled={isLoading}
              onClick={search}
              type="button"
            >
              {t("segments.filter.applySearch")}
            </button>
          </div>
          <div className="pagination-toolbar">
            <span className="muted small" aria-live="polite">
              {isLoading ? t("workContext.range.loading") : t("segments.list.pageRange", {
                start: page.segments.length ? page.offset + 1 : 0,
                end: page.segments.length ? page.offset + page.segments.length : 0,
                total: page.total
              })}
            </span>
            <button className="pagination-button" disabled={isLoading || page.offset <= 0} onClick={() => setQuery((current) => ({ ...current, offset: Math.max(0, page.offset - RANGE_PAGE_LIMIT) }))} type="button">
              {t("shared.pagination.previous")}
            </button>
            <button className="pagination-button" disabled={isLoading || page.offset + RANGE_PAGE_LIMIT >= page.total} onClick={() => setQuery((current) => ({ ...current, offset: page.offset + RANGE_PAGE_LIMIT }))} type="button">
              {t("shared.pagination.next")}
            </button>
            {filter || query.search ? (
              <button className="compact-secondary-button" disabled={isLoading} onClick={() => { onFilterChange(""); setQuery({ search: "", offset: 0 }); }} type="button">
                {t("segments.filter.clearSearch")}
              </button>
            ) : null}
            <button
              className="compact-secondary-button"
              onClick={() => {
                onChange("");
                onFilterChange("");
                onToggle();
              }}
              type="button"
            >
              {t("workContext.range.optional")}
            </button>
          </div>
          {error !== null ? <p className="muted small" role="alert">{error ? localizeKnownErrorMessage(language, error) : t("workContext.range.loadFailed")}</p> : null}
          <div className="range-anchor-list">
            {!isLoading && page.segments.length ? (
              page.segments.map((segment, index) => {
                const label = segmentAnchorLabel(segment, page.offset + index);

                return (
                  <button
                    className={`range-anchor-option ${segment.id === value ? "active" : ""}`}
                    key={segment.id}
                    onClick={() => {
                      onChange(segment.id, segment);
                      onFilterChange("");
                      onToggle();
                    }}
                    title={label}
                    type="button"
                  >
                    {label}
                  </button>
                );
              })
            ) : (
              <span className="muted small">{isLoading ? t("workContext.range.loading") : t("workContext.range.noSegments")}</span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function selectedSegmentAnchorLabel(t: TranslateFn, value: string, segments: CoreSegmentDto[]): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return t("workContext.range.optional");
  }

  const segmentIndex = segments.findIndex((segment) => segment.id === trimmed);
  if (segmentIndex !== -1) {
    return segmentAnchorLabel(segments[segmentIndex], segmentIndex);
  }

  const numericLabel = trimmed.match(/^#?(\d+)(?:\s|$)/);
  if (numericLabel) {
    const index = segments.findIndex((segment) => segment.displayOrder === Number(numericLabel[1]));
    if (index !== -1) {
      return segmentAnchorLabel(segments[index], index);
    }
  }

  return t("workContext.range.unresolved");
}

async function refreshSegmentRowsAfterWorkContextChange(
  t: TranslateFn,
  onReloadCoreSegments: ChapterSceneContextScreenProps["onReloadCoreSegments"],
  setMessageStatus: (status: WorkContextMessageStatus) => void,
  setMessage: (message: string) => void,
  failureMessageKey: I18nKey
) {
  if (!onReloadCoreSegments) {
    return;
  }

  try {
    await onReloadCoreSegments(t("workContext.message.applied"));
  } catch {
    setMessageStatus("success");
    setMessage(t(failureMessageKey));
  }
}

function workContextScopeLabel(t: TranslateFn, scopeType: CoreWorkContextScopeType): string {
  const keys: Record<CoreWorkContextScopeType, I18nKey> = {
    project: "workContext.scope.project",
    chapter: "workContext.scope.chapter",
    scene: "workContext.scope.scene",
    selection: "workContext.scope.selection"
  };

  return t(keys[scopeType]);
}

function workContextListFilterLabel(t: TranslateFn, filter: WorkContextListFilter): string {
  if (filter === "all") {
    return t("workContext.listFilter.all");
  }

  const keys: Record<CoreWorkContextScopeType, I18nKey> = {
    project: "workContext.listFilter.project",
    chapter: "workContext.listFilter.chapter",
    scene: "workContext.listFilter.scene",
    selection: "workContext.listFilter.selection"
  };

  return t(keys[filter]);
}

function filterWorkContexts(contexts: CoreWorkContextDto[], filter: WorkContextListFilter): CoreWorkContextDto[] {
  if (filter === "all") {
    return contexts;
  }

  return contexts.filter((context) => context.scopeType === filter);
}

function groupWorkContextsForDisplay(
  contexts: CoreWorkContextDto[]
): Array<{ key: string; scopeType: CoreWorkContextScopeType; contexts: CoreWorkContextDto[] }> {
  return workContextScopeTypes
    .map((scopeType) => ({
      key: scopeType,
      scopeType,
      contexts: contexts.filter((context) => context.scopeType === scopeType)
    }))
    .filter((group) => group.contexts.length > 0);
}

function workContextStatusLabel(t: TranslateFn, status: CoreWorkContextStatus): string {
  const keys: Record<CoreWorkContextStatus, I18nKey> = {
    raw_imported: "workContext.status.raw",
    needs_review: "workContext.status.needsReview",
    confirmed: "workContext.status.confirmed",
    manual_fixed: "workContext.status.manualFixed"
  };

  return t(keys[status]);
}

function statusClassForWorkContext(status: CoreWorkContextStatus): string {
  const classes: Record<CoreWorkContextStatus, string> = {
    raw_imported: "status-unset",
    needs_review: "status-review",
    confirmed: "status-confirmed",
    manual_fixed: "status-override"
  };

  return classes[status];
}

function visibleWorkContextStatusLabel(t: TranslateFn, status: CoreWorkContextStatus): string | null {
  return workContextStatusLabel(t, status);
}

function localizedWorkContextMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "プロジェクトを開くと作品文脈を読み込みできます": "Open a project to load Work Context.",
    "プロジェクトが切り替わりました。作品文脈を再読み込みしてください": "Project changed. Reload Work Context.",
    "プロジェクトを開くと、章・シーンごとの作品文脈を登録できます": "Open a project to register Work Context for chapters and scenes.",
    "Dashboardでプロジェクトを作成または開いてください": "Create or open a project on the Dashboard.",
    "作品文脈を読み込み中": "Loading Work Context...",
    "作品文脈がありません": "No Work Context entries.",
    "作品文脈読込でエラーが発生しました": "Failed to load Work Context.",
    "作品文脈を読み込みました": "Work Context loaded.",
    "新しい作品文脈を入力してください": "Enter a new Work Context entry.",
    "未保存": "Unsaved",
    "保存する作品文脈を選択してください": "Select a Work Context entry to save.",
    "保存中": "Saving...",
    "保存しました": "Saved.",
    "保存でエラーが発生しました": "Failed to save.",
    "新規作品文脈入力に切り替えてください": "Switch to new Work Context entry.",
    "新規作成中": "Creating...",
    "作品文脈を作成しました": "Work Context created.",
    "新規作成でエラーが発生しました": "Failed to create Work Context.",
    "名前を入力してください": "Enter a name.",
    "範囲タイプを選択してください": "Select a scope type.",
    "状態を選択してください": "Select a status."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  return message.replace(/^(\d+)件の作品文脈を読み込みました$/, "Loaded $1 Work Context entries.");
}

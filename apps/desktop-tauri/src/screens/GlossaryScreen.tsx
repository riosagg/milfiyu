import { useEffect, useMemo, useRef, useState } from "react";
import {
  createGlossaryTerm,
  deleteGlossaryTerm,
  isCoreNetworkError,
  listGlossaryTerms,
  updateGlossaryTerm,
  type CoreProjectDto,
  type CoreGlossaryStatus,
  type CoreGlossaryTermDto
} from "../api/coreClient";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useI18n, type I18nKey } from "../i18n";
import { glossary as mockGlossary } from "../mock/fixtures";
import type { CoreConnectionConfig, GlossaryRow, WorkStatus } from "../types/ui";

type GlossaryScreenProps = {
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
};

type GlossaryDataSource = "mock" | "core";
type GlossaryEditMode = "edit" | "create";
type GlossaryMessageStatus = "idle" | "success" | "warning" | "error";
type DeleteCandidate = {
  id: string;
  name: string;
};
type LoadGlossaryOptions = {
  failureMessage?: string;
  failureStatus?: GlossaryMessageStatus;
};

type GlossaryDraft = {
  sourceTerm: string;
  targetTerm: string;
  category: string;
  note: string;
  status: CoreGlossaryStatus;
};

const glossaryStatuses: CoreGlossaryStatus[] = ["raw_imported", "needs_review", "confirmed", "manual_fixed"];

export function GlossaryScreen({ coreConnection, currentProject }: GlossaryScreenProps) {
  const { language, t } = useI18n();
  const [coreTerms, setCoreTerms] = useState<CoreGlossaryTermDto[]>([]);
  const [selectedTermId, setSelectedTermId] = useState<string | undefined>();
  const [dataSource, setDataSource] = useState<GlossaryDataSource>("core");
  const [editMode, setEditMode] = useState<GlossaryEditMode>("create");
  const [draft, setDraft] = useState<GlossaryDraft>(() => emptyGlossaryDraft());
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<DeleteCandidate | null>(null);
  const [messageStatus, setMessageStatus] = useState<GlossaryMessageStatus>("idle");
  const [message, setMessage] = useState("プロジェクトを開くと、翻訳で固定したい用語を登録できます");
  const loadedProjectPathRef = useRef<string | null>(null);
  const lastProjectPathRef = useRef(coreConnection.projectPath);
  const loadRequestSequenceRef = useRef(0);
  const saveRequestInFlightRef = useRef(false);
  const deleteRequestInFlightRef = useRef(false);

  const selectedCoreTerm = coreTerms.find((term) => term.id === selectedTermId);
  const selectedMockTerm = useMemo(() => {
    return mockGlossary.find((term) => term.source === selectedTermId) ?? mockGlossary[0];
  }, [selectedTermId]);
  const currentProjectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === currentProjectPath);
  const canUseCore = dataSource === "core" && isProjectOpen;
  const isWriting = isSaving || isDeleting;
  const canSave = canUseCore && editMode === "edit" && Boolean(selectedCoreTerm) && !isSaving && !isDeleting;
  const canCreate = canUseCore && editMode === "create" && !isSaving && !isDeleting;
  const canDelete = canUseCore && editMode === "edit" && Boolean(selectedCoreTerm) && !isSaving && !isDeleting;
  const panelTitle =
    editMode === "create"
      ? t("glossary.panel.newTerm")
      : dataSource === "core"
        ? selectedCoreTerm?.sourceTerm ?? t("glossary.panel.unselected")
        : selectedMockTerm?.source ?? t("glossary.panel.unselected");
  const displayedMessage = localizedGlossaryMessage(language, message);

  useEffect(() => {
    const previousProjectPath = lastProjectPathRef.current;

    if (previousProjectPath === coreConnection.projectPath) {
      return;
    }

    lastProjectPathRef.current = coreConnection.projectPath;

    if (loadedProjectPathRef.current === previousProjectPath) {
      loadedProjectPathRef.current = null;
      setCoreTerms([]);
    }

    if (dataSource === "core") {
      loadedProjectPathRef.current = null;
      setCoreTerms([]);
      setSelectedTermId(undefined);
      setEditMode("create");
      setDraft(emptyGlossaryDraft());
      setMessageStatus("idle");
      setMessage(isProjectOpen ? "プロジェクトが切り替わりました。再読み込みしてください" : "プロジェクトを開くと、翻訳で固定したい用語を登録できます");
      setDataSource("core");
    }
  }, [coreConnection.projectPath, dataSource, isProjectOpen]);

  const loadCoreGlossary = async (selectId?: string | null, successMessage?: string, options?: LoadGlossaryOptions) => {
    if (!isProjectOpen) {
      setMessageStatus("error");
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    const requestSequence = ++loadRequestSequenceRef.current;
    setIsLoading(true);
    setMessageStatus("idle");
    setMessage("用語集を読み込み中");

    try {
      const response = await listGlossaryTerms(coreConnection, {
        projectPath: coreConnection.projectPath
      });
      const selected = selectId === null ? undefined : response.glossary.find((term) => term.id === selectId) ?? response.glossary[0];

      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      loadedProjectPathRef.current = coreConnection.projectPath;
      setCoreTerms(response.glossary);
      setDataSource("core");
      setSelectedTermId(selected?.id);
      setEditMode(selected ? "edit" : "create");
      setDraft(selected ? draftFromCoreTerm(selected) : emptyGlossaryDraft());
      setMessageStatus("success");
      setMessage(successMessage ?? (selected ? `${response.total}件の用語を読み込みました` : "用語がありません"));
    } catch (error) {
      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      setMessageStatus(options?.failureStatus ?? "error");
      setMessage(options?.failureMessage ?? (error instanceof Error ? error.message : "用語集読込でエラーが発生しました"));
    } finally {
      if (requestSequence === loadRequestSequenceRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    const projectPath = coreConnection.projectPath.trim();

    if (!isProjectOpen || !projectPath || loadedProjectPathRef.current === projectPath) {
      return;
    }

    void loadCoreGlossary(undefined, "用語集を自動読み込みしました");
  }, [coreConnection.projectPath, isProjectOpen]);

  const restoreMockGlossary = () => {
    const selected = mockGlossary[0];
    setDataSource("mock");
    setCoreTerms([]);
    setSelectedTermId(selected?.source);
    setEditMode("edit");
    setDraft(draftFromMockTerm(t, selected));
    setMessageStatus("idle");
    setMessage("サンプルデータを表示中");
  };

  const startNewTerm = () => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setEditMode("create");
    setSelectedTermId(undefined);
    setDraft(emptyGlossaryDraft());

    if (dataSource !== "core") {
      setMessageStatus("error");
      setMessage("プロジェクトデータ表示時のみ新規作成できます");
      return;
    }

    if (!isProjectOpen) {
      setMessageStatus("error");
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    setMessageStatus("idle");
    setMessage("新しい用語を追加できます");
  };

  const selectCoreTerm = (term: CoreGlossaryTermDto) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setDataSource("core");
    setEditMode("edit");
    setSelectedTermId(term.id);
    setDraft(draftFromCoreTerm(term));
    setMessageStatus("idle");
    setMessage("未保存");
  };

  const selectMockTerm = (term: GlossaryRow) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setDataSource("mock");
    setEditMode("edit");
    setSelectedTermId(term.source);
    setDraft(draftFromMockTerm(t, term));
    setMessageStatus("idle");
    setMessage("サンプル表示中。保存は無効です");
  };

  const saveTerm = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canSave || !selectedCoreTerm) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "保存する用語を選択してください" : "プロジェクトデータ表示時のみ保存できます");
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
      const response = await updateGlossaryTerm(coreConnection, {
        projectPath: coreConnection.projectPath,
        glossaryTermId: selectedCoreTerm.id,
        ...draftToCorePayload(draft)
      });

      await loadCoreGlossary(response.glossaryTerm.id, "保存しました", {
        failureMessage: "用語は保存しました。用語一覧の再読み込みは手動で確認してください",
        failureStatus: "success"
      });
    } catch (error) {
      setMessageStatus(isCoreNetworkError(error) ? "warning" : "error");
      setMessage(isCoreNetworkError(error) ? saveResultUnknownMessage(language) : error instanceof Error ? error.message : "保存でエラーが発生しました");
    } finally {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const createNewTerm = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canCreate) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "新規用語入力に切り替えてください" : "プロジェクトデータ表示時のみ新規作成できます");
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
      const response = await createGlossaryTerm(coreConnection, {
        projectPath: coreConnection.projectPath,
        ...draftToCorePayload(draft)
      });

      await loadCoreGlossary(response.glossaryTerm.id, "用語を作成しました", {
        failureMessage: "用語は作成しました。用語一覧の再読み込みは手動で確認してください",
        failureStatus: "success"
      });
    } catch (error) {
      setMessageStatus(isCoreNetworkError(error) ? "warning" : "error");
      setMessage(isCoreNetworkError(error) ? createResultUnknownMessage(language) : error instanceof Error ? error.message : "新規作成でエラーが発生しました");
    } finally {
      saveRequestInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const requestDeleteSelectedTerm = () => {
    if (deleteRequestInFlightRef.current || saveRequestInFlightRef.current) {
      return;
    }

    if (!canDelete || !selectedCoreTerm) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "削除する用語を選択してください" : "プロジェクトデータ表示時のみ削除できます");
      return;
    }

    setDeleteCandidate({
      id: selectedCoreTerm.id,
      name: selectedCoreTerm.sourceTerm
    });
  };

  const deleteSelectedTerm = async () => {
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
      await deleteGlossaryTerm(coreConnection, {
        projectPath: coreConnection.projectPath,
        glossaryTermId: target.id
      });
      setDeleteCandidate(null);
      setSelectedTermId(undefined);
      setEditMode("create");
      setDraft(emptyGlossaryDraft());
      await loadCoreGlossary(null, t("glossary.delete.deleted"), {
        failureMessage: t("glossary.delete.deletedReloadFailed"),
        failureStatus: "success"
      });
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
        title={t("glossary.title")}
        copy={t("glossary.copy")}
        actions={
          <>
            <button disabled={isLoading || isSaving || isDeleting} onClick={() => loadCoreGlossary()} type="button">
              {t("glossary.action.reload")}
            </button>
            <button disabled={isSaving || isDeleting} onClick={startNewTerm} type="button">
              {t("glossary.action.newTerm")}
            </button>
          </>
        }
      />
      <div className="core-read-bar glossary-status-bar">
        <span className={`connection-pill connection-${dataSource === "core" ? "connected" : "unchecked"}`}>
          {t("glossary.displayData")}: {dataSource === "core" ? t("glossary.display.project") : t("glossary.display.sample")}
        </span>
        <span className={`connection-pill connection-${messageStatus === "success" ? "connected" : messageStatus === "warning" ? "warning" : messageStatus === "error" ? "error" : "unchecked"}`}>
          {displayedMessage}
        </span>
      </div>
      <div className="split-list-detail">
        <Panel
          title={t("glossary.list.title")}
          meta={
            <span className="muted small">
              {dataSource === "core"
                ? t("glossary.count", { count: coreTerms.length })
                : t("glossary.sampleCount", { count: mockGlossary.length })}
            </span>
          }
        >
          {dataSource === "core" ? (
            coreTerms.length ? (
              coreTerms.map((term) => (
                <button
                  className={`list-item ${term.id === selectedTermId ? "active" : ""}`}
                  key={term.id}
                  onClick={() => selectCoreTerm(term)}
                  disabled={isWriting}
                  type="button"
                >
                  <span className="list-item-title">
                    <span>{term.sourceTerm}</span>
                    {visibleGlossaryStatusLabel(t, term.status) ? (
                      <span className={`status-badge ${statusClassForGlossary(term.status)}`}>
                        {visibleGlossaryStatusLabel(t, term.status)}
                      </span>
                    ) : null}
                  </span>
                  <span className="muted small">
                    {term.targetTerm ?? t("glossary.noTargetTerm")} / {term.category ?? t("glossary.noCategory")}
                  </span>
                </button>
              ))
            ) : (
              <div className="human-note-copy">
                {isProjectOpen ? t("glossary.empty.project") : t("glossary.empty.noProject")}
              </div>
            )
          ) : (
            mockGlossary.map((term, index) => (
              <button
                className={`list-item ${term.source === selectedTermId || (!selectedTermId && index === 0) ? "active" : ""}`}
                key={term.source}
                onClick={() => selectMockTerm(term)}
                disabled={isWriting}
                type="button"
              >
                <span className="list-item-title">
                  <span>{term.source}</span>
                  <StatusBadge status={term.status} />
                </span>
                <span className="muted small">
                  {term.target} / {term.rule}
                </span>
              </button>
            ))
          )}
        </Panel>
        <Panel title={panelTitle}>
          <div className="human-note-copy">
            {t("glossary.helper.priority")}
          </div>
          <div className="field-grid">
            <div className="field-label">{t("glossary.field.sourceTerm")}</div>
              <input
                className="input"
                disabled={!canUseCore || isWriting}
                onChange={(event) => setDraft((current) => ({ ...current, sourceTerm: event.target.value }))}
                value={draft.sourceTerm}
              />
            <div className="field-label">{t("glossary.field.targetTerm")}</div>
              <input
                className="input"
                disabled={!canUseCore || isWriting}
                onChange={(event) => setDraft((current) => ({ ...current, targetTerm: event.target.value }))}
                value={draft.targetTerm}
              />
            <div className="field-label">{t("glossary.field.category")}</div>
              <input
                className="input"
                disabled={!canUseCore || isWriting}
                onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))}
                value={draft.category}
              />
            <div className="field-label">{t("glossary.field.status")}</div>
              <select
                className="select"
                disabled={!canUseCore || isWriting}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, status: event.target.value as CoreGlossaryStatus }))
                }
                value={draft.status}
              >
                {glossaryStatuses.map((status) => (
                  <option key={status} value={status}>
                    {glossaryStatusLabel(t, status)}
                  </option>
                ))}
              </select>
            <div className="field-label">{t("glossary.field.note")}</div>
              <textarea
                className="textarea"
                disabled={!canUseCore || isWriting}
                onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))}
                rows={5}
                value={draft.note}
              />
          </div>
          <div className="inline-toolbar lower-toolbar">
            {editMode === "create" ? (
              <button className="primary-button" disabled={!canCreate} onClick={createNewTerm} type="button">
                {isSaving ? t("glossary.action.creating") : t("glossary.action.create")}
              </button>
            ) : (
              <button className="primary-button" disabled={!canSave} onClick={saveTerm} type="button">
                {isSaving ? t("glossary.action.saving") : t("glossary.action.save")}
              </button>
            )}
            {editMode === "edit" && dataSource === "core" ? (
              <button
                className="compact-secondary-button danger-button"
                disabled={!canDelete}
                onClick={requestDeleteSelectedTerm}
                type="button"
              >
                {isDeleting ? t("glossary.action.deleting") : t("glossary.action.delete")}
              </button>
            ) : null}
            {dataSource !== "core" ? <span className="muted small">{t("glossary.sampleSaveDisabled")}</span> : null}
          </div>
        </Panel>
      </div>
      <ConfirmDialog
        body={t("deleteConfirm.body", { name: deleteCandidate?.name ?? "" })}
        cancelLabel={t("deleteConfirm.cancel")}
        confirmLabel={t("deleteConfirm.primary")}
        disabled={isDeleting}
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={deleteSelectedTerm}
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

function emptyGlossaryDraft(): GlossaryDraft {
  return {
    sourceTerm: "",
    targetTerm: "",
    category: "",
    note: "",
    status: "raw_imported"
  };
}

function draftFromCoreTerm(term: CoreGlossaryTermDto): GlossaryDraft {
  return {
    sourceTerm: term.sourceTerm,
    targetTerm: term.targetTerm ?? "",
    category: term.category ?? "",
    note: term.note ?? "",
    status: term.status
  };
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function draftFromMockTerm(t: TranslateFn, term: GlossaryRow | undefined): GlossaryDraft {
  if (!term) {
    return emptyGlossaryDraft();
  }

  return {
    sourceTerm: term.source,
    targetTerm: term.target,
    category: term.tags.join(", "),
    note: t("glossary.sampleRule", { rule: term.rule }),
    status: workStatusToGlossaryStatus(term.status)
  };
}

function draftToCorePayload(draft: GlossaryDraft) {
  return {
    sourceTerm: draft.sourceTerm.trim(),
    targetTerm: nullableText(draft.targetTerm),
    category: nullableText(draft.category),
    note: nullableText(draft.note),
    status: draft.status
  };
}

function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function validateDraft(draft: GlossaryDraft): string | null {
  if (!draft.sourceTerm.trim()) {
    return "原文用語を入力してください";
  }

  if (!glossaryStatuses.includes(draft.status)) {
    return "状態を選択してください";
  }

  return null;
}

function glossaryStatusLabel(t: TranslateFn, status: CoreGlossaryStatus): string {
  const keys: Record<CoreGlossaryStatus, I18nKey> = {
    raw_imported: "glossary.status.rawImported",
    needs_review: "glossary.status.needsReview",
    confirmed: "glossary.status.confirmed",
    manual_fixed: "glossary.status.manualFixed"
  };

  return t(keys[status]);
}

function statusClassForGlossary(status: CoreGlossaryStatus): string {
  const classes: Record<CoreGlossaryStatus, string> = {
    raw_imported: "status-unset",
    needs_review: "status-review",
    confirmed: "status-confirmed",
    manual_fixed: "status-override"
  };

  return classes[status];
}

function visibleGlossaryStatusLabel(t: TranslateFn, status: CoreGlossaryStatus): string | null {
  return status === "raw_imported" ? null : glossaryStatusLabel(t, status);
}

function workStatusToGlossaryStatus(status: WorkStatus): CoreGlossaryStatus {
  if (status === "review" || status === "issue") {
    return "needs_review";
  }

  if (status === "confirmed") {
    return "confirmed";
  }

  return "raw_imported";
}

function localizedGlossaryMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "プロジェクトを開くと、翻訳で固定したい用語を登録できます": "Open a project to register terms that should stay fixed in translation.",
    "プロジェクトが切り替わりました。再読み込みしてください": "Project changed. Reload the glossary.",
    "Dashboardでプロジェクトを作成または開いてください": "Create or open a project on the Dashboard.",
    "用語集を読み込み中": "Loading glossary...",
    "用語がありません": "No glossary terms.",
    "用語集読込でエラーが発生しました": "Failed to load glossary.",
    "用語集を自動読み込みしました": "Glossary loaded automatically.",
    "サンプルデータを表示中": "Showing sample data.",
    "プロジェクトデータ表示時のみ新規作成できます": "New terms can be created only while showing project data.",
    "新しい用語を追加できます": "You can add a new term.",
    "未保存": "Unsaved",
    "サンプル表示中。保存は無効です": "Showing sample data. Saving is disabled.",
    "保存する用語を選択してください": "Select a term to save.",
    "プロジェクトデータ表示時のみ保存できます": "Saving is available only for project data.",
    "保存中": "Saving...",
    "保存しました": "Saved.",
    "用語は保存しました。用語一覧の再読み込みは手動で確認してください": "Term was saved. Reload the glossary manually if needed.",
    "保存でエラーが発生しました": "Failed to save.",
    "新規用語入力に切り替えてください": "Switch to new-term entry.",
    "新規作成中": "Creating...",
    "用語を作成しました": "Term created.",
    "用語は作成しました。用語一覧の再読み込みは手動で確認してください": "Term was created. Reload the glossary manually if needed.",
    "新規作成でエラーが発生しました": "Failed to create term.",
    "原文用語を入力してください": "Enter a source term.",
    "状態を選択してください": "Select a status."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  let localized = message;
  localized = localized.replace(/^(\d+)件の用語を読み込みました$/, "Loaded $1 terms.");

  return localized;
}

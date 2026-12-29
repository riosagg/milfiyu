import { useEffect, useMemo, useRef, useState } from "react";
import {
  createRelation,
  deleteRelation,
  isCoreNetworkError,
  listCharacters,
  listRelations,
  updateRelation,
  type CoreCharacterDto,
  type CoreProjectDto,
  type CoreRelationDto,
  type CoreRelationStatus
} from "../api/coreClient";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useI18n, type I18nKey } from "../i18n";
import { relationPairs } from "../mock/fixtures";
import type { CoreConnectionConfig, RelationRow, WorkStatus } from "../types/ui";

type RelationshipScreenProps = {
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
};

type RelationDataSource = "mock" | "core";
type RelationEditMode = "edit" | "create";
type RelationListMode = "list" | "bySpeaker";
type RelationMessageStatus = "idle" | "success" | "warning" | "error";
type DeleteCandidate = {
  id: string;
  name: string;
};
type LoadRelationOptions = {
  failureMessage?: string;
  failureStatus?: RelationMessageStatus;
};

type RelationDraft = {
  speakerCharacterId: string;
  listenerCharacterId: string;
  relationLabel: string;
  addressing: string;
  toneNote: string;
  translationNote: string;
  status: CoreRelationStatus;
};

const relationStatuses: CoreRelationStatus[] = ["raw_imported", "needs_review", "confirmed", "manual_fixed"];

export function RelationshipScreen({ coreConnection, currentProject }: RelationshipScreenProps) {
  const { language, t } = useI18n();
  const [coreRelations, setCoreRelations] = useState<CoreRelationDto[]>([]);
  const [coreCharacters, setCoreCharacters] = useState<CoreCharacterDto[]>([]);
  const [selectedRelationId, setSelectedRelationId] = useState<string | undefined>();
  const [dataSource, setDataSource] = useState<RelationDataSource>("core");
  const [editMode, setEditMode] = useState<RelationEditMode>("create");
  const [listMode, setListMode] = useState<RelationListMode>("list");
  const [draft, setDraft] = useState<RelationDraft>(() => emptyRelationDraft([]));
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<DeleteCandidate | null>(null);
  const [messageStatus, setMessageStatus] = useState<RelationMessageStatus>("idle");
  const [message, setMessage] = useState("プロジェクトを開くと、キャラクター同士の関係性を登録できます");
  const loadedProjectPathRef = useRef<string | null>(null);
  const lastProjectPathRef = useRef(coreConnection.projectPath);
  const loadRequestSequenceRef = useRef(0);
  const saveRequestInFlightRef = useRef(false);
  const deleteRequestInFlightRef = useRef(false);

  const selectedCoreRelation = coreRelations.find((relation) => relation.id === selectedRelationId);
  const selectedMockRelation = useMemo(() => {
    return relationPairs.find((relation) => relation.pair === selectedRelationId) ?? relationPairs[0];
  }, [selectedRelationId]);
  const currentProjectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === currentProjectPath);
  const canUseCore = dataSource === "core" && isProjectOpen;
  const isWriting = isSaving || isDeleting;
  const canSave = canUseCore && editMode === "edit" && Boolean(selectedCoreRelation) && !isSaving && !isDeleting;
  const canCreate = canUseCore && editMode === "create" && !isSaving && !isDeleting;
  const canDelete = canUseCore && editMode === "edit" && Boolean(selectedCoreRelation) && !isSaving && !isDeleting;
  const panelTitle =
    editMode === "create"
      ? t("relation.panel.newRelation")
      : dataSource === "core" && selectedCoreRelation
        ? relationPairLabel(t, selectedCoreRelation, coreCharacters)
        : selectedMockRelation?.pair ?? t("relation.panel.unselected");
  const relationGroups = useMemo(() => groupRelationsBySpeaker(coreRelations), [coreRelations]);
  const displayedMessage = localizedRelationMessage(language, message);

  useEffect(() => {
    const previousProjectPath = lastProjectPathRef.current;

    if (previousProjectPath === coreConnection.projectPath) {
      return;
    }

    lastProjectPathRef.current = coreConnection.projectPath;

    if (loadedProjectPathRef.current === previousProjectPath) {
      loadedProjectPathRef.current = null;
      setCoreRelations([]);
      setCoreCharacters([]);
    }

    if (dataSource === "core") {
      loadedProjectPathRef.current = null;
      setCoreRelations([]);
      setCoreCharacters([]);
      setSelectedRelationId(undefined);
      setEditMode("create");
      setDraft(emptyRelationDraft([]));
      setMessageStatus("idle");
      setMessage(isProjectOpen ? "プロジェクトが切り替わりました。再読み込みしてください" : "プロジェクトを開くと、キャラクター同士の関係性を登録できます");
      setDataSource("core");
    }
  }, [coreConnection.projectPath, dataSource, isProjectOpen]);

  const loadCoreRelations = async (selectId?: string | null, successMessage?: string, options?: LoadRelationOptions) => {
    if (!isProjectOpen) {
      setMessageStatus("error");
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    const requestSequence = ++loadRequestSequenceRef.current;
    setIsLoading(true);
    setMessageStatus("idle");
    setMessage("キャラクターと関係性を読み込み中");

    try {
      const [charactersResponse, relationsResponse] = await Promise.all([
        listCharacters(coreConnection, { projectPath: coreConnection.projectPath }),
        listRelations(coreConnection, { projectPath: coreConnection.projectPath })
      ]);
      const selected =
        selectId === null
          ? undefined
          : relationsResponse.relations.find((relation) => relation.id === selectId) ?? relationsResponse.relations[0];

      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      loadedProjectPathRef.current = coreConnection.projectPath;
      setCoreCharacters(charactersResponse.characters);
      setCoreRelations(relationsResponse.relations);
      setDataSource("core");
      setSelectedRelationId(selected?.id);
      setEditMode(selected ? "edit" : "create");
      setDraft(selected ? draftFromCoreRelation(selected) : emptyRelationDraft(charactersResponse.characters));
      setMessageStatus("success");
      setMessage(
        successMessage ??
          (selected
            ? `${relationsResponse.total}件の関係性と${charactersResponse.total}件のキャラクターを読み込みました`
            : "関係性ルールはまだありません。新しい関係性を追加してください。")
      );
    } catch (error) {
      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      setMessageStatus(options?.failureStatus ?? "error");
      setMessage(options?.failureMessage ?? (error instanceof Error ? error.message : "関係性読込でエラーが発生しました"));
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

    void loadCoreRelations(undefined, "関係性を自動読み込みしました");
  }, [coreConnection.projectPath, isProjectOpen]);

  const restoreMockRelations = () => {
    const selected = relationPairs[0];
    setDataSource("mock");
    setListMode("list");
    setCoreRelations([]);
    setCoreCharacters([]);
    setSelectedRelationId(selected?.pair);
    setEditMode("edit");
    setDraft(draftFromMockRelation(t, selected));
    setMessageStatus("idle");
    setMessage("サンプルデータを表示中");
  };

  const startNewRelation = () => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setEditMode("create");
    setSelectedRelationId(undefined);
    setDraft(emptyRelationDraft(coreCharacters));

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
    setMessage("新しい関係性を追加できます");
  };

  const selectCoreRelation = (relation: CoreRelationDto) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setDataSource("core");
    setEditMode("edit");
    setSelectedRelationId(relation.id);
    setDraft(draftFromCoreRelation(relation));
    setMessageStatus("idle");
    setMessage("未保存");
  };

  const selectMockRelation = (relation: RelationRow) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setDataSource("mock");
    setListMode("list");
    setEditMode("edit");
    setSelectedRelationId(relation.pair);
    setDraft(draftFromMockRelation(t, relation));
    setMessageStatus("idle");
    setMessage("サンプル表示中。保存は無効です");
  };

  const saveRelation = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canSave || !selectedCoreRelation) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "保存する関係性を選択してください" : "プロジェクトデータ表示時のみ保存できます");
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
      const response = await updateRelation(coreConnection, {
        projectPath: coreConnection.projectPath,
        relationId: selectedCoreRelation.id,
        ...draftToCorePayload(draft)
      });

      await loadCoreRelations(response.relation.id, "保存しました", {
        failureMessage: "関係性は保存しました。関係性一覧の再読み込みは手動で確認してください",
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

  const createNewRelation = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canCreate) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "新規関係性入力に切り替えてください" : "プロジェクトデータ表示時のみ新規作成できます");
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
      const response = await createRelation(coreConnection, {
        projectPath: coreConnection.projectPath,
        ...draftToCorePayload(draft)
      });

      await loadCoreRelations(response.relation.id, "関係性を作成しました", {
        failureMessage: "関係性は作成しました。関係性一覧の再読み込みは手動で確認してください",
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

  const requestDeleteSelectedRelation = () => {
    if (deleteRequestInFlightRef.current || saveRequestInFlightRef.current) {
      return;
    }

    if (!canDelete || !selectedCoreRelation) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "削除する関係性を選択してください" : "プロジェクトデータ表示時のみ削除できます");
      return;
    }

    setDeleteCandidate({
      id: selectedCoreRelation.id,
      name: relationPairLabel(t, selectedCoreRelation, coreCharacters)
    });
  };

  const deleteSelectedRelation = async () => {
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
      await deleteRelation(coreConnection, {
        projectPath: coreConnection.projectPath,
        relationId: target.id
      });
      setDeleteCandidate(null);
      setSelectedRelationId(undefined);
      setEditMode("create");
      setDraft(emptyRelationDraft(coreCharacters));
      await loadCoreRelations(null, t("relation.delete.deleted"), {
        failureMessage: t("relation.delete.deletedReloadFailed"),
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
        title={t("relation.title")}
        copy={t("relation.copy")}
        actions={
          <>
            <button disabled={isLoading || isSaving || isDeleting} onClick={() => loadCoreRelations()} type="button">
              {t("relation.action.reload")}
            </button>
            <button disabled={isSaving || isDeleting} onClick={startNewRelation} type="button">
              {t("relation.action.newRelation")}
            </button>
          </>
        }
      />
      <div className="core-read-bar relationship-status-bar">
        <span className={`connection-pill connection-${dataSource === "core" ? "connected" : "unchecked"}`}>
          {t("relation.displayData")}: {dataSource === "core" ? t("relation.display.project") : t("relation.display.sample")}
        </span>
        <span className={`connection-pill connection-${messageStatus === "success" ? "connected" : messageStatus === "warning" ? "warning" : messageStatus === "error" ? "error" : "unchecked"}`}>
          {displayedMessage}
        </span>
        <span className="muted small">{t("relation.statusBar.help")}</span>
      </div>
      <div className="split-list-detail">
        <Panel
          title={t("relation.list.title")}
          meta={
            <span className="muted small">
              {dataSource === "core"
                ? t("relation.count", { count: coreRelations.length })
                : t("relation.sampleCount", { count: relationPairs.length })}
            </span>
          }
        >
          <div className="relation-view-toggle" role="tablist" aria-label={t("relation.viewToggle")}>
            <button
              aria-selected={listMode === "list"}
              className={`detail-tab ${listMode === "list" ? "active" : ""}`}
              onClick={() => setListMode("list")}
              role="tab"
              type="button"
            >
              {t("relation.view.list")}
            </button>
            <button
              aria-selected={listMode === "bySpeaker"}
              className={`detail-tab ${listMode === "bySpeaker" ? "active" : ""}`}
              disabled={!canUseCore || isWriting}
              onClick={() => setListMode("bySpeaker")}
              role="tab"
              type="button"
            >
              {t("relation.view.byCharacter")}
            </button>
          </div>
          {dataSource === "core" ? (
            coreRelations.length ? (
              listMode === "bySpeaker" ? (
                <RelationGroupList
                  disabled={isWriting}
                  characters={coreCharacters}
                  groups={relationGroups}
                  onSelect={selectCoreRelation}
                  selectedRelationId={selectedRelationId}
                  t={t}
                />
              ) : (
                coreRelations.map((relation) => (
                  <RelationListItem
                    disabled={isWriting}
                    characters={coreCharacters}
                    key={relation.id}
                    onSelect={selectCoreRelation}
                    relation={relation}
                    selectedRelationId={selectedRelationId}
                    t={t}
                  />
                ))
              )
            ) : (
              <div className="human-note-copy">
                {isProjectOpen ? t("relation.empty.project") : t("relation.empty.noProject")}
              </div>
            )
          ) : (
            relationPairs.map((relation, index) => (
              <button
                className={`list-item ${relation.pair === selectedRelationId || (!selectedRelationId && index === 0) ? "active" : ""}`}
                key={relation.pair}
                onClick={() => selectMockRelation(relation)}
                disabled={isWriting}
                type="button"
              >
                <span className="list-item-title">
                  <span>{relation.pair}</span>
                  <StatusBadge status={relation.status} />
                </span>
                <span className="muted small">
                  {t("relation.mockOccurrenceCount", { count: relation.count })} / {relation.preset}
                </span>
              </button>
            ))
          )}
        </Panel>
        <Panel title={panelTitle}>
          <div className="human-note-copy">
            {t("relation.helper.fields")}
          </div>
          {dataSource === "core" && coreCharacters.length === 0 ? (
            <div className="human-note-copy">{t("relation.empty.charactersRequired")}</div>
          ) : null}
          <div className="field-grid wide-labels">
            <div className="field-label">{t("relation.field.speaker")}</div>
            <div className="relation-character-field">
              <select
                className="select"
                disabled={!canUseCore || isWriting}
                onChange={(event) => setDraft((current) => ({ ...current, speakerCharacterId: event.target.value }))}
                value={draft.speakerCharacterId}
              >
                {characterOptions(t, coreCharacters, draft.speakerCharacterId, t("relation.placeholder.speaker"))}
              </select>
              <span className="muted small">{selectedCharacterHelper(t, draft.speakerCharacterId, coreCharacters)}</span>
            </div>
            <div className="field-label">{t("relation.field.listener")}</div>
            <div className="relation-character-field">
              <select
                className="select"
                disabled={!canUseCore || isWriting}
                onChange={(event) => setDraft((current) => ({ ...current, listenerCharacterId: event.target.value }))}
                value={draft.listenerCharacterId}
              >
                {characterOptions(t, coreCharacters, draft.listenerCharacterId, t("relation.placeholder.listener"))}
              </select>
              <span className="muted small">{selectedCharacterHelper(t, draft.listenerCharacterId, coreCharacters)}</span>
            </div>
            <div className="field-label">{t("relation.field.relationLabel")}</div>
            <input
              className="input"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, relationLabel: event.target.value }))}
              value={draft.relationLabel}
            />
            <div className="field-label">{t("relation.field.addressing")}</div>
            <input
              className="input"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, addressing: event.target.value }))}
              value={draft.addressing}
            />
            <div className="field-label">{t("relation.field.status")}</div>
            <select
              className="select"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as CoreRelationStatus }))}
              value={draft.status}
            >
              {relationStatuses.map((status) => (
                <option key={status} value={status}>
                  {relationStatusLabel(t, status)}
                </option>
              ))}
            </select>
            <div className="field-label">{t("relation.field.toneNote")}</div>
            <textarea
              className="textarea"
              disabled={!canUseCore || isWriting}
              onChange={(event) => setDraft((current) => ({ ...current, toneNote: event.target.value }))}
              rows={4}
              value={draft.toneNote}
            />
            <div className="field-label">{t("relation.field.translationNote")}</div>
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
              <button className="primary-button" disabled={!canCreate} onClick={createNewRelation} type="button">
                {isSaving ? t("relation.action.creating") : t("relation.action.create")}
              </button>
            ) : (
              <button className="primary-button" disabled={!canSave} onClick={saveRelation} type="button">
                {isSaving ? t("relation.action.saving") : t("relation.action.save")}
              </button>
            )}
            {editMode === "edit" && dataSource === "core" ? (
              <button
                className="compact-secondary-button danger-button"
                disabled={!canDelete}
                onClick={requestDeleteSelectedRelation}
                type="button"
              >
                {isDeleting ? t("relation.action.deleting") : t("relation.action.delete")}
              </button>
            ) : null}
            {dataSource === "core" ? null : <span className="muted small">{t("relation.sampleSaveDisabled")}</span>}
          </div>
        </Panel>
      </div>
      <ConfirmDialog
        body={t("deleteConfirm.body", { name: deleteCandidate?.name ?? "" })}
        cancelLabel={t("deleteConfirm.cancel")}
        confirmLabel={t("deleteConfirm.primary")}
        disabled={isDeleting}
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={deleteSelectedRelation}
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

function RelationListItem({
  characters,
  disabled,
  onSelect,
  relation,
  selectedRelationId,
  t
}: {
  characters: CoreCharacterDto[];
  disabled: boolean;
  onSelect: (relation: CoreRelationDto) => void;
  relation: CoreRelationDto;
  selectedRelationId: string | undefined;
  t: TranslateFn;
}) {
  return (
    <button
      className={`list-item ${relation.id === selectedRelationId ? "active" : ""}`}
      onClick={() => onSelect(relation)}
      disabled={disabled}
      type="button"
    >
      <span className="list-item-title">
        <span className="relation-pair-main">{relationPairLabel(t, relation, characters)}</span>
        {visibleRelationStatusLabel(t, relation.status) ? (
          <span className={`status-badge ${statusClassForRelation(relation.status)}`}>
            {visibleRelationStatusLabel(t, relation.status)}
          </span>
        ) : null}
      </span>
      <span className="relation-meta-line">
        {relation.relationLabel ?? t("relation.noRelationLabel")} / {relation.addressing ?? t("relation.noAddressing")}
      </span>
    </button>
  );
}

function RelationGroupList({
  characters,
  disabled,
  groups,
  onSelect,
  selectedRelationId,
  t
}: {
  characters: CoreCharacterDto[];
  disabled: boolean;
  groups: Array<{ speakerCharacterId: string; relations: CoreRelationDto[] }>;
  onSelect: (relation: CoreRelationDto) => void;
  selectedRelationId: string | undefined;
  t: TranslateFn;
}) {
  return (
    <div className="relation-group-list">
      {groups.map((group) => (
        <section className="relation-group" key={group.speakerCharacterId}>
          <div className="relation-group-head">
            <strong>{characterLabel(t, group.speakerCharacterId, characters)}</strong>
            <span className="muted small">{t("relation.count", { count: group.relations.length })}</span>
          </div>
          <div className="relation-group-items">
            {group.relations.map((relation) => (
              <button
                className={`relation-child-item ${relation.id === selectedRelationId ? "active" : ""}`}
                key={relation.id}
                onClick={() => onSelect(relation)}
                disabled={disabled}
                type="button"
              >
                <span className="list-item-title">
                  <span className="relation-pair-main">
                    → {characterLabel(t, relation.listenerCharacterId, characters)}
                  </span>
                  {visibleRelationStatusLabel(t, relation.status) ? (
                    <span className={`status-badge ${statusClassForRelation(relation.status)}`}>
                      {visibleRelationStatusLabel(t, relation.status)}
                    </span>
                  ) : null}
                </span>
                <span className="relation-meta-line">
                  {relation.relationLabel ?? t("relation.noRelationLabel")} / {relation.addressing ?? t("relation.noAddressing")}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function emptyRelationDraft(characters: CoreCharacterDto[]): RelationDraft {
  return {
    speakerCharacterId: characters[0]?.id ?? "",
    listenerCharacterId: characters[1]?.id ?? "",
    relationLabel: "",
    addressing: "",
    toneNote: "",
    translationNote: "",
    status: "raw_imported"
  };
}

function draftFromCoreRelation(relation: CoreRelationDto): RelationDraft {
  return {
    speakerCharacterId: relation.speakerCharacterId,
    listenerCharacterId: relation.listenerCharacterId,
    relationLabel: relation.relationLabel ?? "",
    addressing: relation.addressing ?? "",
    toneNote: relation.toneNote ?? "",
    translationNote: relation.translationNote ?? "",
    status: relation.status
  };
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function draftFromMockRelation(t: TranslateFn, relation: RelationRow | undefined): RelationDraft {
  if (!relation) {
    return emptyRelationDraft([]);
  }

  const [speaker = "", listener = ""] = relation.pair.split("->").map((value) => value.trim());

  return {
    speakerCharacterId: speaker,
    listenerCharacterId: listener,
    relationLabel: relation.preset,
    addressing: "",
    toneNote: t("relation.sampleCountNote", { count: relation.count }),
    translationNote: t("relation.sampleRule"),
    status: workStatusToRelationStatus(relation.status)
  };
}

function draftToCorePayload(draft: RelationDraft) {
  return {
    speakerCharacterId: draft.speakerCharacterId.trim(),
    listenerCharacterId: draft.listenerCharacterId.trim(),
    relationLabel: nullableText(draft.relationLabel),
    addressing: nullableText(draft.addressing),
    toneNote: nullableText(draft.toneNote),
    translationNote: nullableText(draft.translationNote),
    status: draft.status
  };
}

function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function validateDraft(draft: RelationDraft): string | null {
  if (!draft.speakerCharacterId.trim()) {
    return "話者を選択してください";
  }

  if (!draft.listenerCharacterId.trim()) {
    return "受話者を選択してください";
  }

  if (!relationStatuses.includes(draft.status)) {
    return "状態を選択してください";
  }

  return null;
}

function relationPairLabel(t: TranslateFn, relation: CoreRelationDto, characters: CoreCharacterDto[]): string {
  return `${characterLabel(t, relation.speakerCharacterId, characters)} → ${characterLabel(t, relation.listenerCharacterId, characters)}`;
}

function groupRelationsBySpeaker(relations: CoreRelationDto[]): Array<{ speakerCharacterId: string; relations: CoreRelationDto[] }> {
  const groups = new Map<string, CoreRelationDto[]>();

  relations.forEach((relation) => {
    const existing = groups.get(relation.speakerCharacterId);

    if (existing) {
      existing.push(relation);
      return;
    }

    groups.set(relation.speakerCharacterId, [relation]);
  });

  return Array.from(groups, ([speakerCharacterId, groupedRelations]) => ({
    speakerCharacterId,
    relations: groupedRelations
  }));
}

function characterLabel(t: TranslateFn, characterId: string, characters: CoreCharacterDto[]): string {
  const character = characters.find((candidate) => candidate.id === characterId);

  if (!character) {
    return t("relation.unregisteredCharacter");
  }

  return character.displayName;
}

function selectedCharacterHelper(t: TranslateFn, characterId: string, characters: CoreCharacterDto[]): string {
  if (!characterId.trim()) {
    return t("relation.unset");
  }

  const known = characters.find((character) => character.id === characterId);

  return known ? t("relation.selectedCharacter", { name: known.displayName }) : t("relation.unregisteredCharacter");
}

function characterOptions(t: TranslateFn, characters: CoreCharacterDto[], selectedId: string, placeholder: string) {
  const selectedIsKnown = !selectedId || characters.some((character) => character.id === selectedId);

  return (
    <>
      <option value="">{placeholder}</option>
      {!selectedIsKnown ? <option value={selectedId}>{t("relation.unregisteredCharacter")}</option> : null}
      {characters.map((character) => (
        <option key={character.id} value={character.id}>
          {character.displayName}
        </option>
      ))}
    </>
  );
}

function relationStatusLabel(t: TranslateFn, status: CoreRelationStatus): string {
  const keys: Record<CoreRelationStatus, I18nKey> = {
    raw_imported: "relation.status.rawImported",
    needs_review: "relation.status.needsReview",
    confirmed: "relation.status.confirmed",
    manual_fixed: "relation.status.manualFixed"
  };

  return t(keys[status]);
}

function statusClassForRelation(status: CoreRelationStatus): string {
  const classes: Record<CoreRelationStatus, string> = {
    raw_imported: "status-unset",
    needs_review: "status-review",
    confirmed: "status-confirmed",
    manual_fixed: "status-override"
  };

  return classes[status];
}

function visibleRelationStatusLabel(t: TranslateFn, status: CoreRelationStatus): string | null {
  return status === "raw_imported" ? null : relationStatusLabel(t, status);
}

function workStatusToRelationStatus(status: WorkStatus): CoreRelationStatus {
  if (status === "review" || status === "issue") {
    return "needs_review";
  }

  if (status === "confirmed") {
    return "confirmed";
  }

  if (status === "override") {
    return "manual_fixed";
  }

  return "raw_imported";
}

function localizedRelationMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "プロジェクトを開くと、キャラクター同士の関係性を登録できます": "Open a project to register character relations.",
    "プロジェクトが切り替わりました。再読み込みしてください": "Project changed. Reload relations.",
    "Dashboardでプロジェクトを作成または開いてください": "Create or open a project on the Dashboard.",
    "キャラクターと関係性を読み込み中": "Loading characters and relations...",
    "関係性ルールはまだありません。新しい関係性を追加してください。": "No relation rules yet. Add a new relation.",
    "関係性読込でエラーが発生しました": "Failed to load relations.",
    "関係性を自動読み込みしました": "Relations loaded automatically.",
    "サンプルデータを表示中": "Showing sample data.",
    "プロジェクトデータ表示時のみ新規作成できます": "New relations can be created only while showing project data.",
    "新しい関係性を追加できます": "You can add a new relation.",
    "未保存": "Unsaved",
    "サンプル表示中。保存は無効です": "Showing sample data. Saving is disabled.",
    "保存する関係性を選択してください": "Select a relation to save.",
    "プロジェクトデータ表示時のみ保存できます": "Saving is available only for project data.",
    "保存中": "Saving...",
    "保存しました": "Saved.",
    "関係性は保存しました。関係性一覧の再読み込みは手動で確認してください": "Relation was saved. Reload relations manually if needed.",
    "保存でエラーが発生しました": "Failed to save.",
    "新規関係性入力に切り替えてください": "Switch to new-relation entry.",
    "新規作成中": "Creating...",
    "関係性を作成しました": "Relation created.",
    "関係性は作成しました。関係性一覧の再読み込みは手動で確認してください": "Relation was created. Reload relations manually if needed.",
    "新規作成でエラーが発生しました": "Failed to create relation.",
    "話者を選択してください": "Select a speaker.",
    "受話者を選択してください": "Select a listener.",
    "状態を選択してください": "Select a status."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  return message.replace(/^(\d+)件の関係性と(\d+)件のキャラクターを読み込みました$/, "Loaded $1 relations and $2 characters.");
}

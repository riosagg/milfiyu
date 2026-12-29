import { useEffect, useMemo, useRef, useState } from "react";
import {
  createCharacter,
  deleteCharacter,
  isCoreNetworkError,
  listCharacters,
  updateCharacter,
  type CoreCharacterDto,
  type CoreProjectDto,
  type CoreCharacterStatus
} from "../api/coreClient";
import {
  CharacterCardForm,
  characterStatusLabel,
  type CharacterDraft
} from "../components/CharacterCardForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useI18n, type I18nKey } from "../i18n";
import { characters as mockCharacters } from "../mock/fixtures";
import type { CharacterRow, CoreConnectionConfig, WorkStatus } from "../types/ui";

type CharacterScreenProps = {
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
};

type CharacterDataSource = "mock" | "core";
type CharacterEditMode = "edit" | "create";
type CharacterMessageStatus = "idle" | "success" | "warning" | "error";
type DeleteCandidate = {
  id: string;
  name: string;
};
type LoadCharacterOptions = {
  failureMessage?: string;
  failureStatus?: CharacterMessageStatus;
};

export function CharacterScreen({ coreConnection, currentProject }: CharacterScreenProps) {
  const { language, t } = useI18n();
  const [coreCharacters, setCoreCharacters] = useState<CoreCharacterDto[]>([]);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | undefined>();
  const [dataSource, setDataSource] = useState<CharacterDataSource>("core");
  const [editMode, setEditMode] = useState<CharacterEditMode>("create");
  const [draft, setDraft] = useState<CharacterDraft>(() => emptyCharacterDraft());
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<DeleteCandidate | null>(null);
  const [messageStatus, setMessageStatus] = useState<CharacterMessageStatus>("idle");
  const [message, setMessage] = useState("プロジェクトを開くと、キャラクターを登録できます");
  const loadedProjectPathRef = useRef<string | null>(null);
  const lastProjectPathRef = useRef(coreConnection.projectPath);
  const loadRequestSequenceRef = useRef(0);
  const saveRequestInFlightRef = useRef(false);
  const deleteRequestInFlightRef = useRef(false);

  const selectedCoreCharacter = coreCharacters.find((character) => character.id === selectedCharacterId);
  const selectedMockCharacter = useMemo(() => {
    return mockCharacters.find((character) => character.name === selectedCharacterId) ?? mockCharacters[0];
  }, [selectedCharacterId]);
  const currentProjectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === currentProjectPath);
  const canUseCore = dataSource === "core" && isProjectOpen;
  const isWriting = isSaving || isDeleting;
  const canSave = canUseCore && editMode === "edit" && Boolean(selectedCoreCharacter) && !isSaving && !isDeleting;
  const canCreate = canUseCore && editMode === "create" && !isSaving && !isDeleting;
  const canDelete = canUseCore && editMode === "edit" && Boolean(selectedCoreCharacter) && !isSaving && !isDeleting;
  const panelTitle =
    editMode === "create"
      ? t("character.panel.newCharacter")
      : dataSource === "core"
        ? selectedCoreCharacter?.displayName ?? t("character.panel.unselected")
        : selectedMockCharacter?.name ?? t("character.panel.unselected");
  const displayedMessage = localizedCharacterMessage(language, message);

  useEffect(() => {
    const previousProjectPath = lastProjectPathRef.current;

    if (previousProjectPath === coreConnection.projectPath) {
      return;
    }

    lastProjectPathRef.current = coreConnection.projectPath;

    if (loadedProjectPathRef.current === previousProjectPath) {
      loadedProjectPathRef.current = null;
      setCoreCharacters([]);
    }

    if (dataSource === "core") {
      loadedProjectPathRef.current = null;
      setCoreCharacters([]);
      setSelectedCharacterId(undefined);
      setEditMode("create");
      setDraft(emptyCharacterDraft());
      setMessageStatus("idle");
      setMessage(isProjectOpen ? "プロジェクトが切り替わりました。キャラクターを再読み込みしてください" : "プロジェクトを開くと、キャラクターを登録できます");
      setDataSource("core");
    }
  }, [coreConnection.projectPath, dataSource, isProjectOpen]);

  const loadCoreCharacters = async (selectId?: string | null, successMessage?: string, options?: LoadCharacterOptions) => {
    if (!isProjectOpen) {
      setMessageStatus("error");
      setMessage("Dashboardでプロジェクトを作成または開いてください");
      return;
    }

    const requestSequence = ++loadRequestSequenceRef.current;
    setIsLoading(true);
    setMessageStatus("idle");
    setMessage("キャラクターを読み込み中");

    try {
      const response = await listCharacters(coreConnection, {
        projectPath: coreConnection.projectPath
      });
      const selected =
        selectId === null
          ? undefined
          : response.characters.find((character) => character.id === selectId) ?? response.characters[0];

      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      loadedProjectPathRef.current = coreConnection.projectPath;
      setCoreCharacters(response.characters);
      setDataSource("core");
      setSelectedCharacterId(selected?.id);
      setEditMode(selected ? "edit" : "create");
      setDraft(selected ? draftFromCoreCharacter(selected) : emptyCharacterDraft());
      setMessageStatus("success");
      setMessage(successMessage ?? (selected ? `${response.total}件のキャラクターを読み込みました` : "キャラクターがありません"));
    } catch (error) {
      if (requestSequence !== loadRequestSequenceRef.current) {
        return;
      }

      setMessageStatus(options?.failureStatus ?? "error");
      setMessage(options?.failureMessage ?? (error instanceof Error ? error.message : "キャラクター読込でエラーが発生しました"));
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

    void loadCoreCharacters(undefined, "キャラクターを自動読み込みしました");
  }, [coreConnection.projectPath, isProjectOpen]);

  const restoreMockCharacters = () => {
    const selected = mockCharacters[0];
    setDataSource("mock");
    setCoreCharacters([]);
    setSelectedCharacterId(selected?.name);
    setEditMode("edit");
    setDraft(draftFromMockCharacter(selected));
    setMessageStatus("idle");
    setMessage("サンプルデータを表示中");
  };

  const startNewCharacter = () => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setEditMode("create");
    setSelectedCharacterId(undefined);
    setDraft(emptyCharacterDraft());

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
    setMessage("新規キャラクターを入力してください");
  };

  const selectCoreCharacter = (character: CoreCharacterDto) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setDataSource("core");
    setEditMode("edit");
    setSelectedCharacterId(character.id);
    setDraft(draftFromCoreCharacter(character));
    setMessageStatus("idle");
    setMessage("未保存");
  };

  const selectMockCharacter = (character: CharacterRow) => {
    if (saveRequestInFlightRef.current || deleteRequestInFlightRef.current) return;
    setDataSource("mock");
    setEditMode("edit");
    setSelectedCharacterId(character.name);
    setDraft(draftFromMockCharacter(character));
    setMessageStatus("idle");
    setMessage("サンプル表示中。保存は無効です");
  };

  const saveCharacter = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canSave || !selectedCoreCharacter) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "保存するキャラクターを選択してください" : "プロジェクトデータ表示時のみ保存できます");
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
      const response = await updateCharacter(coreConnection, {
        projectPath: coreConnection.projectPath,
        characterId: selectedCoreCharacter.id,
        ...draftToCorePayload(draft)
      });

      await loadCoreCharacters(response.character.id, "保存しました", {
        failureMessage: "キャラクターは保存しました。キャラクター一覧の再読み込みは手動で確認してください",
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

  const createNewCharacter = async () => {
    if (saveRequestInFlightRef.current) {
      return;
    }

    if (!canCreate) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "新規キャラクター入力に切り替えてください" : "プロジェクトデータ表示時のみ新規作成できます");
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
      const response = await createCharacter(coreConnection, {
        projectPath: coreConnection.projectPath,
        ...draftToCorePayload(draft)
      });

      await loadCoreCharacters(response.character.id, "キャラクターを作成しました", {
        failureMessage: "キャラクターは作成しました。キャラクター一覧の再読み込みは手動で確認してください",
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

  const requestDeleteSelectedCharacter = () => {
    if (deleteRequestInFlightRef.current || saveRequestInFlightRef.current) {
      return;
    }

    if (!canDelete || !selectedCoreCharacter) {
      setMessageStatus("error");
      setMessage(dataSource === "core" ? "削除するキャラクターを選択してください" : "プロジェクトデータ表示時のみ削除できます");
      return;
    }

    setDeleteCandidate({
      id: selectedCoreCharacter.id,
      name: selectedCoreCharacter.displayName
    });
  };

  const deleteSelectedCharacter = async () => {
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
      await deleteCharacter(coreConnection, {
        projectPath: coreConnection.projectPath,
        characterId: target.id
      });
      setDeleteCandidate(null);
      setSelectedCharacterId(undefined);
      setEditMode("create");
      setDraft(emptyCharacterDraft());
      await loadCoreCharacters(null, t("character.delete.deleted"), {
        failureMessage: t("character.delete.deletedReloadFailed"),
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
        title={t("character.title")}
        copy={t("character.copy")}
        actions={
          <>
            <button disabled={isLoading || isSaving || isDeleting} onClick={() => loadCoreCharacters()} type="button">
              {t("character.action.reload")}
            </button>
            <button disabled={isSaving || isDeleting} onClick={startNewCharacter} type="button">
              {t("character.action.newCharacter")}
            </button>
          </>
        }
      />
      <div className="core-read-bar character-status-bar">
        <span className={`connection-pill connection-${dataSource === "core" ? "connected" : "unchecked"}`}>
          {t("character.displayData")}: {dataSource === "core" ? t("character.display.project") : t("character.display.sample")}
        </span>
        <span className={`connection-pill connection-${messageStatus === "success" ? "connected" : messageStatus === "warning" ? "warning" : messageStatus === "error" ? "error" : "unchecked"}`}>
          {displayedMessage}
        </span>
        <span className="muted small">{t("character.statusBar.help")}</span>
      </div>
      <div className="split-list-detail">
        <Panel
          title={t("character.list.title")}
          meta={
            <span className="muted small">
              {dataSource === "core"
                ? t("character.count", { count: coreCharacters.length })
                : t("character.sampleCount", { count: mockCharacters.length })}
            </span>
          }
        >
          {dataSource === "core" ? (
            coreCharacters.length ? (
              coreCharacters.map((character) => (
                <button
                  className={`list-item ${character.id === selectedCharacterId ? "active" : ""}`}
                  key={character.id}
                  onClick={() => selectCoreCharacter(character)}
                  disabled={isWriting}
                  type="button"
                >
                  <span className="list-item-title">
                    <span>{character.displayName}</span>
                    {visibleCharacterStatusLabel(t, character.status) ? (
                      <span className={`status-badge ${statusClassForCharacter(character.status)}`}>
                        {visibleCharacterStatusLabel(t, character.status)}
                      </span>
                    ) : null}
                  </span>
                  <span className="muted small text-wrap-anywhere">
                    {t("character.targetName")}: {character.targetName ?? t("character.unset")}
                  </span>
                </button>
              ))
            ) : (
              <div className="human-note-copy">
                {isProjectOpen ? t("character.empty.project") : t("character.empty.noProject")}
              </div>
            )
          ) : (
            mockCharacters.map((character, index) => (
              <button
                className={`list-item ${character.name === selectedCharacterId || (!selectedCharacterId && index === 0) ? "active" : ""}`}
                key={character.name}
                onClick={() => selectMockCharacter(character)}
                disabled={isWriting}
                type="button"
              >
                <span className="list-item-title">
                  <span>{character.name}</span>
                  <StatusBadge status={character.status} />
                </span>
                <span className="muted small">
                  {character.role} / {t("character.mockLineCount", { count: character.count })}
                </span>
              </button>
            ))
          )}
        </Panel>
        <Panel title={panelTitle}>
          <div className="human-note-copy">
            {t("character.helper.targetName")}
          </div>
          <CharacterCardForm draft={draft} disabled={!canUseCore || isWriting} onDraftChange={setDraft} />
          <div className="inline-toolbar lower-toolbar">
            {editMode === "create" ? (
              <button className="primary-button" disabled={!canCreate} onClick={createNewCharacter} type="button">
                {isSaving ? t("character.action.creating") : t("character.action.create")}
              </button>
            ) : (
              <button className="primary-button" disabled={!canSave} onClick={saveCharacter} type="button">
                {isSaving ? t("character.action.saving") : t("character.action.save")}
              </button>
            )}
            {editMode === "edit" && dataSource === "core" ? (
          <button
                className="compact-secondary-button danger-button"
                disabled={!canDelete}
                onClick={requestDeleteSelectedCharacter}
                type="button"
              >
                {isDeleting ? t("character.action.deleting") : t("character.action.delete")}
              </button>
            ) : null}
            {dataSource === "core" ? null : <span className="muted small">{t("character.sampleSaveDisabled")}</span>}
          </div>
        </Panel>
      </div>
      <ConfirmDialog
        body={t("deleteConfirm.body", { name: deleteCandidate?.name ?? "" })}
        cancelLabel={t("deleteConfirm.cancel")}
        confirmLabel={t("deleteConfirm.primary")}
        disabled={isDeleting}
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={deleteSelectedCharacter}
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

function emptyCharacterDraft(): CharacterDraft {
  return {
    displayName: "",
    targetName: "",
    aliasesText: "",
    role: "",
    profile: "",
    speechStyle: "",
    firstPerson: "",
    secondPerson: "",
    status: "raw_imported"
  };
}

function draftFromCoreCharacter(character: CoreCharacterDto): CharacterDraft {
  return {
    displayName: character.displayName,
    targetName: character.targetName ?? "",
    aliasesText: character.aliases.join(", "),
    role: character.role ?? "",
    profile: character.profile ?? "",
    speechStyle: character.speechStyle ?? "",
    firstPerson: character.firstPerson ?? "",
    secondPerson: character.secondPerson ?? "",
    status: character.status === "ai_suggested" ? "needs_review" : character.status
  };
}

function draftFromMockCharacter(character: CharacterRow | undefined): CharacterDraft {
  if (!character) {
    return emptyCharacterDraft();
  }

  return {
    displayName: character.name,
    targetName: "",
    aliasesText: "",
    role: character.role,
    profile: "",
    speechStyle: "",
    firstPerson: "",
    secondPerson: "",
    status: workStatusToCharacterStatus(character.status)
  };
}

function draftToCorePayload(draft: CharacterDraft) {
  return {
    displayName: draft.displayName.trim(),
    targetName: nullableText(draft.targetName),
    aliases: aliasesFromText(draft.aliasesText),
    role: nullableText(draft.role),
    profile: nullableText(draft.profile),
    speechStyle: nullableText(draft.speechStyle),
    firstPerson: nullableText(draft.firstPerson),
    secondPerson: nullableText(draft.secondPerson),
    status: draft.status === "ai_suggested" ? "needs_review" : draft.status
  };
}

function aliasesFromText(value: string): string[] {
  return value
    .split(",")
    .map((alias) => alias.trim())
    .filter(Boolean);
}

function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function validateDraft(draft: CharacterDraft): string | null {
  if (!draft.displayName.trim()) {
    return "表示名を入力してください";
  }

  if (!draft.status) {
    return "状態を選択してください";
  }

  return null;
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function statusClassForCharacter(status: CoreCharacterStatus): string {
  const classes: Record<CoreCharacterStatus, string> = {
    raw_imported: "status-unset",
    ai_suggested: "status-review",
    needs_review: "status-review",
    confirmed: "status-confirmed",
    manual_fixed: "status-override"
  };

  return classes[status];
}

function visibleCharacterStatusLabel(t: TranslateFn, status: CoreCharacterStatus): string | null {
  return status === "raw_imported" ? null : characterStatusLabel(t, status);
}

function workStatusToCharacterStatus(status: WorkStatus): CoreCharacterStatus {
  if (status === "ai") {
    return "needs_review";
  }

  if (status === "review") {
    return "needs_review";
  }

  if (status === "confirmed") {
    return "confirmed";
  }

  return "raw_imported";
}

function localizedCharacterMessage(language: string, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const exactMessages: Record<string, string> = {
    "プロジェクトを開くと、キャラクターを登録できます": "Open a project to register characters.",
    "プロジェクトが切り替わりました。キャラクターを再読み込みしてください": "Project changed. Reload characters.",
    "Dashboardでプロジェクトを作成または開いてください": "Create or open a project on the Dashboard.",
    "キャラクターを読み込み中": "Loading characters...",
    "キャラクターがありません": "No characters.",
    "キャラクター読込でエラーが発生しました": "Failed to load characters.",
    "キャラクターを自動読み込みしました": "Characters loaded automatically.",
    "サンプルデータを表示中": "Showing sample data.",
    "プロジェクトデータ表示時のみ新規作成できます": "New characters can be created only while showing project data.",
    "新規キャラクターを入力してください": "Enter a new character.",
    "未保存": "Unsaved",
    "サンプル表示中。保存は無効です": "Showing sample data. Saving is disabled.",
    "保存するキャラクターを選択してください": "Select a character to save.",
    "プロジェクトデータ表示時のみ保存できます": "Saving is available only for project data.",
    "保存中": "Saving...",
    "保存しました": "Saved.",
    "キャラクターは保存しました。キャラクター一覧の再読み込みは手動で確認してください": "Character was saved. Reload the character list manually if needed.",
    "保存でエラーが発生しました": "Failed to save.",
    "新規キャラクター入力に切り替えてください": "Switch to new-character entry.",
    "新規作成中": "Creating...",
    "キャラクターを作成しました": "Character created.",
    "キャラクターは作成しました。キャラクター一覧の再読み込みは手動で確認してください": "Character was created. Reload the character list manually if needed.",
    "新規作成でエラーが発生しました": "Failed to create character.",
    "表示名を入力してください": "Enter a display name.",
    "状態を選択してください": "Select a status."
  };

  if (exactMessages[message]) {
    return exactMessages[message];
  }

  return message.replace(/^(\d+)件のキャラクターを読み込みました$/, "Loaded $1 characters.");
}

import { useEffect, useState } from "react";
import type { CoreMappingStatus, CoreSegmentType } from "../api/coreClient";
import { displayIdLabelsFor, useI18n, type I18nKey } from "../i18n";
import { formatManualId } from "../lib/displayIds";
import { selectedSegmentDetail } from "../mock/fixtures";
import type { SegmentDetailView } from "../types/ui";
import { Field } from "./FormControls";

export type SegmentMetadataDraft = {
  sourceText: string;
  translatedText: string;
  segmentType: CoreSegmentType;
  speakerId: string;
  listenerId: string;
  mappingStatus: CoreMappingStatus;
};

export type CharacterCandidateOption = {
  id: string;
  displayName: string;
  targetName: string | null;
  shortId: string;
};

type SegmentDetailPaneProps = {
  activeSection?: "read" | "edit" | "context";
  detail?: SegmentDetailView;
  metadataEditor?: {
    enabled: boolean;
    segmentId?: string;
    sourceText: string;
    importedSourceText: string;
    hasSourceCorrection: boolean;
    translatedText: string;
    segmentType: CoreSegmentType;
    speakerId: string;
    listenerId: string;
    mappingStatus: CoreMappingStatus;
    characterOptions: CharacterCandidateOption[];
    isSaving: boolean;
    message: string;
    onSave: (draft: SegmentMetadataDraft) => void;
    onClearSourceCorrection?: () => void;
  };
};

const segmentTypeOptions: CoreSegmentType[] = ["unknown", "dialogue", "narration", "choice", "system"];
const mappingStatusOptions: CoreMappingStatus[] = [
  "raw_imported",
  "auto_detected",
  "ai_suggested",
  "needs_review",
  "confirmed",
  "manual_fixed"
];
const segmentTypeLabelKeys: Record<CoreSegmentType, I18nKey> = {
  unknown: "segments.type.unknown",
  dialogue: "segments.type.dialogue",
  narration: "segments.type.narration",
  choice: "segments.type.choice",
  system: "segments.type.system"
};
const mappingStatusLabelKeys: Record<CoreMappingStatus, I18nKey> = {
  raw_imported: "segments.mapping.rawImported",
  auto_detected: "segments.mapping.autoDetected",
  ai_suggested: "segments.mapping.aiSuggested",
  needs_review: "segments.mapping.needsReview",
  confirmed: "segments.mapping.confirmed",
  manual_fixed: "segments.mapping.manualFixed"
};
const manualCharacterValue = "__manual_character_id__";

export function SegmentDetailPane({ activeSection = "read", detail = selectedSegmentDetail, metadataEditor }: SegmentDetailPaneProps) {
  const { language, t } = useI18n();
  const localizedStatusLabel = localizeDetailValue(language, detail.statusLabel);
  const localizedDetail = {
    updatedBy: localizeDetailValue(language, detail.updatedBy),
    scope: localizeDetailValue(language, detail.scope),
    importSource: localizeDetailValue(language, detail.importSource ?? "-"),
    speaker: localizeDetailValue(language, detail.speaker),
    listener: localizeDetailValue(language, detail.listener),
    tags: localizeDetailValue(language, detail.tags),
    source: localizeDetailValue(language, detail.source),
    translation: localizeDetailValue(language, detail.translation),
    workMemo: localizeDetailValue(language, detail.workMemo)
  };
  const [draft, setDraft] = useState<SegmentMetadataDraft>({
    sourceText: metadataEditor?.sourceText ?? "",
    translatedText: metadataEditor?.translatedText ?? "",
    segmentType: metadataEditor?.segmentType ?? "unknown",
    speakerId: metadataEditor?.speakerId ?? "",
    listenerId: metadataEditor?.listenerId ?? "",
    mappingStatus: metadataEditor?.mappingStatus ?? "raw_imported"
  });

  useEffect(() => {
    setDraft({
      sourceText: metadataEditor?.sourceText ?? "",
      translatedText: metadataEditor?.translatedText ?? "",
      segmentType: metadataEditor?.segmentType ?? "unknown",
      speakerId: metadataEditor?.speakerId ?? "",
      listenerId: metadataEditor?.listenerId ?? "",
      mappingStatus: metadataEditor?.mappingStatus ?? "raw_imported"
    });
  }, [
    metadataEditor?.segmentId,
    metadataEditor?.sourceText,
    metadataEditor?.translatedText,
    metadataEditor?.segmentType,
    metadataEditor?.speakerId,
    metadataEditor?.listenerId,
    metadataEditor?.mappingStatus
  ]);

  const canSave = Boolean(metadataEditor?.enabled && metadataEditor.segmentId && !metadataEditor.isSaving);
  const editingDisabled = !metadataEditor?.enabled || metadataEditor.isSaving;
  const isDirty = metadataEditor ? !draftMatchesEditor(draft, metadataEditor) : false;

  return (
    <>
      <div className="detail-meta">
        <span>{t("segments.detail.updatedBy")}: {localizedDetail.updatedBy}</span>
        <span>{t("segments.detail.updatedAt")}: {detail.updatedAt}</span>
        <span>{t("segments.detail.status")}: {localizedStatusLabel}</span>
      </div>
      {activeSection === "read" && metadataEditor ? (
        <div className="human-note-copy">
          {t("segments.detail.readOnlyHelp")}
        </div>
      ) : null}
      {activeSection === "read" ? (
        <>
          <div className="metadata-editor-head read-only-detail-head">
            <strong>{t("segments.detail.readTitle")}</strong>
            <span className="muted small">{t("segments.detail.readDescription")}</span>
          </div>
          <div className="field-grid">
            <Field label={t("segments.detail.scope")} value={localizedDetail.scope} select />
            <Field label={t("segments.detail.importSource")} value={localizedDetail.importSource} />
            <Field label={t("segments.detail.speaker")} value={localizedDetail.speaker} select />
            <Field label={t("segments.detail.listener")} value={localizedDetail.listener} select />
            <Field label={t("segments.detail.status")} value={localizedStatusLabel} select />
            <Field label={t("segments.detail.tags")} value={localizedDetail.tags} />
            <Field label={t("segments.detail.source")} value={localizedDetail.source} multiline />
            <Field label={t("segments.detail.translation")} value={localizedDetail.translation} multiline />
            <Field label={t("segments.detail.workMemo")} value={localizedDetail.workMemo} multiline />
          </div>
        </>
      ) : null}
      {activeSection === "edit" && metadataEditor ? (
        <div className="metadata-editor">
          <div className="metadata-editor-head">
            <strong>{t("segments.detail.editTitle")}</strong>
            <span className={`connection-pill connection-${isDirty ? "unchecked" : "connected"}`}>
              {isDirty ? t("segments.detail.unsavedChanges") : t("segments.detail.savedDisplay")}
            </span>
            {metadataEditor.hasSourceCorrection ? (
              <span className="connection-pill connection-unchecked">{t("segments.detail.sourceCorrection")}</span>
            ) : null}
            <span className="muted small">{t("segments.detail.singleSegmentOnly")}</span>
          </div>
          <div className="field-grid">
            <label className="field-label" htmlFor="segment-source-text">
              {t("segments.detail.source")}
            </label>
            <div className="segment-edit-text-block">
              <textarea
                className="textarea"
                disabled={editingDisabled}
                id="segment-source-text"
                onChange={(event) => setDraft((current) => ({ ...current, sourceText: event.target.value }))}
                rows={4}
                value={draft.sourceText}
              />
              {metadataEditor.hasSourceCorrection ? (
                <details className="source-correction-details">
                  <summary>{t("segments.detail.importedSource")}</summary>
                  <p>{metadataEditor.importedSourceText}</p>
                  <button
                    className="secondary-button"
                    disabled={!metadataEditor.enabled || metadataEditor.isSaving || !metadataEditor.onClearSourceCorrection}
                    onClick={metadataEditor.onClearSourceCorrection}
                    type="button"
                  >
                    {t("segments.detail.restoreImportedSource")}
                  </button>
                </details>
              ) : (
                <span className="muted small">
                  {t("segments.detail.sourceEditHelp")}
                </span>
              )}
            </div>
            <label className="field-label" htmlFor="segment-translated-text">
              {t("segments.detail.translation")}
            </label>
            <textarea
              className="textarea"
              disabled={editingDisabled}
              id="segment-translated-text"
              onChange={(event) => setDraft((current) => ({ ...current, translatedText: event.target.value }))}
              placeholder={t("segments.detail.translationPlaceholder")}
              rows={5}
              value={draft.translatedText}
            />
            <label className="field-label" htmlFor="segment-type">
              {t("segments.detail.segmentType")}
            </label>
            <select
              className="select"
              disabled={editingDisabled}
              id="segment-type"
              onChange={(event) => setDraft((current) => ({ ...current, segmentType: event.target.value as CoreSegmentType }))}
              value={draft.segmentType}
            >
              {segmentTypeOptions.map((option) => (
                <option key={option} value={option}>
                  {t(segmentTypeLabelKeys[option])}
                </option>
              ))}
            </select>
            <label className="field-label" htmlFor="mapping-status">
              {t("segments.detail.mappingStatus")}
            </label>
            <select
              className="select"
              disabled={editingDisabled}
              id="mapping-status"
              onChange={(event) => setDraft((current) => ({ ...current, mappingStatus: event.target.value as CoreMappingStatus }))}
              value={draft.mappingStatus}
            >
              {mappingStatusOptions.map((option) => (
                <option key={option} value={option}>
                  {t(mappingStatusLabelKeys[option])}
                </option>
              ))}
            </select>
            <CharacterIdField
              disabled={editingDisabled}
              fieldId="speaker-id"
              label={t("segments.detail.speaker")}
              onChange={(value) => setDraft((current) => ({ ...current, speakerId: value }))}
              options={metadataEditor.characterOptions}
              resetKey={`${metadataEditor.segmentId ?? "none"}:speaker`}
              value={draft.speakerId}
            />
            <CharacterIdField
              disabled={editingDisabled}
              fieldId="listener-id"
              label={t("segments.detail.listener")}
              onChange={(value) => setDraft((current) => ({ ...current, listenerId: value }))}
              options={metadataEditor.characterOptions}
              resetKey={`${metadataEditor.segmentId ?? "none"}:listener`}
              value={draft.listenerId}
            />
          </div>
          <div className="inline-toolbar lower-toolbar">
            <button className="primary-button" disabled={!canSave} onClick={() => metadataEditor.onSave(draft)} type="button">
              {metadataEditor.isSaving ? t("segments.detail.saving") : t("segments.detail.saveProject")}
            </button>
            <span className="muted small">{metadataEditor.enabled ? metadataEditor.message : t("segments.detail.saveUnavailable")}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}

function CharacterIdField({
  disabled,
  fieldId,
  label,
  onChange,
  options,
  resetKey,
  value
}: {
  disabled: boolean;
  fieldId: string;
  label: string;
  onChange: (value: string) => void;
  options: CharacterCandidateOption[];
  resetKey: string;
  value: string;
}) {
  const { t } = useI18n();
  const displayLabels = displayIdLabelsFor(t);
  const [manualRequested, setManualRequested] = useState(false);
  const matchedOption = options.find((option) => option.id === value);
  const trimmedValue = value.trim();
  const isManual = manualRequested || Boolean(trimmedValue && !matchedOption);
  const selectValue = matchedOption ? matchedOption.id : trimmedValue ? manualCharacterValue : "";

  useEffect(() => {
    setManualRequested(Boolean(trimmedValue && !matchedOption));
  }, [resetKey]);

  useEffect(() => {
    if (matchedOption) {
      setManualRequested(false);
    }
  }, [matchedOption]);

  return (
    <>
      <label className="field-label" htmlFor={fieldId}>
        {label}
      </label>
      <div className="character-id-field">
        <select
          className="select"
          disabled={disabled}
          id={fieldId}
          onChange={(event) => {
            if (event.target.value === manualCharacterValue) {
              setManualRequested(true);
              onChange(isManual ? value : "");
              return;
            }

            setManualRequested(false);
            onChange(event.target.value);
          }}
          value={isManual ? manualCharacterValue : selectValue}
        >
          <option value="">{t("segments.detail.notSetNull")}</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.displayName}
            </option>
          ))}
          <option value={manualCharacterValue}>{t("segments.detail.manualId")}</option>
        </select>
        {isManual ? (
          <input
            className="input"
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            placeholder="char_..."
            value={value}
          />
        ) : null}
        <div className="character-id-preview">
          {matchedOption ? (
            <>
              <strong>{t("segments.detail.targetName")}: {matchedOption.targetName ?? t("segments.detail.notSet")}</strong>
            </>
          ) : trimmedValue ? (
            <>
              <strong>{t("segments.detail.manualId")}</strong>
              <span>{formatManualId(trimmedValue, displayLabels)}</span>
            </>
          ) : (
            <>
              <strong>{t("segments.detail.notSet")}</strong>
              <span>{t("segments.detail.savedAsNull")}</span>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function draftMatchesEditor(
  draft: SegmentMetadataDraft,
  metadataEditor: NonNullable<SegmentDetailPaneProps["metadataEditor"]>
): boolean {
  return (
    draft.segmentType === metadataEditor.segmentType &&
    draft.sourceText === metadataEditor.sourceText &&
    draft.translatedText === metadataEditor.translatedText &&
    draft.speakerId === metadataEditor.speakerId &&
    draft.listenerId === metadataEditor.listenerId &&
    draft.mappingStatus === metadataEditor.mappingStatus
  );
}

function localizeDetailValue(language: string, value: string): string {
  if (language === "ja") {
    return value;
  }

  const labels: Record<string, string> = {
    プロジェクト: "Project",
    未設定: "Unset",
    AI候補: "AI candidate",
    確認済み: "Reviewed",
    要確認: "Needs review",
    翻訳済み: "Translated",
    問題あり: "Issue",
    継承中: "Inherited",
    上書きあり: "Override",
    未翻訳: "Untranslated",
    AI翻訳: "AI translated",
    修正済み: "Manual fixed",
    エラー: "Error",
    "セグメントがありません。再読み込みするか、TXTを取り込んでください。": "No segments are available. Reload segments or import a TXT file.",
    "作業メモは未接続です。": "Work memo is not connected.",
    "対象セグメントがありません。": "No target segment.",
    "読み込み済みデータです。作業メモは未接続です。": "Loaded data. Work memo is not connected.",
    "コンテキストでは、読み込み済みのキャラクター・関係性・用語・作品文脈を表示します。":
      "Context displays loaded characters, relations, glossary, and Work Context."
  };

  return labels[value] ?? value;
}

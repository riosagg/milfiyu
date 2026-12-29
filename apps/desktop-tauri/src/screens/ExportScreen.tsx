import { useEffect, useMemo, useState } from "react";
import {
  deleteExportPreset,
  exportPreview,
  exportWrite,
  listExportPresets,
  saveExportPreset,
  type CoreProjectDto,
  type CoreCustomExportPreset,
  type CoreCustomExportPresetBase,
  type CoreExportPreviewResponse,
  type CoreExportFormat,
  type CoreExportReadiness,
  type CoreTabularExportPreset,
  type CoreExportWriteResponse,
  type CoreExportWarning
} from "../api/coreClient";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { localizeKnownErrorMessage, useI18n, type I18nKey } from "../i18n";
import type { CoreConnectionConfig } from "../types/ui";

type ExportScreenProps = {
  coreConnection: CoreConnectionConfig;
  currentProject: CoreProjectDto | null;
};

type MessageState = {
  kind: "idle" | "success" | "error";
  text: string;
};

type TranslationFn = (key: I18nKey, values?: Record<string, string | number>) => string;

const readinessLabelKeys: Record<CoreExportReadiness, I18nKey> = {
  reviewed_only: "export.readiness.reviewedOnly",
  reviewed_and_machine: "export.readiness.reviewedAndMachine"
};

const readinessHelpKeys: Record<CoreExportReadiness, I18nKey> = {
  reviewed_only: "export.privacy.reviewedOnly",
  reviewed_and_machine: "export.privacy.reviewedAndMachine"
};

const formatLabels: Record<CoreExportFormat, string> = {
  csv: "CSV",
  tsv: "TSV",
  markdown: "Markdown export",
  po: "PO/gettext export",
  xliff12: "XLIFF 1.2 export",
  xliff20: "XLIFF 2.0 export",
  tbx: "TBX glossary export",
  tmx: "TMX export"
};

type ExportPresetOption = {
  value: "" | "external_tool_metadata" | CoreTabularExportPreset;
  labelKey: I18nKey;
  descriptionKey: I18nKey;
};

type BaseTabularLayout = ExportPresetOption["value"];
type TabularLayoutValue = BaseTabularLayout | `custom:${string}`;

type ExportColumnDefinition = {
  key: string;
  labelKey: I18nKey;
  defaultHeader: string;
};

const tabularPresetOptions: ExportPresetOption[] = [
  {
    value: "",
    labelKey: "export.preset.standard",
    descriptionKey: "export.preset.standard.description"
  },
  {
    value: "external_tool_metadata",
    labelKey: "export.preset.externalToolMetadata",
    descriptionKey: "export.preset.externalToolMetadata.description"
  },
  {
    value: "milfiyu_standard",
    labelKey: "export.preset.milfiyuStandard",
    descriptionKey: "export.preset.milfiyuStandard.description"
  },
  {
    value: "generic_localization",
    labelKey: "export.preset.genericLocalization",
    descriptionKey: "export.preset.genericLocalization.description"
  },
  {
    value: "game_ui",
    labelKey: "export.preset.gameUi",
    descriptionKey: "export.preset.gameUi.description"
  },
  {
    value: "visual_novel_dialogue",
    labelKey: "export.preset.visualNovelDialogue",
    descriptionKey: "export.preset.visualNovelDialogue.description"
  },
  {
    value: "review_sheet",
    labelKey: "export.preset.reviewSheet",
    descriptionKey: "export.preset.reviewSheet.description"
  },
  {
    value: "cat_review",
    labelKey: "export.preset.catReview",
    descriptionKey: "export.preset.catReview.description"
  },
  {
    value: "tms_generic",
    labelKey: "export.preset.tmsGeneric",
    descriptionKey: "export.preset.tmsGeneric.description"
  },
  {
    value: "xliff_like",
    labelKey: "export.preset.xliffLike",
    descriptionKey: "export.preset.xliffLike.description"
  },
  {
    value: "po_gettext_like",
    labelKey: "export.preset.poGettextLike",
    descriptionKey: "export.preset.poGettextLike.description"
  }
];

const tabularColumns: Record<ExportPresetOption["value"], ExportColumnDefinition[]> = {
  "": [
    column("displayOrder", "export.column.displayOrder", "displayOrder"),
    column("importOrder", "export.column.importOrder", "importOrder"),
    column("segmentId", "export.column.segmentId", "segmentId"),
    column("stableKey", "export.column.stableKey", "stableKey"),
    column("sourceText", "export.column.sourceText", "sourceText"),
    column("translatedText", "export.column.translatedText", "translatedText"),
    column("translationStatus", "export.column.translationStatus", "translationStatus"),
    column("segmentType", "export.column.segmentType", "segmentType"),
    column("speakerId", "export.column.speakerId", "speakerId"),
    column("speakerDisplayName", "export.column.speakerDisplayName", "speakerDisplayName"),
    column("listenerId", "export.column.listenerId", "listenerId"),
    column("listenerDisplayName", "export.column.listenerDisplayName", "listenerDisplayName"),
    column("mappingStatus", "export.column.mappingStatus", "mappingStatus"),
    column("sourceRef", "export.column.sourceRef", "sourceRef"),
    column("updatedAt", "export.column.updatedAt", "updatedAt")
  ],
  external_tool_metadata: [
    column("externalId", "export.column.externalId", "externalId"),
    column("rowNumber", "export.column.rowNumber", "rowNumber"),
    column("sourceFormat", "export.column.sourceFormat", "sourceFormat"),
    column("sourceFileName", "export.column.sourceFileName", "sourceFileName"),
    column("mappedColumns", "export.column.mappedColumns", "mappedColumns"),
    column("sourceText", "export.column.sourceText", "sourceText"),
    column("translatedText", "export.column.translatedText", "translatedText"),
    column("translationStatus", "export.column.translationStatus", "translationStatus"),
    column("speaker", "export.column.speaker", "speaker"),
    column("listener", "export.column.listener", "listener"),
    column("context", "export.column.context", "context"),
    column("segmentType", "export.column.segmentType", "segmentType"),
    column("note", "export.column.note", "note"),
    column("maxLength", "export.column.maxLength", "maxLength"),
    column("tags", "export.column.tags", "tags")
  ],
  milfiyu_standard: [
    column("displayOrder", "export.column.displayOrder", "displayOrder"),
    column("segmentId", "export.column.segmentId", "segmentId"),
    column("sourceText", "export.column.sourceText", "sourceText"),
    column("translatedText", "export.column.translatedText", "translatedText"),
    column("translationStatus", "export.column.translationStatus", "translationStatus"),
    column("speaker", "export.column.speaker", "speaker"),
    column("listener", "export.column.listener", "listener"),
    column("segmentType", "export.column.segmentType", "segmentType"),
    column("mappingStatus", "export.column.mappingStatus", "mappingStatus")
  ],
  generic_localization: [
    column("externalId", "export.column.key", "key"),
    column("sourceText", "export.column.sourceText", "source"),
    column("translatedText", "export.column.translatedText", "target"),
    column("translationStatus", "export.column.status", "status"),
    column("context", "export.column.context", "context"),
    column("note", "export.column.comment", "comment"),
    column("speaker", "export.column.speaker", "speaker")
  ],
  game_ui: [
    column("externalId", "export.column.key", "key"),
    column("sourceText", "export.column.japanese", "ja"),
    column("translatedText", "export.column.english", "en"),
    column("segmentType", "export.column.category", "category"),
    column("maxLength", "export.column.maxLength", "maxLength"),
    column("note", "export.column.note", "note"),
    column("translationStatus", "export.column.status", "status")
  ],
  visual_novel_dialogue: [
    column("externalId", "export.column.id", "id"),
    column("scene", "export.column.scene", "scene"),
    column("speaker", "export.column.speaker", "speaker"),
    column("listener", "export.column.listener", "listener"),
    column("sourceText", "export.column.japanese", "ja"),
    column("translatedText", "export.column.english", "en"),
    column("context", "export.column.context", "context"),
    column("translationStatus", "export.column.status", "status")
  ],
  review_sheet: [
    column("rowNumber", "export.column.row", "row"),
    column("externalId", "export.column.externalId", "externalId"),
    column("sourceText", "export.column.sourceText", "sourceText"),
    column("translatedText", "export.column.translatedText", "translatedText"),
    column("translationStatus", "export.column.translationStatus", "translationStatus"),
    column("issue", "export.column.issue", "issue"),
    column("reviewerNote", "export.column.reviewerNote", "reviewerNote"),
    column("speaker", "export.column.speaker", "speaker"),
    column("context", "export.column.context", "context")
  ],
  cat_review: [
    column("rowNumber", "export.column.segmentNumber", "segmentNumber"),
    column("sourceText", "export.column.sourceText", "source"),
    column("translatedText", "export.column.translatedText", "target"),
    column("translationStatus", "export.column.status", "status"),
    column("context", "export.column.context", "context"),
    column("note", "export.column.note", "note"),
    column("term", "export.column.term", "term"),
    column("sourceFileName", "export.column.file", "file")
  ],
  tms_generic: [
    column("externalId", "export.column.key", "key"),
    column("sourceText", "export.column.sourceText", "source"),
    column("translatedText", "export.column.translatedText", "target"),
    column("targetLanguage", "export.column.locale", "locale"),
    column("context", "export.column.context", "context"),
    column("note", "export.column.comment", "comment"),
    column("translationStatus", "export.column.status", "status"),
    column("tags", "export.column.tags", "tags")
  ],
  xliff_like: [
    column("externalId", "export.column.transUnitId", "transUnitId"),
    column("sourceText", "export.column.sourceText", "source"),
    column("translatedText", "export.column.translatedText", "target"),
    column("translationStatus", "export.column.state", "state"),
    column("note", "export.column.note", "note"),
    column("context", "export.column.context", "context"),
    column("sourceFileName", "export.column.file", "file")
  ],
  po_gettext_like: [
    column("context", "export.column.context", "msgctxt"),
    column("sourceText", "export.column.sourceText", "msgid"),
    column("translatedText", "export.column.translatedText", "msgstr"),
    column("flags", "export.column.flags", "flags"),
    column("note", "export.column.comment", "comment"),
    column("reference", "export.column.reference", "reference")
  ]
};

function column(key: string, labelKey: I18nKey, defaultHeader: string): ExportColumnDefinition {
  return { key, labelKey, defaultHeader };
}

export function ExportScreen({ coreConnection, currentProject }: ExportScreenProps) {
  const { language, t } = useI18n();
  const projectPath = coreConnection.projectPath.trim();
  const isProjectOpen = Boolean(currentProject && currentProject.projectPath === projectPath);
  const [format, setFormat] = useState<CoreExportFormat>("csv");
  const [readiness, setReadiness] = useState<CoreExportReadiness>("reviewed_only");
  const [tabularLayout, setTabularLayout] = useState<TabularLayoutValue>("");
  const [auditProject, setAuditProject] = useState<string | null>(null);
  const [isColumnEditorOpen, setIsColumnEditorOpen] = useState(false);
  const [columnNameOverrides, setColumnNameOverrides] = useState<Record<string, string>>({});
  const [customPresets, setCustomPresets] = useState<CoreCustomExportPreset[]>([]);
  const [customPresetName, setCustomPresetName] = useState("");
  const [customPresetMessage, setCustomPresetMessage] = useState<MessageState>({ kind: "idle", text: "" });
  const [isPresetLoading, setIsPresetLoading] = useState(false);
  const [isPresetSaving, setIsPresetSaving] = useState(false);
  const [isPresetDeleting, setIsPresetDeleting] = useState(false);
  const [previewResult, setPreviewResult] = useState<CoreExportPreviewResponse | null>(null);
  const [writeResult, setWriteResult] = useState<CoreExportWriteResponse | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isWriting, setIsWriting] = useState(false);
  const [message, setMessage] = useState<MessageState>({
    kind: "idle",
    text: t("export.message.openProjectPrompt")
  });

  useEffect(() => {
    setMessage((current) =>
      current.kind === "idle" && current.text
        ? { ...current, text: t("export.message.openProjectPrompt") }
        : current
    );
  }, [t]);

  useEffect(() => {
    let isActive = true;

    if (!isProjectOpen) {
      setCustomPresets([]);
      setCustomPresetMessage({ kind: "idle", text: "" });
      return () => {
        isActive = false;
      };
    }

    setIsPresetLoading(true);
    void listExportPresets(coreConnection, { projectPath })
      .then((response) => {
        if (!isActive) {
          return;
        }
        setCustomPresets(response.presets);
        setCustomPresetMessage({ kind: "idle", text: response.presets.length ? t("export.customPreset.loaded") : "" });
      })
      .catch((error) => {
        if (!isActive) {
          return;
        }
        const text = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("export.customPreset.loadFailed");
        setCustomPresetMessage({ kind: "error", text });
      })
      .finally(() => {
        if (isActive) {
          setIsPresetLoading(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [coreConnection.baseUrl, coreConnection.token, isProjectOpen, projectPath, t]);

  const hasProjectPath = isProjectOpen;
  const exportDirectory = useMemo(
    () => (isProjectOpen ? `${projectPath.replace(/[\\/]+$/, "")}\\exports\\` : t("export.output.placeholder")),
    [isProjectOpen, projectPath, t]
  );
  const activeSummary = writeResult ?? previewResult;
  const selectedCustomPreset = selectedCustomExportPreset(customPresets, tabularLayout);
  const selectedBaseLayout = selectedCustomPreset ? layoutFromCustomPresetBase(selectedCustomPreset.basePreset) : baseLayoutFromValue(tabularLayout);
  const canIncludeSourcePath = isTabularExportFormat(format) && selectedBaseLayout === "";
  const includeSourcePath = canIncludeSourcePath && isProjectOpen && auditProject === projectPath;
  useEffect(() => { setAuditProject(null); }, [projectPath, isProjectOpen, format, tabularLayout]);
  const selectedPresetOption = tabularPresetOptions.find((option) => option.value === selectedBaseLayout) ?? tabularPresetOptions[0];
  const selectedPresetLabel = t(selectedPresetOption.labelKey);
  const selectedPresetDescription = selectedCustomPreset
    ? t("export.preset.customSelected", { name: selectedCustomPreset.displayName, base: selectedPresetLabel })
    : t(selectedPresetOption.descriptionKey);
  const selectedColumnDefinitions = tabularColumns[selectedBaseLayout];
  const selectedColumns = selectedColumnDefinitions.map((columnDefinition) => effectiveColumnHeader(columnDefinition, columnNameOverrides));
  const duplicateColumnNames = duplicatedColumnNames(selectedColumns);
  const hasDuplicateColumnNames = duplicateColumnNames.length > 0;
  const normalizedColumnOverrides = exportColumnNameOverrides(format, selectedColumnDefinitions, columnNameOverrides);
  const hasCustomColumnNames = Boolean(normalizedColumnOverrides);
  const isBusy = isPreviewing || isWriting || isPresetSaving || isPresetDeleting;
  const effectiveReadiness = format === "tbx" ? "reviewed_only" : readiness;
  const isTmxReadinessInvalid = format === "tmx" && readiness === "reviewed_and_machine";
  const messageClass = message.kind === "error" ? "connection-error" : message.kind === "success" ? "connection-connected" : "connection-unchecked";
  const canWrite = hasProjectPath && !isBusy && !hasDuplicateColumnNames && !isTmxReadinessInvalid && (!previewResult || previewResult.exportableCount > 0);

  const handleFormatChange = (nextFormat: CoreExportFormat) => {
    setFormat(nextFormat);
    if (!isTabularExportFormat(nextFormat)) {
      setTabularLayout("");
      setIsColumnEditorOpen(false);
    }
    setColumnNameOverrides({});
    setCustomPresetName("");
    setCustomPresetMessage({ kind: "idle", text: "" });
    setPreviewResult(null);
    setWriteResult(null);
    setMessage({ kind: "idle", text: t("export.message.formatChanged") });
  };

  const handleReadinessChange = (nextReadiness: CoreExportReadiness) => {
    setReadiness(nextReadiness);
    setPreviewResult(null);
    setWriteResult(null);
    setMessage({ kind: "idle", text: t("export.message.readinessChanged") });
  };

  const handleTabularLayoutChange = (nextLayout: TabularLayoutValue) => {
    setTabularLayout(nextLayout);
    const customPreset = selectedCustomExportPreset(customPresets, nextLayout);
    setColumnNameOverrides(customPreset ? customPreset.columnNameOverrides : {});
    setCustomPresetName(customPreset ? customPreset.displayName : "");
    setCustomPresetMessage({ kind: "idle", text: customPreset ? t("export.customPreset.selected") : "" });
    setPreviewResult(null);
    setWriteResult(null);
    setMessage({ kind: "idle", text: t("export.message.presetChanged") });
  };

  const handleColumnNameChange = (columnKey: string, value: string) => {
    setColumnNameOverrides((current) => ({ ...current, [columnKey]: value }));
    setPreviewResult(null);
    setWriteResult(null);
    setMessage({ kind: "idle", text: t("export.message.columnChanged") });
  };

  const resetColumnNames = () => {
    setColumnNameOverrides({});
    setPreviewResult(null);
    setWriteResult(null);
    setMessage({ kind: "idle", text: t("export.message.columnReset") });
  };

  const saveNewCustomPreset = async () => {
    if (!isProjectOpen) {
      setCustomPresetMessage({ kind: "error", text: t("export.validation.projectRequired") });
      return;
    }

    const displayName = customPresetName.trim();
    if (!displayName) {
      setCustomPresetMessage({ kind: "error", text: t("export.customPreset.nameRequired") });
      return;
    }

    if (!normalizedColumnOverrides) {
      setCustomPresetMessage({ kind: "error", text: t("export.customPreset.changeBeforeSave") });
      return;
    }

    if (hasDuplicateColumnNames) {
      setCustomPresetMessage({ kind: "error", text: duplicateColumnMessage(duplicateColumnNames, t) });
      return;
    }

    setIsPresetSaving(true);
    setCustomPresetMessage({ kind: "idle", text: t("export.customPreset.saving") });

    try {
      const response = await saveExportPreset(coreConnection, {
        projectPath,
        displayName,
        basePreset: customBasePresetFromLayout(selectedBaseLayout),
        columnNameOverrides: normalizedColumnOverrides
      });
      setCustomPresets((current) => [...current.filter((preset) => preset.presetId !== response.preset.presetId), response.preset]);
      setTabularLayout(customLayoutValue(response.preset.presetId));
      setColumnNameOverrides(response.preset.columnNameOverrides);
      setCustomPresetName(response.preset.displayName);
      setPreviewResult(null);
      setWriteResult(null);
      setCustomPresetMessage({ kind: "success", text: t("export.customPreset.saved") });
      setMessage({ kind: "idle", text: t("export.customPreset.savedPreviewAgain") });
    } catch (error) {
      const text = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("export.customPreset.saveFailed");
      setCustomPresetMessage({ kind: "error", text });
    } finally {
      setIsPresetSaving(false);
    }
  };

  const overwriteCustomPreset = async () => {
    if (!selectedCustomPreset) {
      return;
    }

    if (!normalizedColumnOverrides) {
      setCustomPresetMessage({ kind: "error", text: t("export.customPreset.changeBeforeOverwrite") });
      return;
    }

    if (hasDuplicateColumnNames) {
      setCustomPresetMessage({ kind: "error", text: duplicateColumnMessage(duplicateColumnNames, t) });
      return;
    }

    setIsPresetSaving(true);
    setCustomPresetMessage({ kind: "idle", text: t("export.customPreset.overwriting") });

    try {
      const response = await saveExportPreset(coreConnection, {
        projectPath,
        presetId: selectedCustomPreset.presetId,
        displayName: customPresetName.trim() || selectedCustomPreset.displayName,
        basePreset: selectedCustomPreset.basePreset,
        columnNameOverrides: normalizedColumnOverrides
      });
      setCustomPresets((current) => current.map((preset) => (preset.presetId === response.preset.presetId ? response.preset : preset)));
      setColumnNameOverrides(response.preset.columnNameOverrides);
      setCustomPresetName(response.preset.displayName);
      setPreviewResult(null);
      setWriteResult(null);
      setCustomPresetMessage({ kind: "success", text: t("export.customPreset.overwritten") });
      setMessage({ kind: "idle", text: t("export.customPreset.overwrittenPreviewAgain") });
    } catch (error) {
      const text = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("export.customPreset.overwriteFailed");
      setCustomPresetMessage({ kind: "error", text });
    } finally {
      setIsPresetSaving(false);
    }
  };

  const deleteSelectedCustomPreset = async () => {
    if (!selectedCustomPreset) {
      return;
    }

    setIsPresetDeleting(true);
    setCustomPresetMessage({ kind: "idle", text: t("export.customPreset.deleting") });

    try {
      await deleteExportPreset(coreConnection, {
        projectPath,
        presetId: selectedCustomPreset.presetId
      });
      const fallbackLayout = layoutFromCustomPresetBase(selectedCustomPreset.basePreset);
      setCustomPresets((current) => current.filter((preset) => preset.presetId !== selectedCustomPreset.presetId));
      setTabularLayout(fallbackLayout);
      setColumnNameOverrides({});
      setCustomPresetName("");
      setPreviewResult(null);
      setWriteResult(null);
      setCustomPresetMessage({ kind: "success", text: t("export.customPreset.deleted") });
      setMessage({ kind: "idle", text: t("export.customPreset.deletedPreviewAgain") });
    } catch (error) {
      const text = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("export.customPreset.deleteFailed");
      setCustomPresetMessage({ kind: "error", text });
    } finally {
      setIsPresetDeleting(false);
    }
  };

  const runPreview = async () => {
    if (!isProjectOpen) {
      setMessage({ kind: "error", text: t("export.validation.projectRequired") });
      return;
    }

    if (isTmxReadinessInvalid) {
      setMessage({ kind: "error", text: t("export.validation.tmxReviewedOnly") });
      return;
    }

    setIsPreviewing(true);
    setWriteResult(null);
    setMessage({ kind: "idle", text: t("export.status.previewing") });

    try {
      if (hasDuplicateColumnNames) {
        setMessage({ kind: "error", text: duplicateColumnMessage(duplicateColumnNames, t) });
        return;
      }

      const response = await exportPreview(coreConnection, {
        projectPath,
        format,
        readiness: effectiveReadiness,
        externalToolMode: isTabularExportFormat(format) && selectedBaseLayout === "external_tool_metadata",
        tabularPreset: exportTabularPreset(format, selectedBaseLayout),
        includeSourcePath,
        columnNameOverrides: normalizedColumnOverrides
      });
      setPreviewResult(response);
      setMessage({ kind: "success", text: t("export.status.previewLoaded") });
    } catch (error) {
      const text = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("export.status.previewFailed");
      setMessage({ kind: "error", text });
    } finally {
      setIsPreviewing(false);
    }
  };

  const runWrite = async () => {
    if (!isProjectOpen) {
      setMessage({ kind: "error", text: t("export.validation.projectRequired") });
      return;
    }

    if (previewResult && previewResult.exportableCount === 0) {
      setMessage({ kind: "error", text: t("export.error.noWriteTargets") });
      return;
    }

    if (isTmxReadinessInvalid) {
      setMessage({ kind: "error", text: t("export.validation.tmxReviewedOnly") });
      return;
    }

    setIsWriting(true);
    setMessage({ kind: "idle", text: t("export.status.writing") });

    try {
      if (hasDuplicateColumnNames) {
        setMessage({ kind: "error", text: duplicateColumnMessage(duplicateColumnNames, t) });
        return;
      }

      const response = await exportWrite(coreConnection, {
        projectPath,
        format,
        readiness: effectiveReadiness,
        externalToolMode: isTabularExportFormat(format) && selectedBaseLayout === "external_tool_metadata",
        tabularPreset: exportTabularPreset(format, selectedBaseLayout),
        includeSourcePath,
        columnNameOverrides: normalizedColumnOverrides
      });
      setWriteResult(response);
      setPreviewResult(responseToPreview(response));
      setMessage({ kind: "success", text: t("export.status.writeComplete") });
    } catch (error) {
      const text = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("export.status.writeFailed");
      setMessage({ kind: "error", text });
    } finally {
      setAuditProject(null);
      setIsWriting(false);
    }
  };

  return (
    <>
      <ScreenHeader
        title={t("export.title")}
        copy={t("export.copy")}
        actions={
          <button type="button" onClick={() => void runPreview()} disabled={!hasProjectPath || isPreviewing || isWriting}>
            {isPreviewing ? t("export.preview.running") : t("export.preview.run")}
          </button>
        }
      />

      <div className="core-read-bar">
        <span className={`connection-pill ${messageClass}`}>{message.kind === "error" ? t("export.status.error") : message.kind === "success" ? t("dashboard.status.done") : t("export.status.notReady")}</span>
        <span className="small">{message.text}</span>
        <span className="small">{t("dashboard.project.folder")}: {isProjectOpen ? projectPath : t("export.status.notReady")}</span>
        <span className="small">{t("export.output")}: {exportDirectory}</span>
      </div>

      <div className="split-list-detail export-layout">
        <Panel title={t("export.panel.settings")}>
          <div className="export-settings">
            <div className="field-grid wide-labels">
              <span className="field-label">{t("export.format")}</span>
              <select
                id="export-format"
                className="select"
                value={format}
                onChange={(event) => handleFormatChange(event.target.value as CoreExportFormat)}
                disabled={isPreviewing || isWriting}
              >
                <option value="csv">CSV</option>
                <option value="tsv">TSV</option>
                <option value="markdown">Markdown export</option>
                <option value="po">PO/gettext export</option>
                <option value="xliff12">XLIFF 1.2 export</option>
                <option value="xliff20">XLIFF 2.0 export</option>
                <option value="tbx">TBX glossary export</option>
                <option value="tmx">TMX export</option>
              </select>

              {format === "tbx" ? (
                <>
                  <span className="field-label">{t("export.readiness")}</span>
                  <span className="small">{t("export.readiness.tbxTerms")}</span>
                </>
              ) : (
                <>
                  <label className="field-label" htmlFor="export-readiness">
                    {t("export.readiness")}
                  </label>
                  <select
                    id="export-readiness"
                    className="select"
                    value={readiness}
                    onChange={(event) => handleReadinessChange(event.target.value as CoreExportReadiness)}
                    disabled={isPreviewing || isWriting}
                  >
                    <option value="reviewed_only">{t(readinessLabelKeys.reviewed_only)}</option>
                    <option value="reviewed_and_machine">{t(readinessLabelKeys.reviewed_and_machine)}</option>
                  </select>
                  {isTmxReadinessInvalid ? (
                    <p className="export-validation-message">{t("export.validation.tmxReviewedOnly")}</p>
                  ) : null}
                </>
              )}

              <span className="field-label">{t("export.output")}</span>
              <span className="export-path small">{exportDirectory}</span>
            </div>

            {format === "csv" || format === "tsv" ? (
              <div className="export-external-option-block">
                <div className="field-grid wide-labels export-preset-grid">
                  <label className="field-label" htmlFor="export-tabular-preset">
                    {t("export.preset")}
                  </label>
                  <select
                    id="export-tabular-preset"
                    className="select"
                    value={tabularLayout}
                    onChange={(event) => handleTabularLayoutChange(event.target.value as TabularLayoutValue)}
                    disabled={isBusy}
                  >
                    <optgroup label={t("export.preset.builtIn")}>
                      {tabularPresetOptions.map((option) => (
                        <option key={option.value || "default"} value={option.value}>
                          {t(option.labelKey)}
                        </option>
                      ))}
                    </optgroup>
                    {customPresets.length ? (
                      <optgroup label={t("export.preset.custom")}>
                        {customPresets.map((preset) => (
                          <option key={preset.presetId} value={customLayoutValue(preset.presetId)}>
                            {preset.displayName}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </div>
                <div className="export-external-help">
                  <p>{selectedPresetDescription}</p>
                  <p>{t("export.preset.compatibility")}</p>
                  <p>{t("export.preset.dedicatedFormats")}</p>
                </div>
                <div className="export-external-help">
                  <p>{t("export.preset.missingMetadata")}</p>
                  <p>{t("export.preset.noFullReconstruction")}</p>
                </div>
                {canIncludeSourcePath && (
                  <label className="checkbox-row">
                    <input type="checkbox" checked={includeSourcePath} disabled={isBusy || !isProjectOpen}
                      onChange={(event) => {
                        setAuditProject(event.target.checked ? projectPath : null);
                        setPreviewResult(null);
                        setWriteResult(null);
                        setMessage({ kind: "idle", text: "" });
                      }} />
                    {t("export.includeSourcePath")}
                  </label>
                )}
                <OutputColumns columns={selectedColumns} label={t("export.columns.label")} />
                <div className="export-column-editor-block">
                  <div className="export-column-editor-toolbar">
                    <button
                      type="button"
                      className="compact-secondary-button"
                      onClick={() => setIsColumnEditorOpen((current) => !current)}
                      disabled={isBusy}
                    >
                      {isColumnEditorOpen ? t("export.columns.close") : t("export.columns.edit")}
                    </button>
                    <button
                      type="button"
                      className="compact-secondary-button"
                      onClick={resetColumnNames}
                      disabled={isBusy || Object.keys(columnNameOverrides).length === 0}
                    >
                      {t("export.columns.reset")}
                    </button>
                  </div>
                  <p className="muted small">{t("export.columns.editHelp")}</p>
                  {hasDuplicateColumnNames ? <p className="export-validation-message">{duplicateColumnMessage(duplicateColumnNames, t)}</p> : null}
                  {isPresetLoading ? <p className="muted small">{t("export.customPreset.loading")}</p> : null}
                  {customPresetMessage.text ? (
                    <p className={customPresetMessage.kind === "error" ? "export-validation-message" : "muted small"}>{customPresetMessage.text}</p>
                  ) : null}
                  {isColumnEditorOpen ? (
                    <>
                      <div className="export-column-editor-list">
                        {selectedColumnDefinitions.map((columnDefinition) => (
                          <label className="export-column-editor-row" key={columnDefinition.key}>
                            <span className="export-column-editor-label">
                              <strong>{t(columnDefinition.labelKey)}</strong>
                              <span className="muted small">{columnDefinition.key}</span>
                            </span>
                            <input
                              className="input"
                              value={columnNameOverrides[columnDefinition.key] ?? columnDefinition.defaultHeader}
                              placeholder={columnDefinition.defaultHeader}
                              onChange={(event) => handleColumnNameChange(columnDefinition.key, event.target.value)}
                              disabled={isBusy}
                            />
                          </label>
                        ))}
                      </div>
                      <div className="export-custom-preset-save">
                        <label className="export-column-editor-row">
                          <span className="export-column-editor-label">
                            <strong>{t("export.customPreset.name")}</strong>
                            <span className="muted small">{t("export.customPreset.scope")}</span>
                          </span>
                          <input
                            className="input"
                            value={customPresetName}
                            placeholder={t("export.customPreset.placeholder")}
                            onChange={(event) => setCustomPresetName(event.target.value)}
                            disabled={isBusy}
                          />
                        </label>
                        <div className="export-column-editor-toolbar">
                          <button
                            type="button"
                            className="compact-secondary-button"
                            onClick={() => void saveNewCustomPreset()}
                            disabled={!hasProjectPath || isBusy || !hasCustomColumnNames || hasDuplicateColumnNames}
                          >
                            {isPresetSaving && !selectedCustomPreset ? t("export.customPreset.saving") : t("export.customPreset.save")}
                          </button>
                          {selectedCustomPreset ? (
                            <button
                              type="button"
                              className="compact-secondary-button"
                              onClick={() => void overwriteCustomPreset()}
                              disabled={!hasProjectPath || isBusy || !hasCustomColumnNames || hasDuplicateColumnNames}
                            >
                              {isPresetSaving ? t("export.customPreset.overwriting") : t("export.customPreset.overwrite")}
                            </button>
                          ) : null}
                          {selectedCustomPreset ? (
                            <button
                              type="button"
                              className="compact-secondary-button danger-button"
                              onClick={() => void deleteSelectedCustomPreset()}
                              disabled={!hasProjectPath || isBusy}
                            >
                              {isPresetDeleting ? t("export.customPreset.deleting") : t("export.customPreset.delete")}
                            </button>
                          ) : null}
                        </div>
                        <p className="muted small">{t("export.customPreset.savedDataNote")}</p>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}

            <p className="human-note-copy">
              {exportPrivacyHelp(format, readiness, t)} {formatHelp(format, t)} {t("export.privacy.noSecrets")}
            </p>

            <div className="lower-toolbar toolbar">
              <button type="button" onClick={() => void runPreview()} disabled={!hasProjectPath || isPreviewing || isWriting}>
                {isPreviewing ? t("export.preview.running") : t("export.preview.run")}
              </button>
              <button className="primary-button" type="button" onClick={() => void runWrite()} disabled={!canWrite}>
                {isWriting ? t("export.write.running") : t("export.write.run", { format: formatLabels[format] })}
              </button>
            </div>

            <p className="muted small">{t("export.write.note")}</p>
            {format === "markdown" ? (
              <p className="muted small">{t("export.longHelp.markdown")}</p>
            ) : null}
            {format === "po" ? (
              <p className="muted small">{t("export.longHelp.po")}</p>
            ) : null}
            {format === "xliff12" ? (
              <p className="muted small">{t("export.longHelp.xliff12")}</p>
            ) : null}
            {format === "xliff20" ? (
              <p className="muted small">{t("export.longHelp.xliff20")}</p>
            ) : null}
            {format === "tbx" ? (
              <p className="muted small">{t("export.longHelp.tbx")}</p>
            ) : null}
            {format === "tmx" ? (
              <p className="muted small">{t("export.longHelp.tmx")}</p>
            ) : null}
          </div>
        </Panel>

        <Panel
          title={t("export.panel.result")}
          meta={
            activeSummary ? (
              <span className={`preview-status-pill ${writeResult ? "preview-status-ready" : "preview-status-warning"}`}>
                {writeResult ? t("export.result.exported") : t("export.result.previewOnly")}
              </span>
            ) : (
              <span className="muted small">{t("export.result.notRun")}</span>
            )
          }
        >
          {activeSummary ? (
            <div className="export-result">
              <div className="export-summary-grid">
                <SummaryCard label={activeSummary.format === "tbx" ? t("export.summary.terms") : t("export.summary.segments")} value={activeSummary.totalSegments} />
                <SummaryCard label={t("export.summary.exportTarget")} value={activeSummary.exportableCount} />
                <SummaryCard label={t("export.summary.excluded")} value={activeSummary.skippedCount} />
              </div>

              <div className="export-section">
                <h3>{t("export.result.rowsNotExported")}</h3>
                {Object.keys(activeSummary.skippedByStatus).length ? (
                  <div className="export-status-grid">
                    {Object.entries(activeSummary.skippedByStatus).map(([status, count]) => (
                      <span key={status} className="context-preview-chip">
                        {translationStatusLabel(status, t)}: {count}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">{t("export.result.noExcludedRows")}</p>
                )}
              </div>

              <WarningList format={activeSummary.format} warnings={activeSummary.warnings} t={t} />

              {activeSummary.format === "csv" || activeSummary.format === "tsv" ? (
                <div className="export-section">
                  <h3>{t("export.columns.label")}</h3>
                  <OutputColumns columns={selectedColumns} label={t("export.columns.label")} compact />
                </div>
              ) : null}

              {writeResult ? (
                <div className="export-output-card">
                  <h3>{t("export.result.complete")}</h3>
                  <div className="field-grid wide-labels">
                    <span className="field-label">{t("export.result.fileName")}</span>
                    <span className="export-path">{writeResult.fileName}</span>
                    <span className="field-label">{t("export.result.outputPath")}</span>
                    <span className="export-path">{writeResult.outputPath}</span>
                    <span className="field-label">{t("export.result.size")}</span>
                    <span>{writeResult.bytesWritten} bytes</span>
                    <span className="field-label">{t("export.result.exportedAt")}</span>
                    <span>{writeResult.exportedAt}</span>
                    <span className="field-label">{t("export.result.writeState")}</span>
                    <span>{t("export.result.fileCreatedOutputFolder", { folder: writeResult.trace.outputDirectory })}</span>
                  </div>
                </div>
              ) : (
                <p className="muted small">
                  {t("export.result.previewOnlyMessage", { format: exportFileLabel(activeSummary.format, t) })}
                </p>
              )}
            </div>
          ) : (
            <p className="muted small">
              {hasProjectPath ? t("export.empty.ready") : t("export.empty.noProject")}
            </p>
          )}
        </Panel>
      </div>
    </>
  );
}

function isTabularExportFormat(format: CoreExportFormat): format is "csv" | "tsv" {
  return format === "csv" || format === "tsv";
}

function exportTabularPreset(format: CoreExportFormat, layout: BaseTabularLayout): CoreTabularExportPreset | null {
  if (!isTabularExportFormat(format) || layout === "" || layout === "external_tool_metadata") {
    return null;
  }

  return layout;
}

function exportColumnNameOverrides(
  format: CoreExportFormat,
  columnDefinitions: ExportColumnDefinition[],
  overrides: Record<string, string>
): Record<string, string> | undefined {
  if (!isTabularExportFormat(format)) {
    return undefined;
  }

  const normalized: Record<string, string> = {};
  for (const columnDefinition of columnDefinitions) {
    const value = overrides[columnDefinition.key];
    const trimmed = value?.trim();
    if (trimmed && trimmed !== columnDefinition.defaultHeader) {
      normalized[columnDefinition.key] = trimmed;
    }
  }

  return Object.keys(normalized).length ? normalized : undefined;
}

function effectiveColumnHeader(columnDefinition: ExportColumnDefinition, overrides: Record<string, string>): string {
  const trimmed = overrides[columnDefinition.key]?.trim();
  return trimmed || columnDefinition.defaultHeader;
}

function duplicatedColumnNames(columns: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const column of columns) {
    if (seen.has(column)) {
      duplicates.add(column);
    } else {
      seen.add(column);
    }
  }
  return Array.from(duplicates);
}

function duplicateColumnMessage(columns: string[], t: TranslationFn): string {
  return t("export.validation.duplicateColumns", { columns: columns.join(", ") });
}

function customLayoutValue(presetId: string): `custom:${string}` {
  return `custom:${presetId}`;
}

function customPresetIdFromLayout(layout: TabularLayoutValue): string | null {
  return layout.startsWith("custom:") ? layout.slice("custom:".length) : null;
}

function selectedCustomExportPreset(customPresets: CoreCustomExportPreset[], layout: TabularLayoutValue): CoreCustomExportPreset | null {
  const presetId = customPresetIdFromLayout(layout);
  if (!presetId) {
    return null;
  }

  return customPresets.find((preset) => preset.presetId === presetId) ?? null;
}

function baseLayoutFromValue(layout: TabularLayoutValue): BaseTabularLayout {
  return customPresetIdFromLayout(layout) ? "" : (layout as BaseTabularLayout);
}

function layoutFromCustomPresetBase(basePreset: CoreCustomExportPresetBase): BaseTabularLayout {
  if (basePreset === "standard") {
    return "";
  }

  return basePreset;
}

function customBasePresetFromLayout(layout: BaseTabularLayout): CoreCustomExportPresetBase {
  if (layout === "") {
    return "standard";
  }

  return layout;
}

function OutputColumns({ columns, label, compact = false }: { columns: string[]; label: string; compact?: boolean }) {
  return (
    <div className={compact ? "export-column-preview export-column-preview-compact" : "export-column-preview"}>
      <span className="muted small">{label}</span>
      <div className="export-column-list" aria-label={label}>
        {columns.map((column, index) => (
          <span className="context-preview-chip" key={`${column}-${index}`}>
            {column}
          </span>
        ))}
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="export-summary-card">
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function WarningList({ format, warnings, t }: { format: CoreExportFormat; warnings: CoreExportWarning[]; t: TranslationFn }) {
  return (
    <div className="export-section">
      <h3>{t("export.result.notes")}</h3>
      {warnings.length ? (
        <div className="export-warning-list">
          {warnings.map((warning, index) => (
            <div className={`context-preview-warning ${warning.severity === "info" ? "context-preview-warning-subtle" : ""}`} key={`${warning.code}-${index}`}>
              <strong>{exportWarningTitle(warning.code, t)}</strong>
              <span>{exportWarningMessage(warning, format, t)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">{t("export.result.noNotes")}</p>
      )}
    </div>
  );
}

function exportWarningTitle(code: string, t: TranslationFn): string {
  const labels: Record<string, I18nKey> = {
    source_path_included: "export.warning.sourcePathIncluded",
    machine_translated_included: "export.warning.machineTranslatedIncluded",
    rows_skipped_by_status: "export.warning.rowsSkippedByStatus",
    no_exportable_rows: "export.warning.noExportableRows",
    terms_skipped_by_status: "export.warning.termsSkippedByStatus",
    no_exportable_terms: "export.warning.noExportableTerms"
  };

  return labels[code] ? t(labels[code]) : code;
}

function formatHelp(format: CoreExportFormat, t: TranslationFn): string {
  if (format === "markdown") {
    return t("export.formatHelp.markdown");
  }

  if (format === "po") {
    return t("export.formatHelp.po");
  }

  if (format === "xliff12") {
    return t("export.formatHelp.xliff12");
  }

  if (format === "xliff20") {
    return t("export.formatHelp.xliff20");
  }

  if (format === "tbx") {
    return t("export.formatHelp.tbx");
  }

  if (format === "tmx") {
    return t("export.formatHelp.tmx");
  }

  if (format === "tsv") {
    return t("export.formatHelp.tsv");
  }

  return t("export.formatHelp.csv");
}

function exportPrivacyHelp(
  format: CoreExportFormat,
  readiness: CoreExportReadiness,
  t: TranslationFn
): string {
  if (format === "tbx") {
    return t("export.privacy.tbx");
  }

  if (format === "tmx") {
    return t("export.privacy.tmx");
  }

  return t(readinessHelpKeys[readiness]);
}

function exportWarningMessage(warning: CoreExportWarning, format: CoreExportFormat, t: TranslationFn): string {
  const messages: Record<string, I18nKey> = {
    source_path_included: "export.warning.sourcePathIncludedBody",
    machine_translated_included: "export.warning.machineTranslatedIncludedBody",
    rows_skipped_by_status: "export.warning.rowsSkippedByStatusBody",
    no_exportable_rows: "export.warning.noExportableRowsBody",
    terms_skipped_by_status: "export.warning.termsSkippedByStatusBody",
    no_exportable_terms: "export.warning.noExportableTermsBody"
  };

  if (warning.code === "machine_translated_included") {
    return t("export.warning.machineTranslatedIncludedBody", { format: exportWarningFormatLabel(format, t) });
  }

  return messages[warning.code] ? t(messages[warning.code]) : warning.message;
}

function exportWarningFormatLabel(format: CoreExportFormat, t: TranslationFn): string {
  const labels: Record<CoreExportFormat, I18nKey> = {
    csv: "export.warningFormat.csv",
    tsv: "export.warningFormat.tsv",
    markdown: "export.warningFormat.markdown",
    po: "export.warningFormat.po",
    xliff12: "export.warningFormat.xliff12",
    xliff20: "export.warningFormat.xliff20",
    tbx: "export.warningFormat.tbx",
    tmx: "export.warningFormat.tmx"
  };

  return t(labels[format]);
}

function exportFileLabel(format: CoreExportFormat, t: TranslationFn): string {
  const labels: Record<CoreExportFormat, I18nKey> = {
    csv: "export.fileLabel.csv",
    tsv: "export.fileLabel.tsv",
    markdown: "export.fileLabel.markdown",
    po: "export.fileLabel.po",
    xliff12: "export.fileLabel.xliff12",
    xliff20: "export.fileLabel.xliff20",
    tbx: "export.fileLabel.tbx",
    tmx: "export.fileLabel.tmx"
  };

  return t(labels[format]);
}

function translationStatusLabel(status: string, t: TranslationFn): string {
  const labels: Record<string, I18nKey> = {
    untranslated: "export.statusLabel.untranslated",
    machine_translated: "export.statusLabel.machineTranslated",
    needs_review: "export.statusLabel.needsReview",
    reviewed: "export.statusLabel.reviewed",
    manual_fixed: "export.statusLabel.manualFixed",
    raw_imported: "export.statusLabel.rawImported",
    confirmed: "export.statusLabel.confirmed",
    error: "export.statusLabel.error"
  };

  return labels[status] ? t(labels[status]) : status;
}

function responseToPreview(response: CoreExportWriteResponse): CoreExportPreviewResponse {
  return {
    project: response.project,
    format: response.format,
    readiness: response.readiness,
    externalToolMode: response.externalToolMode,
    tabularPreset: response.tabularPreset,
    totalSegments: response.totalSegments,
    exportableCount: response.exportableCount,
    skippedCount: response.skippedCount,
    skippedByStatus: response.skippedByStatus,
    warnings: response.warnings,
    trace: {
      willWriteFile: false,
      persisted: false
    }
  };
}

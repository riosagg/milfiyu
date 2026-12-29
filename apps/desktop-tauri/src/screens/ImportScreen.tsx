import { useCallback, useEffect, useState } from "react";
import {
  importMarkdown,
  importPo,
  importTabular,
  importTbx,
  importTxt,
  importXliff12,
  importXliff20,
  listImportJobs,
  previewTabularImport,
  type CoreImportJobDto,
  type CoreSegmentListResponse,
  type CoreTabularColumnMapping,
  type CoreTabularImportPreviewResponse
} from "../api/coreClient";
import { Panel } from "../components/Panel";
import { ScreenHeader } from "../components/ScreenHeader";
import { localizeKnownErrorMessage, useI18n } from "../i18n";
import { selectImportFileFromTauri } from "../tauriCore";
import type { CoreConnectionConfig } from "../types/ui";

type ImportScreenProps = {
  coreConnection: CoreConnectionConfig;
  onReloadCoreSegments: (successMessage?: string, offset?: number) => Promise<CoreSegmentListResponse>;
};

type ImportFormat = "txt" | "markdown" | "csv" | "tsv" | "po" | "xliff12" | "xliff20" | "tbx";
type TabularMappingKey = keyof CoreTabularColumnMapping;

export function ImportScreen({ coreConnection, onReloadCoreSegments }: ImportScreenProps) {
  const { language, t } = useI18n();
  const coreBaseUrl = coreConnection.baseUrl;
  const coreToken = coreConnection.token;
  const activeProjectPath = coreConnection.projectPath.trim();
  const [importFormat, setImportFormat] = useState<ImportFormat>("txt");
  const [sourceFilePath, setSourceFilePath] = useState("");
  const [skipEmptyLines, setSkipEmptyLines] = useState(true);
  const [tabularHasHeader, setTabularHasHeader] = useState(true);
  const [tabularPreview, setTabularPreview] = useState<CoreTabularImportPreviewResponse | null>(null);
  const [tabularMapping, setTabularMapping] = useState<Record<TabularMappingKey, string>>({
    sourceText: "",
    translatedText: "",
    externalId: "",
    speaker: "",
    listener: "",
    context: "",
    segmentType: "",
    status: ""
  });
  const [isPreviewingColumns, setIsPreviewingColumns] = useState(false);
  const [isSelectingFile, setIsSelectingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importMessage, setImportMessage] = useState(() => t("import.message.notRun"));
  const [importStatus, setImportStatus] = useState<"idle" | "success" | "error">("idle");
  const [importHistory, setImportHistory] = useState<CoreImportJobDto[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyMessage, setHistoryMessage] = useState(() => t("import.history.openProjectToLoad"));
  const [historyStatus, setHistoryStatus] = useState<"idle" | "success" | "error">("idle");

  const loadImportHistory = useCallback(
    async (successMessage = t("import.history.loaded"), projectPathOverride?: string) => {
      const historyProjectPath = (projectPathOverride ?? activeProjectPath).trim();

      if (!historyProjectPath) {
        setImportHistory([]);
        setHistoryTotal(0);
        setHistoryStatus("idle");
        setHistoryMessage(t("import.history.projectMissing"));
        return;
      }

      setIsHistoryLoading(true);
      setHistoryStatus("idle");
      setHistoryMessage(t("import.history.loadingProject", { path: shortProjectPath(historyProjectPath) }));

      try {
        const response = await listImportJobs(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: historyProjectPath,
            limit: 20,
            offset: 0
          }
        );
        setImportHistory(response.imports);
        setHistoryTotal(response.total);
        setHistoryStatus("success");
        setHistoryMessage(response.total === 0 ? t("import.history.emptyLong") : successMessage);
      } catch (error) {
        setHistoryStatus("error");
        const message = error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("import.history.loadFailed");
        setHistoryMessage(t("import.history.messageWithPath", { message, path: shortProjectPath(historyProjectPath) }));
      } finally {
        setIsHistoryLoading(false);
      }
    },
    [activeProjectPath, coreBaseUrl, coreToken, t]
  );

  useEffect(() => {
    if (!activeProjectPath) {
      setImportHistory([]);
      setHistoryTotal(0);
      setHistoryStatus("idle");
      setHistoryMessage(t("import.history.projectMissing"));
      return;
    }

    void loadImportHistory(t("import.history.loaded"), activeProjectPath);
  }, [activeProjectPath, loadImportHistory]);

  const isTabularFormat = isTabularImportFormat(importFormat);

  const resetTabularPreview = () => {
    setTabularPreview(null);
    setTabularMapping({
      sourceText: "",
      translatedText: "",
      externalId: "",
      speaker: "",
      listener: "",
      context: "",
      segmentType: "",
      status: ""
    });
  };

  const loadTabularPreview = async (pathOverride?: string) => {
    const previewProjectPath = activeProjectPath;
    const previewPath = (pathOverride ?? sourceFilePath).trim();

    if (!isTabularImportFormat(importFormat)) {
      return;
    }

    if (!previewProjectPath) {
      setImportStatus("error");
      setImportMessage(t("import.validation.projectRequired"));
      return;
    }

    if (!previewPath) {
      setImportStatus("error");
      setImportMessage(t("import.validation.fileRequired", { format: importFormatLabel(importFormat) }));
      return;
    }

    setIsPreviewingColumns(true);
    setImportStatus("idle");
    setImportMessage(t("import.status.columnsLoading", { format: importFormatLabel(importFormat) }));

    try {
      const response = await previewTabularImport(
        { baseUrl: coreBaseUrl, token: coreToken },
        {
          projectPath: previewProjectPath,
          sourceFilePath: previewPath,
          format: importFormat,
          hasHeader: tabularHasHeader
        }
      );
      setTabularPreview(response);
      setTabularMapping((current) => autoTabularMapping(current, response));
      setImportMessage(t("import.status.columnsLoaded", { columns: response.columns.length, rows: response.totalDataRows }));
    } catch (error) {
      setTabularPreview(null);
      setImportStatus("error");
      setImportMessage(
        error instanceof Error
          ? localizeKnownErrorMessage(language, error.message)
          : t("import.status.columnsLoadFailed", { format: importFormatLabel(importFormat) })
      );
    } finally {
      setIsPreviewingColumns(false);
    }
  };

  const runImport = async () => {
    const importProjectPath = activeProjectPath;

    if (!importProjectPath) {
      setImportStatus("error");
      setImportMessage(t("import.validation.projectRequired"));
      return;
    }

    if (!sourceFilePath.trim()) {
      setImportStatus("error");
      setImportMessage(t("import.validation.fileRequired", { format: importFormatLabel(importFormat) }));
      return;
    }

    setIsImporting(true);
    setImportStatus("idle");
    setImportMessage(t("import.status.importRunning", { format: importFormatLabel(importFormat) }));

    try {
      let response;

      if (importFormat === "markdown") {
        response = await importMarkdown(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim()
          }
        );
      } else if (importFormat === "po") {
        response = await importPo(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim()
          }
        );
      } else if (importFormat === "xliff12") {
        response = await importXliff12(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim()
          }
        );
      } else if (importFormat === "xliff20") {
        response = await importXliff20(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim()
          }
        );
      } else if (importFormat === "tbx") {
        response = await importTbx(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim()
          }
        );
      } else if (isTabularImportFormat(importFormat)) {
        const columnMapping = buildTabularColumnMapping(tabularMapping, tabularPreview);

        if (!columnMapping) {
          setImportStatus("error");
          setImportMessage(t("import.validation.sourceTextRequired"));
          return;
        }

        response = await importTabular(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim(),
            format: importFormat,
            hasHeader: tabularHasHeader,
            columnMapping
          }
        );
      } else {
        response = await importTxt(
          { baseUrl: coreBaseUrl, token: coreToken },
          {
            projectPath: importProjectPath,
            sourceFilePath: sourceFilePath.trim(),
            skipEmptyLines
          }
        );
      }

      let message = "termsCreated" in response
        ? t("import.status.termsImported", { count: response.termsCreated })
        : t("import.status.segmentsImported", { count: response.segmentsCreated });
      if ("skippedRows" in response && response.skippedRows > 0) {
        message += ` / ${t("import.status.skippedRows", { count: response.skippedRows })}`;
      }
      if ("skippedHeaderEntries" in response && response.skippedHeaderEntries > 0) {
        message += ` / ${t("import.status.skippedPoHeaders", { count: response.skippedHeaderEntries })}`;
      }
      if ("skippedObsoleteEntries" in response && response.skippedObsoleteEntries > 0) {
        message += ` / ${t("import.status.skippedPoObsolete", { count: response.skippedObsoleteEntries })}`;
      }
      if ("skippedPluralEntries" in response && response.skippedPluralEntries > 0) {
        message += ` / ${t("import.status.skippedPoPlural", { count: response.skippedPluralEntries })}`;
      }
      if ("skippedEmptySource" in response && response.skippedEmptySource > 0) {
        message += ` / ${t("import.status.skippedEmptySource", { count: response.skippedEmptySource })}`;
      }
      if ("skippedUnsupportedUnits" in response && response.skippedUnsupportedUnits > 0) {
        message += ` / ${t("import.status.skippedUnsupportedXliffUnits", { count: response.skippedUnsupportedUnits })}`;
      }
      if ("skippedDuplicateTerms" in response && response.skippedDuplicateTerms > 0) {
        message += ` / ${t("import.status.skippedDuplicateTerms", { count: response.skippedDuplicateTerms })}`;
      }
      if ("skippedMissingSourceTerm" in response && response.skippedMissingSourceTerm > 0) {
        message += ` / ${t("import.status.skippedMissingSourceTerm", { count: response.skippedMissingSourceTerm })}`;
      }
      if ("skippedUnsupportedEntries" in response && response.skippedUnsupportedEntries > 0) {
        message += ` / ${t("import.status.skippedUnsupportedTbxEntries", { count: response.skippedUnsupportedEntries })}`;
      }
      if ("fallbackLanguagePairs" in response && response.fallbackLanguagePairs > 0) {
        message += ` / ${t("import.status.fallbackLanguagePairs", { count: response.fallbackLanguagePairs })}`;
      }

      if (!("termsCreated" in response)) {
        try {
          await onReloadCoreSegments(t("import.status.segmentsReloadedWithCount", { count: response.segmentsCreated }), 0);
          message += ` / ${t("import.status.segmentsReloaded")}`;
        } catch {
          message += ` / ${t("import.status.segmentsReloadWarning")}`;
        }
      }

      if (!("termsCreated" in response)) {
        try {
          await loadImportHistory(t("import.history.updatedAfterImport"), importProjectPath);
        } catch (historyError) {
          const historyMessage = historyError instanceof Error ? historyError.message : t("import.history.updateFailed");
          message += ` / ${t("import.history.updateFailedWithDetail", { detail: historyMessage })}`;
        }
      }

      setImportMessage(message);
      setImportStatus("success");
    } catch (error) {
      setImportStatus("error");
      setImportMessage(
        error instanceof Error
          ? localizeKnownErrorMessage(language, error.message)
          : t("import.status.importFailed", { format: importFormatLabel(importFormat) })
      );
    } finally {
      setIsImporting(false);
    }
  };

  const selectImportFile = async () => {
    setIsSelectingFile(true);
    setImportStatus("idle");

    try {
      const selectedPath = await selectImportFileFromTauri(importFormat);

      if (!selectedPath) {
        setImportMessage(
          t("import.file.unavailable"),
        );
        return;
      }

      setSourceFilePath(selectedPath);
      if (isTabularFormat) {
        resetTabularPreview();
      }
      setImportMessage(t("import.file.selected", { format: importFormatLabel(importFormat) }));
    } catch (error) {
      setImportStatus("error");
      setImportMessage(error instanceof Error ? localizeKnownErrorMessage(language, error.message) : t("import.file.selectFailed"));
    } finally {
      setIsSelectingFile(false);
    }
  };

  return (
    <>
      <ScreenHeader
        title={t("import.title")}
        copy={t("import.copy")}
      />
      <div className="layout-grid grid-2">
        <Panel
          title={t("import.panel.file")}
          meta={<span className={`connection-pill connection-${importStatus === "success" ? "connected" : importStatus === "error" ? "error" : "unchecked"}`}>
            {importStatus === "success" ? t("import.status.done") : importStatus === "error" ? t("import.status.error") : t("import.status.notRun")}
          </span>}
        >
          <div className="human-note-copy">
            {t("import.help")}
          </div>
          <div className="field-grid import-file-grid">
            <label className="field-label" htmlFor="import-format">
              {t("import.format.label")}
            </label>
            <select
              className="select"
              disabled={isImporting}
              id="import-format"
              onChange={(event) => {
                setImportFormat(event.target.value as ImportFormat);
                resetTabularPreview();
                setImportStatus("idle");
                setImportMessage(t("import.status.formatChanged"));
              }}
              value={importFormat}
            >
              <option value="txt">TXT import</option>
              <option value="markdown">Markdown import</option>
              <option value="csv">CSV import</option>
              <option value="tsv">TSV import</option>
              <option value="po">PO/gettext import</option>
              <option value="xliff12">XLIFF 1.2 import</option>
              <option value="xliff20">XLIFF 2.0 import</option>
              <option value="tbx">TBX glossary import</option>
            </select>
            <label className="field-label" htmlFor="source-file-path">
              {t("import.fileLabel", { format: importFormatLabel(importFormat) })}
            </label>
            <div className="file-picker-row">
              <input
                className="input"
                id="source-file-path"
                onChange={(event) => {
                  setSourceFilePath(event.target.value);
                  if (isTabularFormat) {
                    resetTabularPreview();
                  }
                }}
                placeholder={t("import.filePlaceholder", { format: importFormatLabel(importFormat) })}
                value={sourceFilePath}
              />
              <button disabled={isSelectingFile || isImporting} onClick={() => void selectImportFile()} type="button">
                {isSelectingFile ? t("import.file.selecting") : t("import.file.select")}
              </button>
            </div>
          </div>
          {importFormat === "txt" ? (
            <label className="checkbox-row">
              <input checked={skipEmptyLines} onChange={(event) => setSkipEmptyLines(event.target.checked)} type="checkbox" />
              <span>{t("import.option.skipEmpty")}</span>
            </label>
          ) : importFormat === "markdown" ? (
            <div className="human-note-copy compact-note">
              {t("import.formatHelp.markdown")}
            </div>
          ) : importFormat === "po" ? (
            <div className="human-note-copy compact-note">
              {t("import.formatHelp.po")}
            </div>
          ) : importFormat === "xliff12" ? (
            <div className="human-note-copy compact-note">
              {t("import.formatHelp.xliff12")}
            </div>
          ) : importFormat === "xliff20" ? (
            <div className="human-note-copy compact-note">
              {t("import.formatHelp.xliff20")}
            </div>
          ) : importFormat === "tbx" ? (
            <div className="human-note-copy compact-note">
              {t("import.formatHelp.tbx")}
            </div>
          ) : (
            <div className="tabular-import-panel">
              <label className="checkbox-row">
                <input
                  checked={tabularHasHeader}
                  onChange={(event) => {
                    setTabularHasHeader(event.target.checked);
                    resetTabularPreview();
                  }}
                  type="checkbox"
                />
                <span>{t("import.csv.hasHeader")}</span>
              </label>
              <div className="inline-toolbar">
                <button disabled={isPreviewingColumns || isImporting || !sourceFilePath.trim()} onClick={() => void loadTabularPreview()} type="button">
                  {isPreviewingColumns ? t("import.csv.loadingColumns") : t("import.csv.loadColumns")}
                </button>
              </div>
              <div className="human-note-copy compact-note">
                {t("import.csv.mappingHelp")}
              </div>
              {tabularPreview ? (
                <div className="context-card tabular-mapping-card">
                  <strong>{t("import.mapping.title")}</strong>
                  <div className="field-grid tabular-mapping-grid">
                    {TABULAR_MAPPING_FIELDS.map((field) => (
                      <label className="field-label" key={field.key}>
                        <span>{field.label}</span>
                        <select
                          className="select"
                          onChange={(event) =>
                            setTabularMapping((current) => ({
                              ...current,
                              [field.key]: event.target.value
                            }))
                          }
                          value={tabularMapping[field.key]}
                        >
                          <option value="">{field.required ? t("import.mapping.requiredSelect") : t("import.mapping.notUsed")}</option>
                          {tabularPreview.columns.map((column) => (
                            <option key={`${field.key}-${column.index}`} value={String(column.index)}>
                              #{column.index + 1} {column.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {tabularPreview.sampleRows.length > 0 ? (
                    <div className="tabular-sample-list">
                      {tabularPreview.sampleRows.slice(0, 3).map((row) => (
                        <div className="muted small ellipsis-line" key={row.rowNumber}>
                          Row {row.rowNumber}: {row.cells.slice(0, 4).join(" / ")}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="muted small">{t("import.mapping.noSampleRows")}</span>
                  )}
                </div>
              ) : (
                <div className="human-note-copy compact-note">{t("import.mapping.loadColumnsFirst")}</div>
              )}
            </div>
          )}
          <div className="inline-toolbar lower-toolbar">
            <button className="primary-button" disabled={isImporting} onClick={runImport} type="button">
              {isImporting ? t("import.action.running") : t("import.action.run", { format: importFormatLabel(importFormat) })}
            </button>
          </div>
          <div className={`context-card import-result import-result-${importStatus}`}>
            <strong>{importStatus === "success" ? t("import.result.success") : importStatus === "error" ? t("import.result.error") : t("import.result.state")}</strong>
            <span>{importMessage}</span>
            <span className="muted small">{t("import.result.persisted")}</span>
          </div>
        </Panel>
        <Panel
          title={t("import.panel.history")}
          meta={<span className={`connection-pill connection-${historyStatus === "success" ? "connected" : historyStatus === "error" ? "error" : "unchecked"}`}>
            {historyStatus === "success" ? t("common.count", { count: historyTotal }) : historyStatus === "error" ? t("import.status.error") : t("dashboard.status.notLoaded")}
          </span>}
        >
          <div className="inline-toolbar">
            <button disabled={isHistoryLoading || !activeProjectPath} onClick={() => void loadImportHistory(t("import.history.reloaded"), activeProjectPath)} type="button">
              {t("import.history.reload")}
            </button>
          </div>
          <div className={`context-card import-result import-result-${historyStatus}`}>
            <strong>{historyStatus === "error" ? t("import.history.error") : t("import.history.state")}</strong>
            <span>{historyMessage}</span>
          </div>
          {importHistory.length === 0 ? (
            <div className="empty-state compact-empty">{t("import.history.empty")}</div>
          ) : (
            <div className="import-history-list">
              {importHistory.map((job) => (
                <article className="import-history-item" key={job.id}>
                  <div className="import-history-main">
                    <strong>{job.sourceFileName}</strong>
                    <span className="muted small">{job.createdAt}</span>
                  </div>
                  <div className="import-history-meta">
                    <span>{job.format}</span>
                    <span>{job.status}</span>
                    <span>{t("common.count", { count: job.totalSegments })}</span>
                  </div>
                  {job.sourceFilePath ? <div className="muted small ellipsis-line">{job.sourceFilePath}</div> : null}
                  {job.errorMessage ? <div className="muted small import-history-error">{job.errorMessage}</div> : null}
                </article>
              ))}
            </div>
          )}
        </Panel>
        <Panel title={t("import.panel.scope")}>
          <div className="context-card">
            <strong>{t("import.scope.title")}</strong>
            <details className="review-details">
              <summary>{t("import.scope.detailsTitle")}</summary>
              <p className="small">{t("import.scope.body")}</p>
              <p className="muted small">{t("import.scope.limit")}</p>
            </details>
          </div>
        </Panel>
      </div>
    </>
  );
}

function shortProjectPath(projectPath: string): string {
  if (projectPath.length <= 48) {
    return projectPath;
  }

  return `...${projectPath.slice(-45)}`;
}

function importFormatLabel(format: ImportFormat): string {
  if (format === "markdown") {
    return "Markdown";
  }

  if (format === "csv") {
    return "CSV";
  }

  if (format === "tsv") {
    return "TSV";
  }

  if (format === "po") {
    return "PO/gettext";
  }

  if (format === "xliff12") {
    return "XLIFF 1.2";
  }

  if (format === "xliff20") {
    return "XLIFF 2.0";
  }

  if (format === "tbx") {
    return "TBX";
  }

  return "TXT";
}

function isTabularImportFormat(format: ImportFormat): format is "csv" | "tsv" {
  return format === "csv" || format === "tsv";
}

const TABULAR_MAPPING_FIELDS: Array<{
  key: TabularMappingKey;
  label: string;
  required?: boolean;
  candidates: string[];
}> = [
  { key: "sourceText", label: "sourceText", required: true, candidates: ["source", "sourceText", "原文", "text"] },
  { key: "translatedText", label: "translatedText", candidates: ["target", "translatedText", "translation", "訳文"] },
  { key: "externalId", label: "externalId", candidates: ["id", "externalId", "key"] },
  { key: "speaker", label: "speaker", candidates: ["speaker", "話者"] },
  { key: "listener", label: "listener", candidates: ["listener", "addressee", "受話者"] },
  { key: "context", label: "context", candidates: ["context", "note", "memo", "文脈"] },
  { key: "segmentType", label: "segmentType", candidates: ["segmentType", "type"] },
  { key: "status", label: "status", candidates: ["status", "state"] }
];

function autoTabularMapping(
  current: Record<TabularMappingKey, string>,
  preview: CoreTabularImportPreviewResponse
): Record<TabularMappingKey, string> {
  const next = { ...current };

  for (const field of TABULAR_MAPPING_FIELDS) {
    if (next[field.key]) {
      continue;
    }

    const match = preview.columns.find((column) =>
      field.candidates.some((candidate) => column.name.trim().toLowerCase() === candidate.toLowerCase())
    );

    if (match) {
      next[field.key] = String(match.index);
    }
  }

  return next;
}

function buildTabularColumnMapping(
  mapping: Record<TabularMappingKey, string>,
  preview: CoreTabularImportPreviewResponse | null
): CoreTabularColumnMapping | null {
  const sourceText = tabularSelector(mapping.sourceText, preview);

  if (sourceText === null) {
    return null;
  }

  const result: CoreTabularColumnMapping = { sourceText };

  for (const field of TABULAR_MAPPING_FIELDS) {
    if (field.key === "sourceText") {
      continue;
    }

    const selector = tabularSelector(mapping[field.key], preview);
    if (selector !== null) {
      result[field.key] = selector;
    }
  }

  return result;
}

function tabularSelector(
  rawIndex: string,
  preview: CoreTabularImportPreviewResponse | null
): string | number | null {
  if (!rawIndex) {
    return null;
  }

  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }

  if (!preview?.hasHeader) {
    return index;
  }

  return preview.columns.find((column) => column.index === index)?.name ?? index;
}

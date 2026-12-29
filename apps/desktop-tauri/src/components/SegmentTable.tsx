import { segments as defaultSegments } from "../mock/fixtures";
import { formatSegmentSceneLabel, segmentRowKey } from "../lib/segmentRows";
import { DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMNS } from "../lib/segmentTableColumns";
import { useI18n } from "../i18n";
import type { SegmentRow, SegmentTableColumnKey } from "../types/ui";
import { StatusBadge } from "./StatusBadge";
import { TagChips } from "./TagChips";
import type { CoreTranslationStatus } from "../api/coreClient";

export { DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMNS };
export type { SegmentTableColumnKey };

type SegmentTableProps = {
  rows?: SegmentRow[];
  enableSelection?: boolean;
  includeRelation?: boolean;
  includeScope?: boolean;
  includeTranslation?: boolean;
  onSelectRow?: (row: SegmentRow) => void;
  onToggleAllVisibleRows?: () => void;
  onToggleRowSelection?: (row: SegmentRow, options?: { shiftKey: boolean }) => void;
  review?: boolean;
  selectedSegmentIds?: ReadonlySet<string>;
  selectedRowId?: string;
  selectedNo?: number;
  selectionDisabled?: boolean;
  tableWrapClassName?: string;
  visibleColumns?: Partial<Record<SegmentTableColumnKey, boolean>>;
  visibleRowsSelected?: boolean;
};

export function SegmentTable({
  rows = defaultSegments,
  enableSelection = false,
  includeRelation = false,
  includeScope = true,
  includeTranslation = true,
  onSelectRow,
  onToggleAllVisibleRows,
  onToggleRowSelection,
  selectedRowId,
  selectedSegmentIds,
  selectedNo,
  selectionDisabled = false,
  tableWrapClassName,
  visibleColumns,
  visibleRowsSelected = false,
  review = false
}: SegmentTableProps) {
  const { t } = useI18n();
  const fallbackSelectedKey = rows[0] ? segmentRowKey(rows[0]) : undefined;
  const activeRowKey = selectedRowId ?? (rows.find((row) => row.no === selectedNo) ? undefined : fallbackSelectedKey);
  const selectableRows = rows.filter((row) => row.segmentId);
  const columns = {
    ...DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMNS,
    ...visibleColumns,
    source: true,
    translation: includeTranslation
  };
  const showChapter = includeScope && columns.chapter;
  const showScene = includeScope && columns.scene;
  const showStatus = columns.status;
  const showSpeaker = columns.speaker;
  const showListener = columns.listener;
  const showTags = columns.tags;
  const showTranslation = includeTranslation && columns.translation;
  const showFormat = columns.format;

  return (
    <>
      <div className={["table-wrap", tableWrapClassName ?? ""].filter(Boolean).join(" ")}>
        <table className={`dense-table ${review ? "review-table" : "segment-table"}`}>
          <colgroup>
            {enableSelection ? <col className="col-select" /> : null}
            <col className="col-no" />
            {showChapter ? <col className="col-chapter" /> : null}
            {showScene ? <col className="col-scene" /> : null}
            {showStatus ? <col className="col-status" /> : null}
            {showSpeaker ? <col className="col-person" /> : null}
            {showListener ? <col className="col-person" /> : null}
            {includeRelation ? <col className="col-relation" /> : null}
            {showTags ? <col className="col-tags" /> : null}
            <col className="col-source" />
            {showTranslation ? <col className="col-translation" /> : null}
            {showFormat ? <col className="col-format" /> : null}
          </colgroup>
          <thead>
            <tr>
              {enableSelection ? (
                <th className="select-cell">
                  <input
                    aria-label={t("segments.table.selectAll")}
                    checked={visibleRowsSelected}
                    disabled={selectionDisabled || selectableRows.length === 0}
                    onChange={() => onToggleAllVisibleRows?.()}
                    type="checkbox"
                  />
                </th>
              ) : null}
              <th>{t("segments.table.no")}</th>
              {showChapter ? <th>{t("segments.table.chapter")}</th> : null}
              {showScene ? <th>{t("segments.table.scene")}</th> : null}
              {showStatus ? <th>{t("segments.table.status")}</th> : null}
              {showSpeaker ? <th>{t("segments.table.speaker")}</th> : null}
              {showListener ? <th>{t("segments.table.listener")}</th> : null}
              {includeRelation ? <th>{t("segments.table.relation")}</th> : null}
              {showTags ? <th>{t("segments.table.tags")}</th> : null}
              <th className="source-cell">{t("segments.table.source")}</th>
              {showTranslation ? <th className="translation-cell">{t("segments.table.translation")}</th> : null}
              {showFormat ? <th>{t("segments.table.format")}</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const sceneLabel = formatSegmentSceneLabel(row, { selectionRange: t("segments.context.selectionRange") });
              const isActive = activeRowKey ? activeRowKey === segmentRowKey(row) : (selectedNo ?? rows[0]?.no) === row.no;
              const isMultiSelected = Boolean(row.segmentId && selectedSegmentIds?.has(row.segmentId));
              const formatTags = visibleFormatTags(row);
              const className = [isActive ? "selected" : "", isMultiSelected ? "multi-selected" : ""]
                .filter(Boolean)
                .join(" ");

              return (
                <tr
                  className={className}
                  key={segmentRowKey(row)}
                  onClick={() => onSelectRow?.(row)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectRow?.(row);
                    }
                  }}
                  role={onSelectRow ? "button" : undefined}
                  tabIndex={onSelectRow ? 0 : undefined}
                >
                  {enableSelection ? (
                    <td className="select-cell">
                      <input
                        aria-label={t("segments.table.selectRow", { row: row.no })}
                        checked={isMultiSelected}
                        disabled={selectionDisabled || !row.segmentId}
                        onChange={() => undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleRowSelection?.(row, { shiftKey: event.shiftKey });
                        }}
                        onKeyDown={(event) => {
                          event.stopPropagation();

                          if (event.key === " " || event.key === "Enter") {
                            event.preventDefault();
                            onToggleRowSelection?.(row, { shiftKey: event.shiftKey });
                          }
                        }}
                        type="checkbox"
                      />
                    </td>
                  ) : null}
                  <td>{row.no}</td>
                  {showChapter ? (
                    <td title={row.chapter}>
                      <span className="context-label-preview">{row.chapter}</span>
                    </td>
                  ) : null}
                  {showScene ? (
                    <td title={sceneLabel}>
                      <span className="context-label-preview">{sceneLabel}</span>
                    </td>
                  ) : null}
                  {showStatus ? (
                    <td>
                      {row.translationStatus ? (
                        <TranslationStatusBadge status={row.translationStatus} />
                      ) : (
                        <StatusBadge status={row.status} />
                      )}
                    </td>
                  ) : null}
                  {showSpeaker ? <td>{sourceCharacterName(row.speaker)}</td> : null}
                  {showListener ? <td>{sourceCharacterName(row.listener)}</td> : null}
                  {includeRelation ? <td>{row.relation}</td> : null}
                  {showTags ? (
                    <td>
                      <TagChips tags={visibleSemanticTags(row.tags)} />
                    </td>
                  ) : null}
                  <td title={row.source}>
                    <span className="text-preview">{row.source}</span>
                  </td>
                  {showTranslation ? (
                    <td title={row.previewTranslation ?? row.translation}>
                      {row.previewTranslation ? (
                        <span className="table-preview-translation">
                          <span className="text-preview">{row.previewTranslation}</span>
                          <span
                            className={`inline-preview-label ${
                              row.previewTranslationStatus === "failed" ? "inline-preview-failed" : ""
                            }`}
                          >
                            {row.previewTranslationStatus === "failed" ? t("segments.table.saveFailed") : t("segments.table.unsaved")}
                          </span>
                        </span>
                      ) : (
                        <span className="text-preview">{row.translation}</span>
                      )}
                    </td>
                  ) : null}
                  {showFormat ? (
                    <td>
                      <TagChips tags={formatTags} />
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function sourceCharacterName(label: string): string {
  return label.split(" -> ")[0]?.split(" → ")[0]?.trim() || label;
}

export function visibleSemanticTags(tags: string[]): string[] {
  return tags.filter((tag) => !isFormatTag(tag));
}

export function visibleFormatTags(row: SegmentRow): string[] {
  const formats = new Set<string>();
  const sourceFormat = row.sourceFormat?.trim();

  if (sourceFormat && isFormatTag(sourceFormat)) {
    formats.add(normalizeFormatTag(sourceFormat));
  }

  for (const tag of row.tags) {
    if (isFormatTag(tag)) {
      formats.add(normalizeFormatTag(tag));
    }
  }

  return [...formats];
}

export function isFormatTag(value: string): boolean {
  return knownFormatTags.has(normalizeFormatTag(value));
}

export function normalizeFormatTag(value: string): string {
  return value.trim().toLowerCase();
}

const knownFormatTags = new Set(["txt", "markdown", "csv", "tsv", "po", "xliff_1_2", "xliff_2_0", "tbx", "tmx"]);

const translationStatusClasses: Record<CoreTranslationStatus, string> = {
  untranslated: "status-unset",
  machine_translated: "status-ai",
  needs_review: "status-review",
  reviewed: "status-confirmed",
  manual_fixed: "status-translated",
  error: "status-issue"
};

function TranslationStatusBadge({ status }: { status: CoreTranslationStatus }) {
  const { t } = useI18n();
  return (
    <span className={`status-badge ${translationStatusClasses[status]}`}>
      {translationStatusLabel(t, status)}
    </span>
  );
}

function translationStatusLabel(t: ReturnType<typeof useI18n>["t"], status: CoreTranslationStatus): string {
  const labels: Record<CoreTranslationStatus, Parameters<typeof t>[0]> = {
    untranslated: "segments.status.untranslated",
    machine_translated: "segments.status.machineTranslated",
    needs_review: "segments.status.needsReview",
    reviewed: "segments.status.reviewed",
    manual_fixed: "segments.status.manualFixed",
    error: "segments.status.error"
  };

  return t(labels[status]);
}

import type { SegmentDataSource, SegmentRow } from "../types/ui";
import { useI18n, type I18nKey } from "../i18n";
import { formatSegmentSceneLabel } from "../lib/segmentRows";

type ContextSummaryPanelProps = {
  dataSource: SegmentDataSource;
  selectedRow?: SegmentRow;
};

export function ContextSummaryPanel({ dataSource, selectedRow }: ContextSummaryPanelProps) {
  const { t } = useI18n();
  const isCore = dataSource === "core";
  const currentRange = rangeLabel(t, dataSource, selectedRow);
  const effectiveContext = contextLabel(t, dataSource, selectedRow);

  return (
    <div className="context-strip">
      <div>
        <strong>{t("segments.contextSummary.currentRange")}:</strong> {currentRange}
      </div>
      <div>
        <strong>{t("segments.contextSummary.context")}:</strong> {effectiveContext}
      </div>
      {isCore ? null : <div className="muted small">{t("segments.contextSummary.sampleMode")}</div>}
    </div>
  );
}

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

function rangeLabel(t: TranslateFn, dataSource: SegmentDataSource, row?: SegmentRow): string {
  if (dataSource === "core") {
    if (!row) {
      return t("segments.contextSummary.notLoadedUnset");
    }

    return t("segments.contextSummary.unsetPair", {
      scene: formatSegmentSceneLabel(row, { selectionRange: t("segments.context.selectionRange") }) || t("segments.filter.unset")
    });
  }

  if (!row) {
    return t("segments.contextSummary.sampleUnset");
  }

  return t("segments.contextSummary.sampleRange", { chapter: row.chapter, scene: row.scene });
}

function contextLabel(t: TranslateFn, dataSource: SegmentDataSource, row?: SegmentRow): string {
  if (dataSource === "core") {
    return row ? t("segments.contextSummary.coreContextHelp") : t("segments.filter.unset");
  }

  return t("segments.contextSummary.sampleContext");
}

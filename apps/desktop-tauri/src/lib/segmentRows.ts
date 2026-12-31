import type { CoreSegmentDto } from "../api/coreClient";
import type { SegmentRow, WorkStatus } from "../types/ui";

export function coreSegmentToRow(segment: CoreSegmentDto, index: number, fallbackNo?: number): SegmentRow {
  return {
    uiRowId: segment.id,
    no: segment.displayOrder > 0 ? segment.displayOrder : fallbackNo ?? index + 1,
    segmentId: segment.id,
    segmentType: segment.segmentType,
    speakerId: segment.speakerId,
    listenerId: segment.listenerId,
    mappingStatus: segment.mappingStatus,
    translationStatus: segment.translationStatus,
    inputRevision: segment.inputRevision,
    translationRevision: segment.translationRevision,
    chapter: segment.chapterContextName ?? "-",
    scene: segment.sceneContextName ?? "-",
    chapterContextId: segment.chapterContextId,
    chapterContextStatus: segment.chapterContextStatus,
    sceneContextId: segment.sceneContextId,
    sceneContextStatus: segment.sceneContextStatus,
    sceneContextScopeType: segment.sceneContextScopeType,
    importSource: segment.sourceRef.fileName ?? "-",
    sourceFormat: segment.sourceRef.format,
    status: coreStatusToWorkStatus(segment.mappingStatus, segment.translationStatus),
    speaker: segment.speakerId ?? "-",
    listener: segment.listenerId ?? "-",
    relation: "-",
    tags: [segment.segmentType, segment.sourceRef.format ?? "txt"].filter(Boolean),
    source: segment.sourceText,
    importedSource: segment.importedSourceText,
    correctedSource: segment.correctedSourceText,
    effectiveSource: segment.effectiveSourceText,
    hasSourceCorrection: segment.hasSourceCorrection,
    sourceCorrectionStatus: segment.sourceCorrectionStatus,
    sourceCorrectedAt: segment.sourceCorrectedAt,
    translation: segment.translatedText ?? "-",
    issue: "-"
  };
}

export function segmentRowKey(row: SegmentRow): string {
  return row.uiRowId ?? row.segmentId ?? `mock:${row.no}`;
}

export function formatSegmentSceneLabel(row: SegmentRow, labels: { selectionRange: string }): string {
  const scene = row.scene || "-";

  if (row.sceneContextScopeType === "selection" && scene !== "-") {
    return `${labels.selectionRange}: ${scene}`;
  }

  return scene;
}

export function coreStatusToWorkStatus(
  mappingStatus: CoreSegmentDto["mappingStatus"],
  translationStatus: CoreSegmentDto["translationStatus"]
): WorkStatus {
  if (translationStatus === "error") {
    return "issue";
  }

  if (
    translationStatus === "machine_translated" ||
    translationStatus === "reviewed" ||
    translationStatus === "manual_fixed"
  ) {
    return "translated";
  }

  if (translationStatus === "needs_review") {
    return "review";
  }

  if (mappingStatus === "ai_suggested") {
    return "ai";
  }

  if (mappingStatus === "needs_review") {
    return "review";
  }

  if (mappingStatus === "confirmed" || mappingStatus === "manual_fixed") {
    return "confirmed";
  }

  return "unset";
}

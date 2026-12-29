export type DisplayIdLabels = {
  unset: string;
  savedId: string;
  manualId: string;
  noText: string;
};

const defaultDisplayIdLabels: DisplayIdLabels = {
  unset: "未設定",
  savedId: "保存ID",
  manualId: "手入力ID",
  noText: "本文なし"
};

export function formatShortId(id: string | null | undefined, labels: DisplayIdLabels = defaultDisplayIdLabels): string {
  if (!id) {
    return labels.unset;
  }

  if (id.length <= 16) {
    return id;
  }

  return `${id.slice(0, 8)}...${id.slice(-5)}`;
}

export function formatSavedId(id: string | null | undefined, labels: DisplayIdLabels = defaultDisplayIdLabels): string {
  return `${labels.savedId}: ${formatShortId(id, labels)}`;
}

export function formatManualId(id: string | null | undefined, labels: DisplayIdLabels = defaultDisplayIdLabels): string {
  return id ? `${labels.manualId}: ${formatShortId(id, labels)}` : labels.unset;
}

export function formatSourcePreview(
  sourceText: string | null | undefined,
  maxLength = 28,
  labels: DisplayIdLabels = defaultDisplayIdLabels
): string {
  const compact = (sourceText ?? "").replace(/\s+/g, " ").trim();

  if (!compact) {
    return labels.noText;
  }

  if (compact.length <= maxLength) {
    return compact;
  }

  return `${compact.slice(0, maxLength)}...`;
}

export function formatSegmentLabel(
  segment: { sourceText?: string | null; sourceOrderIndex?: number | null } | null | undefined,
  fallbackIndex?: number,
  labels: DisplayIdLabels = defaultDisplayIdLabels
): string {
  if (!segment) {
    return fallbackIndex === undefined ? "Segment" : `#${fallbackIndex + 1}`;
  }

  const index = typeof segment.sourceOrderIndex === "number" ? segment.sourceOrderIndex : fallbackIndex;
  const prefix = typeof index === "number" ? `#${index + 1}` : "Segment";
  return `${prefix} ${formatSourcePreview(segment.sourceText, 28, labels)}`;
}

export function formatCharacterLabel(
  characterId: string | null | undefined,
  displayName: string | null | undefined,
  labels: DisplayIdLabels = defaultDisplayIdLabels
): string {
  if (displayName?.trim()) {
    return displayName;
  }

  return characterId ? formatManualId(characterId, labels) : labels.unset;
}

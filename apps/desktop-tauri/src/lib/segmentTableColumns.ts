import {
  REQUIRED_SEGMENT_TABLE_COLUMN_KEYS,
  SEGMENT_TABLE_COLUMN_KEYS,
  type SegmentTableColumnKey,
  type SegmentTablePreferences
} from "../types/ui";

export { REQUIRED_SEGMENT_TABLE_COLUMN_KEYS, SEGMENT_TABLE_COLUMN_KEYS };
export type { SegmentTableColumnKey };

export const DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS: SegmentTableColumnKey[] = [...SEGMENT_TABLE_COLUMN_KEYS];
export const SEGMENT_PAGE_SIZES = [100, 200, 500] as const;
export const DEFAULT_SEGMENT_PAGE_SIZE = 100;

export function normalizeSegmentPageSize(value: unknown): SegmentTablePreferences["pageSize"] {
  return value === 200 || value === 500 ? value : DEFAULT_SEGMENT_PAGE_SIZE;
}

const segmentTableColumnKeySet = new Set<string>(SEGMENT_TABLE_COLUMN_KEYS);
const requiredSegmentTableColumnKeySet = new Set<SegmentTableColumnKey>(REQUIRED_SEGMENT_TABLE_COLUMN_KEYS);

export const DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMNS: Record<SegmentTableColumnKey, boolean> =
  segmentTableVisibleColumnMapFromKeys(DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS);

export function createDefaultSegmentTablePreferences(): SegmentTablePreferences {
  return {
    visibleColumns: [...DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS],
    pageSize: DEFAULT_SEGMENT_PAGE_SIZE
  };
}

export function normalizeSegmentTablePreferences(settings: unknown): SegmentTablePreferences {
  if (!settings || typeof settings !== "object") {
    return createDefaultSegmentTablePreferences();
  }

  const candidate = settings as Partial<SegmentTablePreferences>;

  return {
    visibleColumns: normalizeSegmentTableVisibleColumnKeys(candidate.visibleColumns),
    pageSize: normalizeSegmentPageSize(candidate.pageSize)
  };
}

export function normalizeSegmentTableVisibleColumnKeys(value: unknown): SegmentTableColumnKey[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS];
  }

  const visible = new Set<SegmentTableColumnKey>();
  let hasValidSavedKey = false;

  for (const item of value) {
    if (isSegmentTableColumnKey(item)) {
      visible.add(item);
      hasValidSavedKey = true;
    }
  }

  if (!hasValidSavedKey) {
    return [...DEFAULT_SEGMENT_TABLE_VISIBLE_COLUMN_KEYS];
  }

  for (const requiredKey of REQUIRED_SEGMENT_TABLE_COLUMN_KEYS) {
    visible.add(requiredKey);
  }

  return SEGMENT_TABLE_COLUMN_KEYS.filter((key) => visible.has(key));
}

export function segmentTableVisibleColumnMapFromKeys(
  keys: readonly SegmentTableColumnKey[]
): Record<SegmentTableColumnKey, boolean> {
  const visible = new Set(normalizeSegmentTableVisibleColumnKeys([...keys]));
  return Object.fromEntries(SEGMENT_TABLE_COLUMN_KEYS.map((key) => [key, visible.has(key)])) as Record<
    SegmentTableColumnKey,
    boolean
  >;
}

export function segmentTableVisibleColumnKeysFromMap(
  columns: Partial<Record<SegmentTableColumnKey, boolean>>
): SegmentTableColumnKey[] {
  const keys = SEGMENT_TABLE_COLUMN_KEYS.filter((key) => Boolean(columns[key]));
  return normalizeSegmentTableVisibleColumnKeys(keys);
}

export function isRequiredSegmentTableColumn(column: SegmentTableColumnKey): boolean {
  return requiredSegmentTableColumnKeySet.has(column);
}

function isSegmentTableColumnKey(value: unknown): value is SegmentTableColumnKey {
  return typeof value === "string" && segmentTableColumnKeySet.has(value);
}

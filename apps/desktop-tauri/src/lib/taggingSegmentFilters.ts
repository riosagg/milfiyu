import type {
  CoreCharacterDto,
  CoreSegmentListFilters,
  CoreSegmentSourceFormat,
  CoreSegmentType,
  CoreTranslationStatus,
  CoreWorkContextDto
} from "../api/coreClient";
import type { I18nKey } from "../i18n";

export const TAGGING_FILTER_ALL = "all";
export const TAGGING_FILTER_UNSET = "__unset";

export type TaggingValueFilter = typeof TAGGING_FILTER_ALL | typeof TAGGING_FILTER_UNSET | `value:${string}`;
export type TaggingStatusFilter = typeof TAGGING_FILTER_ALL | CoreTranslationStatus;
export type TaggingTypeFilter = typeof TAGGING_FILTER_ALL | CoreSegmentType;
export type TaggingFormatFilter = typeof TAGGING_FILTER_ALL | CoreSegmentSourceFormat;
export type TaggingAssignmentField = "speakerId" | "listenerId";

export type TaggingSegmentFilterState = {
  assignment: TaggingValueFilter;
  chapter: TaggingValueFilter;
  format: TaggingFormatFilter;
  scene: TaggingValueFilter;
  search: string;
  status: TaggingStatusFilter;
  type: TaggingTypeFilter;
};

export type TaggingFilterOption = {
  value: TaggingValueFilter;
  label: string;
};

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

export const TAGGING_DEFAULT_FILTERS: TaggingSegmentFilterState = {
  assignment: TAGGING_FILTER_ALL,
  chapter: TAGGING_FILTER_ALL,
  format: TAGGING_FILTER_ALL,
  scene: TAGGING_FILTER_ALL,
  search: "",
  status: TAGGING_FILTER_ALL,
  type: TAGGING_FILTER_ALL
};

export const TAGGING_SEGMENT_TYPE_OPTIONS: CoreSegmentType[] = ["unknown", "dialogue", "narration", "choice", "system"];
export const TAGGING_FORMAT_OPTIONS: CoreSegmentSourceFormat[] = [
  "txt",
  "markdown",
  "csv",
  "tsv",
  "po",
  "xliff_1_2",
  "xliff_2_0",
  "tbx",
  "tmx"
];

export function buildTaggingCoreSegmentFilters(
  state: TaggingSegmentFilterState,
  assignmentField: TaggingAssignmentField
): CoreSegmentListFilters | undefined {
  const filters: CoreSegmentListFilters = {};

  if (state.status !== TAGGING_FILTER_ALL) {
    filters.translationStatus = state.status;
  }

  if (state.type !== TAGGING_FILTER_ALL) {
    filters.segmentType = state.type;
  }

  if (state.assignment === TAGGING_FILTER_UNSET) {
    if (assignmentField === "speakerId") {
      filters.speakerUnset = true;
    } else {
      filters.listenerUnset = true;
    }
  } else {
    const assignmentId = rawTaggingFilterValue(state.assignment);
    if (assignmentId) {
      if (assignmentField === "speakerId") {
        filters.speakerId = assignmentId;
      } else {
        filters.listenerId = assignmentId;
      }
    }
  }

  if (state.chapter === TAGGING_FILTER_UNSET) {
    filters.chapterUnset = true;
  } else {
    const chapterContextId = rawTaggingFilterValue(state.chapter);
    if (chapterContextId) {
      filters.chapterContextId = chapterContextId;
    }
  }

  if (state.scene === TAGGING_FILTER_UNSET) {
    filters.sceneUnset = true;
  } else {
    const sceneContextId = rawTaggingFilterValue(state.scene);
    if (sceneContextId) {
      filters.sceneContextId = sceneContextId;
    }
  }

  if (state.format !== TAGGING_FILTER_ALL) {
    filters.sourceFormat = state.format;
  }

  const textSearch = state.search.trim();
  if (textSearch) {
    filters.textSearch = textSearch;
  }

  return Object.keys(filters).length ? filters : undefined;
}

export function buildCharacterTaggingFilterOptions(t: TranslateFn, characters: CoreCharacterDto[]): TaggingFilterOption[] {
  return [
    { value: TAGGING_FILTER_ALL, label: t("segments.filter.all") },
    { value: TAGGING_FILTER_UNSET, label: t("segments.filter.unset") },
    ...characters.map((character) => ({
      value: taggingFilterValueFor(character.id),
      label: character.displayName
    }))
  ];
}

export function buildWorkContextTaggingFilterOptions(
  t: TranslateFn,
  workContexts: CoreWorkContextDto[],
  scopeTypes: Array<CoreWorkContextDto["scopeType"]>
): TaggingFilterOption[] {
  const scopeTypeSet = new Set(scopeTypes);
  const options = workContexts
    .filter((context) =>
      scopeTypeSet.has(context.scopeType) &&
      (context.status === "confirmed" || context.status === "manual_fixed") &&
      Boolean(context.startSegmentId) &&
      Boolean(context.endSegmentId)
    )
    .map((context) => ({
      value: taggingFilterValueFor(context.id),
      label: context.name
    }));

  return [
    { value: TAGGING_FILTER_ALL, label: t("segments.filter.all") },
    { value: TAGGING_FILTER_UNSET, label: t("segments.filter.unset") },
    ...options
  ];
}

export function validTaggingFilterValue(current: TaggingValueFilter, options: TaggingFilterOption[]): TaggingValueFilter {
  return options.some((option) => option.value === current) ? current : TAGGING_FILTER_ALL;
}

export function activeTaggingFilterSummary(
  t: TranslateFn,
  filters: Array<{ labelKey: I18nKey; value: string; options?: TaggingFilterOption[]; label?: string }>
): string {
  return filters
    .filter((filter) => filter.value !== TAGGING_FILTER_ALL)
    .map((filter) => {
      const label = filter.label ?? filter.options?.find((option) => option.value === filter.value)?.label ?? String(filter.value);
      return `${t(filter.labelKey)}: ${label}`;
    })
    .join(" / ");
}

export function segmentTypeFilterLabel(t: TranslateFn, segmentType: CoreSegmentType): string {
  const keys: Record<CoreSegmentType, I18nKey> = {
    unknown: "segments.type.unknown",
    dialogue: "segments.type.dialogue",
    narration: "segments.type.narration",
    choice: "segments.type.choice",
    system: "segments.type.system"
  };
  return t(keys[segmentType]);
}

export function translationStatusFilterLabel(t: TranslateFn, status: CoreTranslationStatus): string {
  const keys: Record<CoreTranslationStatus, I18nKey> = {
    untranslated: "segments.status.untranslated",
    machine_translated: "segments.status.machineTranslated",
    needs_review: "segments.status.needsReview",
    reviewed: "segments.status.reviewed",
    manual_fixed: "segments.status.manualFixed",
    error: "segments.status.error"
  };
  return t(keys[status]);
}

export function taggingFilterValueFor(value: string): TaggingValueFilter {
  return `value:${value}` as TaggingValueFilter;
}

function rawTaggingFilterValue(filter: TaggingValueFilter): string | null {
  return filter.startsWith("value:") ? filter.slice("value:".length) : null;
}

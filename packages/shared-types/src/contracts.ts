// MVP contract placeholders shared by future UI/Core clients.
// These are neutral DTOs only. They are not storage models, provider SDK models,
// prompt builder models, or final implementation contracts.

export type Id = string;
export type IsoDateTime = string;

export type SourcePlatform = "txt" | "csv" | "tsv" | "json" | "renpy" | "rpg_maker" | "xliff" | "po";

export type SourceRef = {
  platform: SourcePlatform;
  filePath?: string;
  lineNumber?: number;
  rowNumber?: number;
  jsonPath?: string;
  externalId?: string;
  sourceTextHash?: string;
};

export type MappingStatus =
  | "raw_imported"
  | "auto_detected"
  | "ai_suggested"
  | "needs_review"
  | "user_confirmed"
  | "confirmed"
  | "manual_fixed";

export type WorkStatus = "unset" | "ai_suggested" | "confirmed" | "needs_review" | "translated" | "has_issue";

export type ProjectSummary = {
  id: Id;
  name: string;
  sourceLanguage: string;
  targetLanguage: string;
  segmentCount: number;
  translatedCount: number;
  issueCount: number;
  speakerConfirmedPercent: number;
};

export type SegmentDto = {
  id: Id;
  stableKey: string;
  sourceText: string;
  translatedText?: string;
  type: "dialogue" | "narration" | "choice" | "system" | "unknown";
  speakerId?: Id | null;
  speakerName?: string;
  listenerId?: Id | null;
  listenerName?: string;
  tags: Array<{ namespace: string; slug: string; displayName: string }>;
  mappingStatus: MappingStatus;
  workStatus: WorkStatus;
  sourceRef: SourceRef;
  issueCount: number;
};

export type SegmentUpdateRequest = {
  speakerId?: Id | null;
  listenerId?: Id | null;
  tagIds?: Id[];
  mappingStatus?: MappingStatus;
  translatedText?: string;
};

export type CharacterDto = {
  id: Id;
  displayName: string;
  aliases: string[];
  role?: string;
  personality?: string;
  firstPerson?: string;
  secondPerson?: string;
  speechStyle?: string;
  doRules?: string;
  dontRules?: string;
  status: MappingStatus;
};

export type RelationRuleDto = {
  id: Id;
  speakerId: Id;
  listenerId: Id;
  displayName: string;
  relationshipStage?: string;
  addressingRule?: string;
  toneShift?: string;
  translationRule?: string;
  tags: string[];
  status: MappingStatus;
};

export type GlossaryTermDto = {
  id: Id;
  sourceTerm: string;
  targetTerm: string;
  rule: "must_use" | "preferred" | "forbidden";
  aliases: string[];
  forbiddenTranslations: string[];
  tags: string[];
  notes?: string;
  spoilerSensitive?: boolean;
  status: MappingStatus;
};

export type ContextScopeDto = {
  id: Id;
  type: "global" | "chapter" | "scene" | "range";
  name: string;
  segmentRange?: { startSegmentId: Id; endSegmentId: Id };
  parentScopeId?: Id;
  inheritanceStatus: "inherited" | "override" | "copied_from_previous" | "needs_review" | "confirmed";
  tone?: string;
  narrationChange?: string;
  characterChangeNotes?: string;
  relationChangeNotes?: string;
  glossaryNotes?: string;
  translationWarnings?: string;
  status: MappingStatus;
};

export type EffectiveContextPreviewDto = {
  scopeSummary: string[];
  characterSummary: string[];
  relationSummary: string[];
  glossaryHits: Array<{ sourceTerm: string; targetTerm: string; rule: string }>;
  warningNotes: string[];
};

export type TranslationBatchDto = {
  id: Id;
  segmentIds: Id[];
  mode: "fast" | "standard" | "high_precision" | "single" | "manual";
  contextBeforeCount: number;
  contextAfterCount: number;
  status: "draft" | "queued" | "running" | "translated" | "has_issue" | "cancelled";
};

export type TranslationRunDto = {
  id: Id;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  batchStatuses: Array<{ batchId: Id; status: TranslationBatchDto["status"]; issueCount: number }>;
  translatedSegmentCount: number;
  issueCount: number;
};

export type ReviewRowDto = {
  segmentId: Id;
  sourceText: string;
  translatedText?: string;
  speakerName?: string;
  listenerName?: string;
  status: WorkStatus;
  issueSummary?: string;
  effectiveContextSummary: string[];
  workNoteSummary?: string;
};

export type WorkNoteDto = {
  id: Id;
  segmentId: Id;
  body: string;
  authorLabel?: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  humanOnly: true;
};

export type QualityIssueDto = {
  id: Id;
  projectId: Id;
  segmentId?: Id;
  batchId?: Id;
  type:
    | "json_parse_error"
    | "segment_id_missing"
    | "empty_translation"
    | "glossary_violation"
    | "pronoun_inconsistency"
    | "character_voice_drift"
    | "unexpected_translation";
  severity: "info" | "warning" | "error";
  message: string;
  status: "open" | "resolved" | "ignored";
  createdAt: IsoDateTime;
};

export type ApiProfileDto = {
  id: Id;
  label: string;
  provider: "openai_compatible" | "lm_studio" | "ollama" | "openrouter" | "mock";
  endpoint: string;
  model?: string;
  temperature?: number;
  hasApiKey: boolean;
  maskedApiKey?: string;
};

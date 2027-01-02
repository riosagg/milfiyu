import { logDiagnostic, safeUrlHostPort, warnDiagnostic } from "../lib/safeDiagnostics";
import { isTauriRuntime, readTauriCoreConnection } from "../tauriCore";
import { isTranslationQaReport, optionalExecutionQa, optionalRunExecutionQa, matchesQaSelection, omitUnverifiableLegacyQa, isQaCheckers, type CoreQaConfiguration, type CoreQaChecker, type CoreQaReport, type CoreQaRules, type CoreCurrentQaRequest } from "./translationQa";
import { isProjectQaStart, isProjectQaStep, type ProjectQaPosition } from "./translationQa";
export type { CoreQaReport, CoreQaRules, CoreCurrentQaRequest, CoreQaConfiguration, CoreQaChecker } from "./translationQa";

export type CoreClientConfig = {
  baseUrl: string;
  token: string;
};

export type CoreHealthResponse = {
  status: "ok";
  version: string;
  mode: string;
};

export type CoreProjectDto = {
  projectId: string;
  displayName: string;
  projectPath: string;
  sourceLanguage: string;
  targetLanguage: string;
  createdAt: string;
  updatedAt: string;
};

export type CoreProjectCreateRequest = {
  mode?: "newFolder" | "existingEmpty";
  displayName: string;
  projectPath: string;
  sourceLanguage: string;
  targetLanguage: string;
};

export type CoreProjectOpenRequest = {
  projectPath: string;
};

export type CoreProjectResponse = {
  project: CoreProjectDto;
};

export type CoreDashboardSummaryRequest = {
  projectPath: string;
};

export type CoreDashboardSummaryResponse = {
  segmentCount: number;
  translationStatusCounts: Record<CoreTranslationStatus, number>;
  characterCount: number;
  relationCount: number;
  glossaryCount: number;
  workContextCount: number;
  importCount: number;
  latestImportName: string | null;
  latestImportSegments: number | null;
  trace: {
    providerCalled: false;
    persisted: false;
  };
};

export type CoreLastProjectResponse = {
  lastProjectPath: string | null;
  updatedAt: string | null;
};

export type CoreLastProjectSetRequest = {
  projectPath: string;
};

export type CoreSourceRef = {
  format?: string;
  fileName?: string;
  filePath?: string;
  lineNumber?: number;
  sourceTextHash?: string;
  [key: string]: unknown;
};

export type CoreSegmentType = "unknown" | "dialogue" | "narration" | "choice" | "system";

export type CoreMappingStatus =
  | "raw_imported"
  | "auto_detected"
  | "ai_suggested"
  | "needs_review"
  | "confirmed"
  | "manual_fixed";

export type CoreCharacterStatus = "raw_imported" | "ai_suggested" | "needs_review" | "confirmed" | "manual_fixed";

export type CoreGlossaryStatus = "raw_imported" | "needs_review" | "confirmed" | "manual_fixed";

export type CoreRelationStatus = "raw_imported" | "needs_review" | "confirmed" | "manual_fixed";

export type CoreWorkContextScopeType = "project" | "chapter" | "scene" | "selection";

export type CoreWorkContextStatus = "raw_imported" | "needs_review" | "confirmed" | "manual_fixed";

export type CoreTranslationStatus =
  | "untranslated"
  | "machine_translated"
  | "needs_review"
  | "reviewed"
  | "manual_fixed"
  | "error";

const translationStatusKeys: CoreTranslationStatus[] = [
  "untranslated",
  "machine_translated",
  "needs_review",
  "reviewed",
  "manual_fixed",
  "error"
];

export type CoreCharacterDto = {
  id: string;
  projectId: string;
  displayName: string;
  targetName: string | null;
  aliases: string[];
  role: string | null;
  profile: string | null;
  speechStyle: string | null;
  firstPerson: string | null;
  secondPerson: string | null;
  status: CoreCharacterStatus;
  createdAt: string;
  updatedAt: string;
};

export type CoreSegmentDto = {
  inputRevision?: number;
  translationRevision?: number;
  id: string;
  projectId: string;
  importJobId: string | null;
  stableKey: string;
  importOrder: number;
  displayOrder: number;
  sourceText: string;
  importedSourceText: string;
  correctedSourceText: string | null;
  effectiveSourceText: string;
  hasSourceCorrection: boolean;
  sourceCorrectionStatus: "none" | "corrected";
  sourceCorrectedAt: string | null;
  translatedText: string | null;
  sourceLanguage: string;
  targetLanguage: string;
  segmentType: CoreSegmentType;
  speakerId: string | null;
  listenerId: string | null;
  mappingStatus: CoreMappingStatus;
  translationStatus: CoreTranslationStatus;
  sourceRef: CoreSourceRef;
  chapterContextId: string | null;
  chapterContextName: string | null;
  chapterContextStatus: CoreWorkContextStatus | null;
  sceneContextId: string | null;
  sceneContextName: string | null;
  sceneContextStatus: CoreWorkContextStatus | null;
  sceneContextScopeType: CoreWorkContextScopeType | null;
  createdAt: string;
  updatedAt: string;
};

export type CoreSegmentListRequest = {
  projectPath: string;
  limit?: number;
  offset?: number;
  filters?: CoreSegmentListFilters;
};

export type CoreSegmentSourceFormat = "txt" | "markdown" | "csv" | "tsv" | "po" | "xliff_1_2" | "xliff_2_0" | "tbx" | "tmx";

export type CoreSegmentListFilters = {
  translationStatus?: CoreTranslationStatus;
  segmentType?: CoreSegmentType;
  speakerId?: string;
  speakerUnset?: boolean;
  listenerId?: string;
  listenerUnset?: boolean;
  sourceFormat?: CoreSegmentSourceFormat;
  textSearch?: string;
  chapterContextId?: string;
  chapterUnset?: boolean;
  sceneContextId?: string;
  sceneUnset?: boolean;
};

export type CoreSegmentListResponse = {
  segments: CoreSegmentDto[];
  total: number;
  projectTotal: number;
  limit: number;
  offset: number;
};

export type CoreSegmentReorderRequest = {
  projectPath: string;
  segmentIds: string[];
  action: "move_up" | "move_down";
};

export type CoreSegmentReorderResponse = {
  segments: CoreSegmentDto[];
  total: number;
  order: "display_order";
};

export type CoreSegmentUpdateRequest = {
  expectedInputRevision: number;
  expectedRevision: number;
  correctedSourceText?: string | null;
  translatedText?: string | null;
  translationStatus?: CoreTranslationStatus;
  projectPath: string;
  segmentId: string;
  segmentType?: CoreSegmentType;
  speakerId?: string | null;
  listenerId?: string | null;
  mappingStatus?: CoreMappingStatus;
};

export type CoreSegmentUpdateResponse = {
  segment: CoreSegmentDto;
};

export type CoreSegmentSourceCorrectionUpdateRequest = {
  projectPath: string;
  segmentId: string;
  correctedSourceText: string;
};

export type CoreSegmentSourceCorrectionClearRequest = {
  projectPath: string;
  segmentId: string;
};

export type CoreSegmentSourceCorrectionResponse = {
  segment: CoreSegmentDto;
};

export type CoreCharacterCreateRequest = {
  projectPath: string;
  displayName: string;
  targetName?: string | null;
  aliases?: string[];
  role?: string | null;
  profile?: string | null;
  speechStyle?: string | null;
  firstPerson?: string | null;
  secondPerson?: string | null;
  status: CoreCharacterStatus;
};

export type CoreCharacterListRequest = {
  projectPath: string;
};

export type CoreCharacterListResponse = {
  characters: CoreCharacterDto[];
  total: number;
};

export type CoreCharacterUpdateRequest = {
  projectPath: string;
  characterId: string;
  displayName?: string;
  targetName?: string | null;
  aliases?: string[];
  role?: string | null;
  profile?: string | null;
  speechStyle?: string | null;
  firstPerson?: string | null;
  secondPerson?: string | null;
  status?: CoreCharacterStatus;
};

export type CoreCharacterDeleteRequest = {
  projectPath: string;
  characterId: string;
};

export type CoreCharacterResponse = {
  character: CoreCharacterDto;
};

export type CoreCharacterDeleteResponse = {
  deletedCharacterId: string;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreGlossaryTermDto = {
  id: string;
  projectId: string;
  sourceTerm: string;
  targetTerm: string | null;
  category: string | null;
  note: string | null;
  status: CoreGlossaryStatus;
  createdAt: string;
  updatedAt: string;
};

export type CoreGlossaryCreateRequest = {
  projectPath: string;
  sourceTerm: string;
  targetTerm?: string | null;
  category?: string | null;
  note?: string | null;
  status: CoreGlossaryStatus;
};

export type CoreGlossaryListRequest = {
  projectPath: string;
};

export type CoreGlossaryListResponse = {
  glossary: CoreGlossaryTermDto[];
  total: number;
};

export type CoreGlossaryUpdateRequest = {
  projectPath: string;
  glossaryTermId: string;
  sourceTerm?: string;
  targetTerm?: string | null;
  category?: string | null;
  note?: string | null;
  status?: CoreGlossaryStatus;
};

export type CoreGlossaryDeleteRequest = {
  projectPath: string;
  glossaryTermId: string;
};

export type CoreGlossaryResponse = {
  glossaryTerm: CoreGlossaryTermDto;
};

export type CoreGlossaryDeleteResponse = {
  deletedGlossaryTermId: string;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreRelationDto = {
  id: string;
  projectId: string;
  speakerCharacterId: string;
  listenerCharacterId: string;
  relationLabel: string | null;
  addressing: string | null;
  toneNote: string | null;
  translationNote: string | null;
  status: CoreRelationStatus;
  createdAt: string;
  updatedAt: string;
};

export type CoreRelationCreateRequest = {
  projectPath: string;
  speakerCharacterId: string;
  listenerCharacterId: string;
  relationLabel?: string | null;
  addressing?: string | null;
  toneNote?: string | null;
  translationNote?: string | null;
  status: CoreRelationStatus;
};

export type CoreRelationListRequest = {
  projectPath: string;
};

export type CoreRelationListResponse = {
  relations: CoreRelationDto[];
  total: number;
};

export type CoreRelationUpdateRequest = {
  projectPath: string;
  relationId: string;
  speakerCharacterId?: string;
  listenerCharacterId?: string;
  relationLabel?: string | null;
  addressing?: string | null;
  toneNote?: string | null;
  translationNote?: string | null;
  status?: CoreRelationStatus;
};

export type CoreRelationDeleteRequest = {
  projectPath: string;
  relationId: string;
};

export type CoreRelationResponse = {
  relation: CoreRelationDto;
};

export type CoreRelationDeleteResponse = {
  deletedRelationId: string;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreWorkContextDto = {
  id: string;
  projectId: string;
  scopeType: CoreWorkContextScopeType;
  name: string;
  summary: string | null;
  toneNote: string | null;
  narrationNote: string | null;
  translationNote: string | null;
  status: CoreWorkContextStatus;
  startSegmentId: string | null;
  endSegmentId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CoreWorkContextCreateRequest = {
  projectPath: string;
  scopeType: CoreWorkContextScopeType;
  name: string;
  summary?: string | null;
  toneNote?: string | null;
  narrationNote?: string | null;
  translationNote?: string | null;
  status: CoreWorkContextStatus;
  startSegmentId?: string | null;
  endSegmentId?: string | null;
};

export type CoreWorkContextListRequest = {
  projectPath: string;
  scopeType?: CoreWorkContextScopeType;
};

export type CoreWorkContextListResponse = {
  workContexts: CoreWorkContextDto[];
  total: number;
};

export type CoreWorkContextUpdateRequest = {
  projectPath: string;
  workContextId: string;
  scopeType?: CoreWorkContextScopeType;
  name?: string;
  summary?: string | null;
  toneNote?: string | null;
  narrationNote?: string | null;
  translationNote?: string | null;
  status?: CoreWorkContextStatus;
  startSegmentId?: string | null;
  endSegmentId?: string | null;
};

export type CoreWorkContextDeleteRequest = {
  projectPath: string;
  workContextId: string;
};

export type CoreWorkContextResponse = {
  workContext: CoreWorkContextDto;
};

export type CoreWorkContextDeleteResponse = {
  deletedWorkContextId: string;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreTranslationDto = {
  inputRevision?: number;
  translationRevision?: number;
  segmentId: string;
  importOrder: number;
  displayOrder: number;
  sourceText: string;
  translatedText: string | null;
  translationStatus: CoreTranslationStatus;
  speakerId: string | null;
  listenerId: string | null;
  sourceRef: CoreSourceRef;
  updatedAt: string;
};

export type CoreTranslationListRequest = {
  projectPath: string;
  limit?: number;
  offset?: number;
  status?: CoreTranslationStatus;
};

export type CoreTranslationListResponse = {
  translations: CoreTranslationDto[];
  total: number;
};

export type CoreTranslationUpdateRequest = {
  resolveUnknownRunId?: string;
  expectedInputRevision: number;
  expectedRevision: number;
  projectPath: string;
  segmentId: string;
  translatedText?: string | null;
  translationStatus?: CoreTranslationStatus;
};

export type CoreTranslationResponse = {
  translation: CoreTranslationDto;
};

export type CoreExportFormat = "csv" | "tsv" | "markdown" | "po" | "xliff12" | "xliff20" | "tbx" | "tmx";

export type CoreExportReadiness = "reviewed_only" | "reviewed_and_machine";

export type CoreTabularExportPreset =
  | "milfiyu_standard"
  | "generic_localization"
  | "game_ui"
  | "visual_novel_dialogue"
  | "review_sheet"
  | "cat_review"
  | "tms_generic"
  | "xliff_like"
  | "po_gettext_like";

export type CoreCustomExportPresetBase = "standard" | "external_tool_metadata" | CoreTabularExportPreset;

export type CoreCustomExportPreset = {
  presetId: string;
  displayName: string;
  basePreset: CoreCustomExportPresetBase;
  formatFamily: "csv_tsv";
  columnNameOverrides: Record<string, string>;
  createdAt: string;
  updatedAt: string;
};

export type CoreExportPresetListRequest = {
  projectPath: string;
};

export type CoreExportPresetListResponse = {
  presets: CoreCustomExportPreset[];
  trace: {
    providerCalled: false;
    persisted: false;
  };
};

export type CoreExportPresetSaveRequest = {
  projectPath: string;
  presetId?: string;
  displayName: string;
  basePreset: CoreCustomExportPresetBase;
  columnNameOverrides: Record<string, string>;
};

export type CoreExportPresetSaveResponse = {
  preset: CoreCustomExportPreset;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreExportPresetDeleteRequest = {
  projectPath: string;
  presetId: string;
};

export type CoreExportPresetDeleteResponse = {
  deletedPresetId: string;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreExportWarning = {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
};

export type CoreExportPreviewRequest = {
  projectPath: string;
  format?: CoreExportFormat;
  readiness?: CoreExportReadiness;
  externalToolMode?: boolean;
  includeSourcePath?: boolean;
  tabularPreset?: CoreTabularExportPreset | null;
  columnNameOverrides?: Record<string, string>;
};

export type CoreExportSummary = {
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  format: CoreExportFormat;
  readiness: CoreExportReadiness;
  externalToolMode: boolean;
  tabularPreset?: CoreTabularExportPreset | null;
  totalSegments: number;
  exportableCount: number;
  skippedCount: number;
  skippedByStatus: Record<string, number>;
  warnings: CoreExportWarning[];
};

export type CoreExportPreviewResponse = CoreExportSummary & {
  trace: {
    willWriteFile: false;
    persisted: false;
  };
};

export type CoreExportWriteRequest = {
  projectPath: string;
  format?: CoreExportFormat;
  readiness?: CoreExportReadiness;
  externalToolMode?: boolean;
  includeSourcePath?: boolean;
  tabularPreset?: CoreTabularExportPreset | null;
  columnNameOverrides?: Record<string, string>;
};

export type CoreExportWriteResponse = CoreExportSummary & {
  outputPath: string;
  fileName: string;
  bytesWritten: number;
  exportedAt: string;
  trace: {
    wroteFile: true;
    outputDirectory: "exports";
  };
};

export type CoreTxtImportRequest = {
  projectPath: string;
  sourceFilePath: string;
  sourceFileName?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  skipEmptyLines?: boolean;
};

export type CoreTxtImportResponse = {
  importJob: {
    id: string;
    projectId: string;
    sourceFileName: string;
    format: "txt";
    status: string;
    totalSegments: number;
    createdAt: string;
    updatedAt: string;
  };
  segmentsCreated: number;
};

export type CoreMarkdownImportRequest = Omit<CoreTxtImportRequest, "skipEmptyLines">;

export type CoreMarkdownImportResponse = Omit<CoreTxtImportResponse, "importJob"> & {
  importJob: Omit<CoreTxtImportResponse["importJob"], "format"> & {
    format: "markdown";
  };
};

export type CorePoImportRequest = Omit<CoreTxtImportRequest, "skipEmptyLines">;

export type CorePoImportResponse = Omit<CoreTxtImportResponse, "importJob"> & {
  importJob: Omit<CoreTxtImportResponse["importJob"], "format"> & {
    format: "po";
  };
  skippedHeaderEntries: number;
  skippedObsoleteEntries: number;
  skippedPluralEntries: number;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreXliff12ImportRequest = Omit<CoreTxtImportRequest, "skipEmptyLines">;

export type CoreXliff12ImportResponse = Omit<CoreTxtImportResponse, "importJob"> & {
  importJob: Omit<CoreTxtImportResponse["importJob"], "format"> & {
    format: "xliff12";
  };
  skippedEmptySource: number;
  skippedUnsupportedUnits: number;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreXliff20ImportRequest = Omit<CoreTxtImportRequest, "skipEmptyLines">;

export type CoreXliff20ImportResponse = Omit<CoreTxtImportResponse, "importJob"> & {
  importJob: Omit<CoreTxtImportResponse["importJob"], "format"> & {
    format: "xliff20";
  };
  skippedEmptySource: number;
  skippedUnsupportedUnits: number;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreTbxImportRequest = Omit<CoreTxtImportRequest, "skipEmptyLines">;

export type CoreTbxImportResponse = {
  sourceFileName: string;
  termsCreated: number;
  skippedDuplicateTerms: number;
  skippedMissingSourceTerm: number;
  skippedUnsupportedEntries: number;
  fallbackLanguagePairs: number;
  trace: {
    providerCalled: false;
    persisted: true;
    segmentsCreated: 0;
  };
};

export type CoreTabularImportFormat = "csv" | "tsv";

export type CoreTabularColumnSelector = string | number;

export type CoreTabularColumnMapping = {
  sourceText: CoreTabularColumnSelector;
  translatedText?: CoreTabularColumnSelector | null;
  externalId?: CoreTabularColumnSelector | null;
  speaker?: CoreTabularColumnSelector | null;
  listener?: CoreTabularColumnSelector | null;
  context?: CoreTabularColumnSelector | null;
  segmentType?: CoreTabularColumnSelector | null;
  status?: CoreTabularColumnSelector | null;
};

export type CoreTabularImportPreviewRequest = {
  projectPath: string;
  sourceFilePath: string;
  sourceFileName?: string;
  format: CoreTabularImportFormat;
  hasHeader?: boolean;
  delimiter?: string;
};

export type CoreTabularImportPreviewResponse = {
  format: CoreTabularImportFormat;
  sourceFileName: string;
  hasHeader: boolean;
  columns: Array<{
    index: number;
    name: string;
  }>;
  sampleRows: Array<{
    rowNumber: number;
    cells: string[];
  }>;
  totalDataRows: number;
  trace: {
    providerCalled: false;
    persisted: false;
  };
};

export type CoreTabularImportRequest = CoreTabularImportPreviewRequest & {
  columnMapping: CoreTabularColumnMapping;
  sourceLanguage?: string;
  targetLanguage?: string;
};

export type CoreTabularImportResponse = Omit<CoreTxtImportResponse, "importJob"> & {
  importJob: Omit<CoreTxtImportResponse["importJob"], "format"> & {
    format: CoreTabularImportFormat;
  };
  skippedRows: number;
  trace: {
    providerCalled: false;
    persisted: true;
  };
};

export type CoreImportJobDto = {
  id: string;
  projectId: string;
  sourceFileName: string;
  sourceFilePath: string | null;
  format: string;
  status: string;
  totalSegments: number;
  createdAt: string;
  updatedAt: string;
  errorMessage: string | null;
};

export type CoreImportJobListRequest = {
  projectPath: string;
  limit?: number;
  offset?: number;
};

export type CoreImportJobListResponse = {
  imports: CoreImportJobDto[];
  total: number;
};

export type CoreContextStrength = "strong" | "weak";

export type CoreContextPreviewSegmentScope = "selected" | "surrounding";

export type CoreContextPreviewWorkContextMatchScope = "project" | "selected" | "surrounding";

export type CoreContextPreviewRequest = {
  projectPath: string;
  segmentIds: string[];
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeCharacters?: boolean;
  includeRelations?: boolean;
  includeGlossary?: boolean;
  includeUnconfirmedContext?: boolean;
};

export type CoreContextPreviewSegment = {
  segmentId: string;
  stableKey: string;
  sourceText: string;
  sourceRef: CoreSourceRef;
  segmentType?: CoreSegmentType;
  speakerId: string | null;
  speakerDisplayName: string | null;
  listenerId: string | null;
  listenerDisplayName: string | null;
  mappingStatus: string;
  requestOrderIndex: number | null;
  sourceOrderIndex: number;
  scope: CoreContextPreviewSegmentScope;
  isTranslationTarget: boolean;
};

export type CoreContextPreviewCharacter = {
  id: string;
  displayName: string;
  targetName: string | null;
  aliases: string[];
  role: string | null;
  profile: string | null;
  speechStyle: string | null;
  firstPerson: string | null;
  secondPerson: string | null;
  status: string;
  contextStrength: CoreContextStrength;
};

export type CoreContextPreviewBinding = {
  segmentId: string;
  speakerId: string | null;
  listenerId: string | null;
};

export type CoreContextPreviewRelation = {
  id: string;
  speakerCharacterId: string;
  listenerCharacterId: string;
  speakerDisplayName: string | null;
  listenerDisplayName: string | null;
  relationLabel: string | null;
  addressing: string | null;
  toneNote: string | null;
  translationNote: string | null;
  status: string;
  contextStrength: CoreContextStrength;
};

export type CoreContextPreviewGlossaryHit = {
  id: string;
  sourceTerm: string;
  targetTerm: string | null;
  category: string | null;
  note: string | null;
  status: string;
  matchedSegments: Array<{
    segmentId: string;
    scope: CoreContextPreviewSegmentScope;
    matchCount: number;
  }>;
  contextStrength: CoreContextStrength;
};

export type CoreContextPreviewWorkContext = {
  id: string;
  scopeType: CoreWorkContextScopeType;
  name: string;
  summary: string | null;
  toneNote: string | null;
  narrationNote: string | null;
  translationNote: string | null;
  status: string;
  contextStrength: CoreContextStrength;
  matchedSegmentIds: string[];
  matchScope: CoreContextPreviewWorkContextMatchScope;
};

export type CoreContextPreviewWarning = {
  code:
    | "missing_speaker_id"
    | "missing_listener_id"
    | "character_not_found"
    | "relation_not_found"
    | "weak_relation"
    | "glossary_target_missing"
    | "weak_glossary_term"
    | "no_glossary_hits";
  severity: "info" | "warning";
  message: string;
  segmentId?: string;
  characterId?: string;
  relationId?: string;
  glossaryTermId?: string;
};

export type CoreContextPreviewResponse = {
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  selectedSegments: CoreContextPreviewSegment[];
  surroundingSegments: CoreContextPreviewSegment[];
  involvedCharacters: CoreContextPreviewCharacter[];
  nameConflicts?: { source: string; target: string; glossaryTarget: string }[];
  segmentCharacterBindings: CoreContextPreviewBinding[];
  matchedRelations: CoreContextPreviewRelation[];
  glossaryHits: CoreContextPreviewGlossaryHit[];
  matchedWorkContexts: CoreContextPreviewWorkContext[];
  warnings: CoreContextPreviewWarning[];
  contextSummary: string[];
  trace: {
    generatedAt: string;
    selectedSegmentCount: number;
    surroundingSegmentCount: number;
    selectedOrder: string;
    requestOrderPreservedAs: string;
  };
};

export type CoreTranslationContextEstimateStatus = "ok" | "caution" | "warning" | "too_large";

export type CoreTranslationProfile =
  | "general"
  | "novel"
  | "visual_novel"
  | "game"
  | "system_ui"
  | "custom";

export type CoreTranslationContextEstimateBucket = {
  key:
    | "selected_source_segments"
    | "surrounding_context"
    | "work_context"
    | "character_cards"
    | "relation_cards"
    | "glossary_hits"
    | "layer_applications"
    | "prompt_instructions"
    | "provider_prompt_overhead"
    | "provider_response_overhead"
    | "expected_output_json";
  label: string;
  estimatedTokens: number;
  characterCount: number;
};

export type CoreTranslationContextEstimateRequest = {
  projectPath: string;
  segmentIds: string[];
  translationProfile?: CoreTranslationProfile;
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeCharacters?: boolean;
  includeRelations?: boolean;
  includeGlossary?: boolean;
  includeUnconfirmedContext?: boolean;
  tokenBudget?: number;
};

// Shared references and requested application scopes, not a model-compliance guarantee.
export type CoreLayerRoutingRef = { id: string; label: string };

export type CoreSegmentLayerApplication = {
  referenceSegmentId: string;
  segmentType: CoreSegmentType;
  mappingStatus: string;
  speakerId: string | null;
  listenerId: string | null;
  characterVoiceId: string | null;
  voiceBinding: "none" | "provisional" | "confirmed";
  relationIndexes: number[];
  backgroundWorkContextIndexes: number[];
  localWorkContextIndexes: number[];
  glossaryIndexes: number[];
};

export type CoreLayerRoutingSegment = {
  segmentId: string;
  displayOrderNumber: number;
  segmentType: CoreSegmentType;
  mappingStatus: string;
  speakerId: string | null;
  listenerId: string | null;
  speakerCardInSharedContext: boolean;
  matchingRelationIds: string[];
  otherCharacterCardIds: string[];
  otherRelationIds: string[];
  matchingWorkContextIds: string[];
  otherWorkContextIds: string[];
  matchingGlossaryIds: string[];
  otherGlossaryIds: string[];
  promptApplication?: CoreSegmentLayerApplication;
};

export type CoreLayerRoutingDiagnostic = {
  sharedCharacterCards: CoreLayerRoutingRef[];
  sharedDirectedRelations: CoreLayerRoutingRef[];
  sharedWorkContexts: CoreLayerRoutingRef[];
  sharedGlossaryHits: CoreLayerRoutingRef[];
  segments: CoreLayerRoutingSegment[];
};

export type CoreTranslationContextEstimateResponse = {
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  segmentOrder: string[];
  estimate: {
    tokenBudget: number;
    budgetSource: "default" | "request";
    totalEstimatedTokens: number;
    status: CoreTranslationContextEstimateStatus;
    percentOfBudget: number;
    buckets: CoreTranslationContextEstimateBucket[];
    recommendations: string[];
  };
  layerRouting?: CoreLayerRoutingDiagnostic;
  trace: {
    generatedAt: string;
    translationProfile: CoreTranslationProfile;
    selectedSegmentCount: number;
    surroundingSegmentCount: number;
    selectedOrder: "display_order";
    tokenizer: "heuristic";
    providerCalled: false;
    persisted: false;
  };
};

export type CoreTranslationRunPlanTarget =
  | { type: "segmentIds"; segmentIds: string[] }
  | { type: "range"; startSegmentId: string; endSegmentId: string }
  | { type: "untranslated" }
  | { type: "filtered"; filters?: CoreSegmentListFilters };

export type CoreTranslationRunPlanPreviewRequest = {
  projectPath: string;
  target: CoreTranslationRunPlanTarget;
  batchSize?: number;
  translationProfile?: CoreTranslationProfile;
  includeReviewed?: boolean;
  includeManualFixed?: boolean;
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeCharacters?: boolean;
  includeRelations?: boolean;
  includeGlossary?: boolean;
  includeUnconfirmedContext?: boolean;
  contextBudget?: number;
};

export type CoreTranslationRunPlanBatch = {
  batchIndex: number;
  segmentIds: string[];
  displayOrderStart: number;
  displayOrderEnd: number;
  sourcePreview: {
    first: string;
    last: string;
  };
  estimatedTokens: number;
  estimateStatus: CoreTranslationContextEstimateStatus;
  warning: string | null;
};

export type CoreTranslationRunPlanPreviewResponse = {
  inputRevisions: Record<string, number>;
  revisions: Record<string, number>;
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  runPlan: {
    totalTargetSegments: number;
    batchSize: number;
    batchCount: number;
    excludedCountsByStatus: Record<string, number>;
    batches: CoreTranslationRunPlanBatch[];
  };
  trace: {
    generatedAt: string;
    translationProfile: CoreTranslationProfile;
    selectedOrder: "display_order";
    targetMode: "segmentIds" | "range" | "untranslated" | "filtered";
    providerCalled: false;
    persisted: false;
  };
};

export type CoreProviderKind = "openai_compatible" | "openai" | "anthropic_claude";

export type CoreTranslationRunProviderConfig = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
} & (
  | { kind: CoreProviderKind; confirmedExternalOrigin?: string; reasoningEffort?: never }
  | { kind: "llama_cpp_chat_template"; reasoningEffort: import("../types/ui").ReasoningEffort; confirmedExternalOrigin?: never }
);

function translationProviderBody(provider: CoreTranslationRunProviderConfig) {
  return {
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    confirmedExternalOrigin: provider.confirmedExternalOrigin,
    model: provider.model,
    apiKey: provider.apiKey?.trim() ? provider.apiKey : undefined,
    timeoutMs: provider.timeoutMs,
    reasoningEffort: provider.reasoningEffort
  };
}

export type CoreTranslationRunExecuteRequest = {
  progress?: { runId: string; targets?: Record<string, number>; inputTargets?: Record<string, number> };
  qaRules?: CoreQaRules;
  qaConfig?: CoreQaConfiguration;
  projectPath: string;
  target: CoreTranslationRunPlanTarget;
  batchSize?: number;
  translationProfile?: CoreTranslationProfile;
  provider: CoreTranslationRunProviderConfig;
  useContextPreview?: boolean;
  includeReviewed?: boolean;
  includeManualFixed?: boolean;
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeCharacters?: boolean;
  includeRelations?: boolean;
  includeGlossary?: boolean;
  includeUnconfirmedContext?: boolean;
  contextBudget?: number;
  temperature?: number;
  stopOnFirstError?: boolean;
  splitOnFailure?: boolean;
};

export type CoreTranslationRunExecuteBatchResult = {
  batchIndex: number;
  segmentIds: string[];
  displayOrderStart: number;
  displayOrderEnd: number;
  status: "saved" | "failed";
  savedSegmentIds: string[];
  skippedSegmentIds: string[];
  failedSegmentIds: string[];
  error: null | {
    code: string;
    message: string;
  };
};

export type CoreTranslationRunExecuteResponse = {
  qa?: CoreQaReport;
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  runSummary: {
    totalTargetSegments: number;
    batchCount: number;
    succeededBatches: number;
    failedBatches: number;
    savedSegments: number;
    skippedSegments: number;
    failedSegments: number;
  };
  batchResults: CoreTranslationRunExecuteBatchResult[];
  trace: {
    generatedAt: string;
    translationProfile: CoreTranslationProfile;
    selectedOrder: "display_order";
    targetMode: "segmentIds" | "range" | "untranslated" | "filtered";
    providerCalled: boolean;
    persisted: boolean;
    persistedRunMetadata: boolean;
    persistedPrompts: false;
    persistedRawProviderResponses: false;
    apiKeyPersisted: false;
  };
};

export type CoreMockTranslationRequest = {
  projectPath: string;
  segmentIds: string[];
  useContextPreview?: boolean;
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeUnconfirmedContext?: boolean;
  mockStyle?: "prefix" | "placeholder";
};

export type CoreMockTranslationWarning = {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  segmentId?: string;
};

export type CoreMockTranslationSegmentResult = {
  segmentId: string;
  sourceText: string;
  mockTranslatedText: string;
  warnings: CoreMockTranslationWarning[];
  contextTrace?: {
    contextPreviewUsed: boolean;
    contextWarningCount: number;
    glossaryHitCount: number;
    relationCount: number;
  };
};

export type CoreMockTranslationResponse = {
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  segmentOrder: string[];
  translationsBySegmentId: Record<string, CoreMockTranslationSegmentResult>;
  warnings: CoreMockTranslationWarning[];
  trace: {
    adapter: "mock";
    persisted: false;
    providerCalled: false;
    contextPreviewUsed: boolean;
  };
};

export type CoreProviderTranslationRequest = {
  versions?: { inputs: Record<string, number>; translations: Record<string, number> };
  qaRules?: CoreQaRules;
  qaConfig?: CoreQaConfiguration;
  projectPath: string;
  segmentIds: string[];
  provider: CoreTranslationRunProviderConfig;
  useContextPreview?: boolean;
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeUnconfirmedContext?: boolean;
  temperature?: number;
};

export type CoreProviderTranslationBatchRequest = {
  versions?: { inputs: Record<string, number>; translations: Record<string, number> };
  qaRules?: CoreQaRules;
  qaConfig?: CoreQaConfiguration;
  projectPath: string;
  segmentIds: string[];
  translationProfile?: CoreTranslationProfile;
  provider: CoreTranslationRunProviderConfig;
  useContextPreview?: boolean;
  includeSurroundingSegments?: boolean;
  surroundingBefore?: number;
  surroundingAfter?: number;
  includeCharacters?: boolean;
  includeRelations?: boolean;
  includeGlossary?: boolean;
  includeUnconfirmedContext?: boolean;
  temperature?: number;
};

export type CoreProviderTranslationWarning = {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  segmentId?: string;
};

export type CoreProviderTranslationSegmentResult = {
  segmentId: string;
  sourceText: string;
  translatedText: string;
  warnings: CoreProviderTranslationWarning[];
  contextTrace?: {
    contextPreviewUsed: boolean;
    contextWarningCount: number;
    glossaryHitCount: number;
    relationCount: number;
  };
};

export type CoreProviderTranslationUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
};

export type CoreProviderTranslationResponse = {
  unknownRunId?: string;
  qa?: CoreQaReport;
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  segmentOrder: string[];
  translationsBySegmentId: Record<string, CoreProviderTranslationSegmentResult>;
  warnings: CoreProviderTranslationWarning[];
  trace: {
    adapter: CoreProviderKind;
    providerBaseUrl: string;
    model: string;
    providerCalled: true;
    persisted: false;
    validatedJson: boolean;
    usage?: CoreProviderTranslationUsage;
  };
};

export type CoreProviderTranslationBatchSegmentResult = {
  segmentId: string;
  sourceText: string;
  translatedText: string;
  warnings: CoreProviderTranslationWarning[];
};

export type CoreProviderTranslationBatchResponse = {
  qa?: CoreQaReport;
  project: {
    projectId: string;
    displayName: string;
    sourceLanguage: string;
    targetLanguage: string;
  };
  segmentOrder: string[];
  translations: CoreProviderTranslationBatchSegmentResult[];
  warnings: CoreProviderTranslationWarning[];
  contextTrace: {
    contextPreviewUsed: boolean;
    translationProfile: CoreTranslationProfile;
    selectedSegmentCount: number;
    surroundingSegmentCount: number;
    selectedOrder: "display_order";
    glossaryHitCount: number;
    relationCount: number;
    workContextCount: number;
  };
  providerTrace: {
    adapter: CoreProviderKind;
    providerBaseUrl: string;
    model: string;
    providerCalled: true;
    persisted: false;
    validatedJson: boolean;
    usage?: CoreProviderTranslationUsage;
  };
};

export class CoreClientError extends Error {
  status: number | null;
  code: string;

  constructor(message: string, code = "core_client_error", status: number | null = null) {
    // Project, export and preset requests can all hit the same metadata limit.
    super(code === "project_meta_too_large" ? "project.meta.json が上限の1 MiBを超えています。元のファイルは変更されていません。" : message);
    this.name = "CoreClientError";
    this.code = code;
    this.status = status;
  }
}

export function isCoreNetworkError(error: unknown): boolean {
  return error instanceof CoreClientError && error.code === "network_error";
}

const MAX_CONCURRENT_READ_ONLY_REQUESTS = 2;

let coreRequestSequence = 0;
const pendingReadRequests = new Map<string, Promise<unknown>>();
let activeReadOnlyRequests = 0;
const readOnlyRequestQueue: ReadOnlyQueueItem[] = [];

type CoreRequestKind = "connection" | "primary" | "auxiliary" | "background";
type CoreRequestInit = { method: "GET" | "POST"; body?: string };
type CoreRequestDiagnostic = {
  requestId: number;
  requestKind: CoreRequestKind;
  method: "GET" | "POST";
  path: string;
  endpoint: string;
};
type ReadOnlyQueueItem = {
  task: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  diagnosticBase: CoreRequestDiagnostic;
};

export async function getHealth(config: CoreClientConfig): Promise<CoreHealthResponse> {
  const body = await requestJson(config, "/api/health", { method: "GET" });

  if (!isHealthResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function createProject(
  config: CoreClientConfig,
  request: CoreProjectCreateRequest
): Promise<CoreProjectResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, request.mode ? "/api/projects/create-in-folder" : "/api/projects", {
      method: "POST",
      body: JSON.stringify({
        mode: request.mode,
        displayName: request.displayName,
        projectPath: request.projectPath,
        sourceLanguage: request.sourceLanguage,
        targetLanguage: request.targetLanguage
      })
    });
  } catch (error) {
    throw normalizeProjectError(error);
  }

  if (!isProjectResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function openProject(
  config: CoreClientConfig,
  request: CoreProjectOpenRequest
): Promise<CoreProjectResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/open", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeProjectError(error);
  }

  if (!isProjectResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export type BackupSummary = {
  backupId: string;
  createdAtMs: number;
  segmentCount: number;
  translatedCount: number;
  dataBytes: number;
  kind: "manual" | "automatic";
  status: "verified" | "unchecked";
};
export type BackupEntry = BackupSummary | { backupId: string; status: "invalid"; error: string };
export type BackupSource = { projectPath: string; backupId: string } | { backupPath: string };

function backupId(value: unknown): value is string {
  return typeof value === "string" && /^\d{16}-[a-f0-9]{16}$/.test(value);
}

function isBackupSummary(value: unknown): value is BackupSummary {
  return isRecord(value) && backupId(value.backupId) && (value.kind === "manual" || value.kind === "automatic") &&
    (value.status === "unchecked" || value.status === "verified") &&
    [value.createdAtMs, value.segmentCount, value.translatedCount, value.dataBytes].every(
      n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0
    ) && Number(value.createdAtMs) === Number(value.backupId.slice(0, 16)) &&
    Number(value.translatedCount) <= Number(value.segmentCount);
}

function badBackupResponse(): never {
  throw new CoreClientError("Unexpected backup response", "invalid_response");
}

export type AutomaticStatus = {
  enabled: boolean;
  lastSuccessMs: number | null;
  outcome: "idle" | "deferred" | "created" | "cleanup_warning";
};

export function projectBackups(config: CoreClientConfig) {
  const post = (action: string, data: object) =>
    requestJson(config, "/api/projects/backups/" + action, { method: "POST", body: JSON.stringify(data) });
  return {
    async automatic(projectPath: string, action: "status" | "check" | boolean): Promise<AutomaticStatus> {
      const body = typeof action === "boolean"
        ? await post("automatic/configure", { projectPath, enabled: action })
        : await post("automatic/" + action, { projectPath });
      if (!isRecord(body) || typeof body.enabled !== "boolean" ||
          !(body.lastSuccessMs === null || (typeof body.lastSuccessMs === "number" &&
            Number.isSafeInteger(body.lastSuccessMs) && body.lastSuccessMs >= 0)) ||
          !(body.outcome === "idle" || body.outcome === "deferred" ||
            body.outcome === "created" || body.outcome === "cleanup_warning")) return badBackupResponse();
      return { enabled: body.enabled, lastSuccessMs: body.lastSuccessMs, outcome: body.outcome };
    },
    async create(projectPath: string) {
      const body = await post("create", { projectPath });
      if (!isRecord(body) || !isBackupSummary(body.backup) || body.backup.status !== "verified") return badBackupResponse();
      return body.backup;
    },
    async list(projectPath: string, beforeId?: string) {
      const body = await post("list", { projectPath, beforeId });
      if (!isRecord(body) || !Array.isArray(body.backups) || body.backups.length > 50 ||
        !(body.nextBeforeId === null || backupId(body.nextBeforeId)) ||
        !body.backups.every((v): v is BackupEntry => isBackupSummary(v) ||
          (isRecord(v) && backupId(v.backupId) && v.status === "invalid" && typeof v.error === "string"))) return badBackupResponse();
      return { entries: body.backups, next: body.nextBeforeId };
    },
    async verify(source: BackupSource) {
      const body = await post("backupPath" in source ? "inspect-folder" : "verify", source);
      if (!isRecord(body) || !isBackupSummary(body.backup) || body.backup.status !== "verified" ||
        ("backupId" in source && body.backup.backupId !== source.backupId) ||
        typeof body.verificationTag !== "string" || !/^[a-f0-9]{64}$/.test(body.verificationTag)) return badBackupResponse();
      return { source, backup: body.backup, verificationTag: body.verificationTag };
    },
    async restore(selection: { source: BackupSource; backup: BackupSummary; verificationTag: string }, destinationPath: string) {
      const { source, backup, verificationTag } = selection;
      const body = await post("restore", { ...source, backupId: backup.backupId, verificationTag, destinationPath });
      if (!isRecord(body) || body.backupId !== backup.backupId || body.restored !== true) return badBackupResponse();
    }
  };
}

export async function getDashboardSummary(
  config: CoreClientConfig,
  request: CoreDashboardSummaryRequest
): Promise<CoreDashboardSummaryResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/dashboard/summary", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeDashboardSummaryError(error);
  }

  if (!isDashboardSummaryResponse(body)) {
    throw new CoreClientError(
      "Dashboard概要の応答形式が不正です。Coreを再起動して最新のCoreサーバーを起動してください",
      "invalid_dashboard_summary_response"
    );
  }

  return body;
}

export async function getLastProject(config: CoreClientConfig): Promise<CoreLastProjectResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/dev/last-project/get", {
      method: "POST",
      body: "{}"
    });
  } catch (error) {
    throw normalizeLastProjectError(error);
  }

  if (!isLastProjectResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function setLastProject(
  config: CoreClientConfig,
  request: CoreLastProjectSetRequest
): Promise<CoreLastProjectResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/dev/last-project/set", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeLastProjectError(error);
  }

  if (!isLastProjectResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function clearLastProject(config: CoreClientConfig): Promise<CoreLastProjectResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/dev/last-project/clear", {
      method: "POST",
      body: "{}"
    });
  } catch (error) {
    throw normalizeLastProjectError(error);
  }

  if (!isLastProjectResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listSegments(
  config: CoreClientConfig,
  request: CoreSegmentListRequest
): Promise<CoreSegmentListResponse> {
  const body = await requestJson(config, "/api/projects/segments/list", {
    method: "POST",
    body: JSON.stringify({
      projectPath: request.projectPath,
      limit: request.limit ?? 100,
      offset: request.offset ?? 0,
      ...(request.filters ? { filters: request.filters } : {})
    })
  });

  if (!isSegmentListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function reorderSegments(
  config: CoreClientConfig,
  request: CoreSegmentReorderRequest
): Promise<CoreSegmentReorderResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/segments/reorder", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentIds: request.segmentIds,
        action: request.action
      })
    });
  } catch (error) {
    throw normalizeSegmentUpdateError(error);
  }

  if (!isSegmentReorderResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importTxt(
  config: CoreClientConfig,
  request: CoreTxtImportRequest
): Promise<CoreTxtImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/txt", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined,
        skipEmptyLines: request.skipEmptyLines ?? true
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isTxtImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importMarkdown(
  config: CoreClientConfig,
  request: CoreMarkdownImportRequest
): Promise<CoreMarkdownImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/markdown", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isMarkdownImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importPo(
  config: CoreClientConfig,
  request: CorePoImportRequest
): Promise<CorePoImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/po", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isPoImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importXliff12(
  config: CoreClientConfig,
  request: CoreXliff12ImportRequest
): Promise<CoreXliff12ImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/xliff12", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isXliff12ImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importXliff20(
  config: CoreClientConfig,
  request: CoreXliff20ImportRequest
): Promise<CoreXliff20ImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/xliff20", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isXliff20ImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importTbx(
  config: CoreClientConfig,
  request: CoreTbxImportRequest
): Promise<CoreTbxImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/tbx", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isTbxImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function previewTabularImport(
  config: CoreClientConfig,
  request: CoreTabularImportPreviewRequest
): Promise<CoreTabularImportPreviewResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/tabular/preview", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        format: request.format,
        hasHeader: request.hasHeader ?? true,
        delimiter: request.delimiter || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isTabularImportPreviewResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function importTabular(
  config: CoreClientConfig,
  request: CoreTabularImportRequest
): Promise<CoreTabularImportResponse> {
  let body: unknown;
  const sourceFilePath = normalizeImportSourceFilePath(request.sourceFilePath);

  try {
    body = await requestJson(config, "/api/projects/import/tabular", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceFilePath,
        sourceFileName: request.sourceFileName || undefined,
        format: request.format,
        hasHeader: request.hasHeader ?? true,
        delimiter: request.delimiter || undefined,
        columnMapping: request.columnMapping,
        sourceLanguage: request.sourceLanguage || undefined,
        targetLanguage: request.targetLanguage || undefined
      })
    });
  } catch (error) {
    throw normalizeImportError(error);
  }

  if (!isTabularImportResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listImportJobs(
  config: CoreClientConfig,
  request: CoreImportJobListRequest
): Promise<CoreImportJobListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/imports/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        limit: request.limit ?? 20,
        offset: request.offset ?? 0
      })
    });
  } catch (error) {
    throw normalizeImportHistoryError(error);
  }

  if (!isImportJobListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function updateSegment(
  config: CoreClientConfig,
  request: CoreSegmentUpdateRequest
): Promise<CoreSegmentUpdateResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/segments/save", {
      method: "POST",
      body: JSON.stringify(request)
    });
  } catch (error) {
    throw normalizeSegmentUpdateError(error);
  }

  if (!isSegmentUpdateResponse(body) || body.segment.id !== request.segmentId ||
      !validRevision(body.segment.inputRevision) || !validRevision(body.segment.translationRevision)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function updateSegmentSourceCorrection(
  config: CoreClientConfig,
  request: CoreSegmentSourceCorrectionUpdateRequest
): Promise<CoreSegmentSourceCorrectionResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/segments/source-correction/update", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentId: request.segmentId,
        correctedSourceText: request.correctedSourceText
      })
    });
  } catch (error) {
    throw normalizeSegmentUpdateError(error);
  }

  if (!isSegmentUpdateResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function clearSegmentSourceCorrection(
  config: CoreClientConfig,
  request: CoreSegmentSourceCorrectionClearRequest
): Promise<CoreSegmentSourceCorrectionResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/segments/source-correction/clear", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentId: request.segmentId
      })
    });
  } catch (error) {
    throw normalizeSegmentUpdateError(error);
  }

  if (!isSegmentUpdateResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function previewContext(
  config: CoreClientConfig,
  request: CoreContextPreviewRequest
): Promise<CoreContextPreviewResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/context/preview", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentIds: request.segmentIds,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeCharacters: request.includeCharacters,
        includeRelations: request.includeRelations,
        includeGlossary: request.includeGlossary,
        includeUnconfirmedContext: request.includeUnconfirmedContext
      })
    });
  } catch (error) {
    throw normalizeContextPreviewError(error);
  }

  if (!isContextPreviewResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function mockTranslation(
  config: CoreClientConfig,
  request: CoreMockTranslationRequest
): Promise<CoreMockTranslationResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translation/mock", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentIds: request.segmentIds,
        useContextPreview: request.useContextPreview,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeUnconfirmedContext: request.includeUnconfirmedContext,
        mockStyle: request.mockStyle
      })
    });
  } catch (error) {
    throw normalizeMockTranslationError(error);
  }

  if (!isMockTranslationResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function estimateTranslationContext(
  config: CoreClientConfig,
  request: CoreTranslationContextEstimateRequest
): Promise<CoreTranslationContextEstimateResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translation/context-estimate", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentIds: request.segmentIds,
        translationProfile: request.translationProfile,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeCharacters: request.includeCharacters,
        includeRelations: request.includeRelations,
        includeGlossary: request.includeGlossary,
        includeUnconfirmedContext: request.includeUnconfirmedContext,
        tokenBudget: request.tokenBudget
      })
    });
  } catch (error) {
    throw normalizeContextEstimateError(error);
  }

  if (!isTranslationContextEstimateResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function previewTranslationRunPlan(
  config: CoreClientConfig,
  request: CoreTranslationRunPlanPreviewRequest
): Promise<CoreTranslationRunPlanPreviewResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translation/run-plan/preview", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        target: request.target,
        batchSize: request.batchSize,
        translationProfile: request.translationProfile,
        includeReviewed: request.includeReviewed,
        includeManualFixed: request.includeManualFixed,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeCharacters: request.includeCharacters,
        includeRelations: request.includeRelations,
        includeGlossary: request.includeGlossary,
        includeUnconfirmedContext: request.includeUnconfirmedContext,
        contextBudget: request.contextBudget
      })
    });
  } catch (error) {
    throw normalizeRunPlanPreviewError(error);
  }

  if (!isTranslationRunPlanPreviewResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }
  // Only the IDs actually displayed in the plan may become durable targets.
  const ids = body.runPlan.batches.flatMap(batch => batch.segmentIds);
  if (ids.length !== body.runPlan.totalTargetSegments || new Set(ids).size !== ids.length ||
      Object.keys(body.inputRevisions).length !== ids.length ||
      Object.keys(body.revisions).length !== ids.length ||
      ids.some(id => !validRevision(body.revisions[id]) || !validRevision(body.inputRevisions[id]))) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export type RunRecovery = {
  unfinishedIds: string[];
  runs: {
    runId: string;
    startedMs: number;
    saved: number;
    failed: number;
    pending: number;
    skipped: number;
    unknown: number[];
    remainingIds: string[];
  }[];
};

export async function readRunRecovery(config: CoreClientConfig, projectPath: string): Promise<RunRecovery> {
  const data = await requestJson(config, "/api/projects/translation/run/recovery", {
    method: "POST", body: JSON.stringify({ projectPath })
  });
  const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every(id => typeof id === "string" && id);
  if (!isRecord(data) || !ids(data.unfinishedIds) || !Array.isArray(data.runs) || !data.runs.every(run =>
    isRecord(run) && typeof run.runId === "string" && /^[a-f0-9]{32}$/i.test(run.runId) &&
    validRevision(run.startedMs) && validRevision(run.saved) && validRevision(run.skipped) &&
    validRevision(run.failed) && validRevision(run.pending) && ids(run.remainingIds) &&
    run.remainingIds.length === run.pending + run.failed && Array.isArray(run.unknown) && run.unknown.every(validRevision)
  )) throw new CoreClientError("Invalid translation progress", "invalid_response");
  return { unfinishedIds: data.unfinishedIds, runs: data.runs };
}

export async function executeTranslationRun(
  config: CoreClientConfig,
  request: CoreTranslationRunExecuteRequest
): Promise<CoreTranslationRunExecuteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translation/run/execute", {
      method: "POST",
      body: JSON.stringify({
        progress: request.progress,
        projectPath: request.projectPath,
        target: request.target,
        batchSize: request.batchSize,
        translationProfile: request.translationProfile,
        provider: translationProviderBody(request.provider),
        useContextPreview: request.useContextPreview,
        includeReviewed: request.includeReviewed,
        includeManualFixed: request.includeManualFixed,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeCharacters: request.includeCharacters,
        includeRelations: request.includeRelations,
        includeGlossary: request.includeGlossary,
        includeUnconfirmedContext: request.includeUnconfirmedContext,
        contextBudget: request.contextBudget,
        temperature: request.temperature,
        stopOnFirstError: request.stopOnFirstError,
        splitOnFailure: request.splitOnFailure,
        qaRules: request.qaRules,
        qaConfig: request.qaConfig
      })
    });
  } catch (error) {
    throw normalizeTranslationRunExecuteError(error);
  }

  body = omitUnverifiableLegacyQa(body, request.qaConfig, "saved_run");
  if (!isTranslationRunExecuteResponse(body) || body.trace.persistedRunMetadata !== Boolean(request.progress) ||
      !matchesQaSelection(body.qa, request.qaRules, request.qaConfig)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function providerTranslationPreview(
  config: CoreClientConfig,
  request: CoreProviderTranslationRequest
): Promise<CoreProviderTranslationResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translation/provider-preview", {
      method: "POST",
      body: JSON.stringify({
        versions: request.versions,
        projectPath: request.projectPath,
        segmentIds: request.segmentIds,
        provider: translationProviderBody(request.provider),
        useContextPreview: request.useContextPreview,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeUnconfirmedContext: request.includeUnconfirmedContext,
        temperature: request.temperature,
        qaRules: request.qaRules,
        qaConfig: request.qaConfig
      })
    });
  } catch (error) {
    throw normalizeProviderTranslationError(error);
  }

  body = omitUnverifiableLegacyQa(body, request.qaConfig, "preview");
  if (!isProviderTranslationResponse(body) || !matchesQaSelection(body.qa, request.qaRules, request.qaConfig)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function previewTranslationProviderBatch(
  config: CoreClientConfig,
  request: CoreProviderTranslationBatchRequest
): Promise<CoreProviderTranslationBatchResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translation/provider-preview-batch", {
      method: "POST",
      body: JSON.stringify({
        versions: request.versions,
        projectPath: request.projectPath,
        segmentIds: request.segmentIds,
        translationProfile: request.translationProfile,
        provider: translationProviderBody(request.provider),
        useContextPreview: request.useContextPreview,
        includeSurroundingSegments: request.includeSurroundingSegments,
        surroundingBefore: request.surroundingBefore,
        surroundingAfter: request.surroundingAfter,
        includeCharacters: request.includeCharacters,
        includeRelations: request.includeRelations,
        includeGlossary: request.includeGlossary,
        includeUnconfirmedContext: request.includeUnconfirmedContext,
        temperature: request.temperature,
        qaRules: request.qaRules,
        qaConfig: request.qaConfig
      })
    });
  } catch (error) {
    throw normalizeProviderTranslationError(error);
  }

  body = omitUnverifiableLegacyQa(body, request.qaConfig, "preview");
  if (!isProviderTranslationBatchResponse(body) || !matchesQaSelection(body.qa, request.qaRules, request.qaConfig)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listQaCheckers(config: CoreClientConfig): Promise<CoreQaChecker[]> {
  const body = await requestJson(config, "/api/translation/qa/capabilities", { method: "GET" });
  if (!isQaCheckers(body)) throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  return body.checkers;
}

export async function checkTranslationQa(config: CoreClientConfig, request: CoreCurrentQaRequest): Promise<CoreQaReport> {
  const body = await requestJson(config, "/api/projects/translation/qa", {
    method: "POST", body: JSON.stringify(request)
  });
  if (!isTranslationQaReport(body) || body.basis !== "current_settings" || !matchesQaSelection(body, request.rules, request.qaConfig) ||
      (request.segmentIds !== undefined && (body.segments.length !== request.segmentIds.length || body.segments.some(row => !request.segmentIds?.includes(row.segmentId))))) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }
  return body;
}

export type CoreProjectQaProgress = Pick<ProjectQaPosition, "phase" | "offset" | "total" | "done"> & {
  processed: number;
};

export type CoreProjectQaSession = {
  readonly progress: CoreProjectQaProgress;
  step(): Promise<CoreProjectQaProgress & { report?: CoreQaReport }>;
  close(): Promise<void>;
};

export async function startProjectQa(
  config: CoreClientConfig, request: { projectPath: string; qaConfig: CoreQaConfiguration }
): Promise<CoreProjectQaSession> {
  // Keep the connection and rules that were in effect at start, even if the
  // caller edits the form or switches projects while a request is in flight.
  const connection = { baseUrl: config.baseUrl, token: config.token };
  const qaConfig = structuredClone(request.qaConfig);
  const post = (operation: "start" | "step" | "close", body: unknown) =>
    requestJson(connection, `/api/projects/translation/qa/project/${operation}`, {
      method: "POST", body: JSON.stringify(body)
    });
  const invalid = () => new CoreClientError("作品全体のQAの応答形式が不正です", "invalid_response");
  const stopped = () => new CoreClientError("作品全体のQAは終了しました", "qa_session_closed");
  const start = await post("start", { projectPath: request.projectPath, qaConfig }).catch(error => {
    if (error instanceof CoreClientError && error.status === 404 && error.code === "not_found") {
      throw new CoreClientError("作品全体のQAにはCoreの更新が必要です", "qa_unsupported", 404);
    }
    throw error;
  });
  if (!isProjectQaStart(start)) throw invalid();
  let position: ProjectQaPosition = start;
  const sessionId = start.sessionId;
  const seen = new Set<string>();
  let closed = start.done;
  let pending = false;
  function progress(): CoreProjectQaProgress {
    const { phase, offset, total, done } = position;
    return { phase, offset, total, done, processed: phase === "check" || done ? offset : 0 };
  }
  async function close() {
    if (closed) return;
    closed = true;
    seen.clear();
    const result = await post("close", { sessionId });
    if (!isRecord(result) || result.closed !== true) throw invalid();
  }
  return {
    get progress() { return progress(); },
    close,
    async step() {
      if (closed) throw stopped();
      if (pending) throw new CoreClientError("作品全体のQAを実行中です", "qa_busy");
      pending = true;
      try {
        const response = await post("step", { sessionId, cursor: position.cursor });
        if (closed) throw stopped();
        if (!isProjectQaStep(response, position, qaConfig, seen)) throw invalid();
        const { report, ...next } = response;
        position = next;
        if (next.done) {
          closed = true;
          seen.clear();
        } else {
          for (const row of report?.segments ?? []) seen.add(row.segmentId);
        }
        return { ...progress(), report };
      } catch (error) {
        if (closed) throw stopped();
        // Never replay a step with an unknown outcome. Preserve the original
        // failure if cleanup fails too. Core also expires abandoned sessions.
        void close().catch(() => {});
        throw error;
      } finally {
        pending = false;
      }
    }
  };
}

export async function createCharacter(
  config: CoreClientConfig,
  request: CoreCharacterCreateRequest
): Promise<CoreCharacterResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/characters/create", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        displayName: request.displayName,
        targetName: request.targetName,
        aliases: request.aliases ?? [],
        role: request.role,
        profile: request.profile,
        speechStyle: request.speechStyle,
        firstPerson: request.firstPerson,
        secondPerson: request.secondPerson,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeCharacterError(error);
  }

  if (!isCharacterResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listCharacters(
  config: CoreClientConfig,
  request: CoreCharacterListRequest
): Promise<CoreCharacterListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/characters/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeCharacterError(error);
  }

  if (!isCharacterListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function updateCharacter(
  config: CoreClientConfig,
  request: CoreCharacterUpdateRequest
): Promise<CoreCharacterResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/characters/update", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        characterId: request.characterId,
        displayName: request.displayName,
        targetName: request.targetName,
        aliases: request.aliases ?? [],
        role: request.role,
        profile: request.profile,
        speechStyle: request.speechStyle,
        firstPerson: request.firstPerson,
        secondPerson: request.secondPerson,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeCharacterError(error);
  }

  if (!isCharacterResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function deleteCharacter(
  config: CoreClientConfig,
  request: CoreCharacterDeleteRequest
): Promise<CoreCharacterDeleteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/characters/delete", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        characterId: request.characterId
      })
    });
  } catch (error) {
    throw normalizeCharacterError(error);
  }

  if (!isCharacterDeleteResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function createGlossaryTerm(
  config: CoreClientConfig,
  request: CoreGlossaryCreateRequest
): Promise<CoreGlossaryResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/glossary/create", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        sourceTerm: request.sourceTerm,
        targetTerm: request.targetTerm,
        category: request.category,
        note: request.note,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeGlossaryError(error);
  }

  if (!isGlossaryResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listGlossaryTerms(
  config: CoreClientConfig,
  request: CoreGlossaryListRequest
): Promise<CoreGlossaryListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/glossary/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeGlossaryError(error);
  }

  if (!isGlossaryListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function updateGlossaryTerm(
  config: CoreClientConfig,
  request: CoreGlossaryUpdateRequest
): Promise<CoreGlossaryResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/glossary/update", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        glossaryTermId: request.glossaryTermId,
        sourceTerm: request.sourceTerm,
        targetTerm: request.targetTerm,
        category: request.category,
        note: request.note,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeGlossaryError(error);
  }

  if (!isGlossaryResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function deleteGlossaryTerm(
  config: CoreClientConfig,
  request: CoreGlossaryDeleteRequest
): Promise<CoreGlossaryDeleteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/glossary/delete", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        glossaryTermId: request.glossaryTermId
      })
    });
  } catch (error) {
    throw normalizeGlossaryError(error);
  }

  if (!isGlossaryDeleteResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function createRelation(
  config: CoreClientConfig,
  request: CoreRelationCreateRequest
): Promise<CoreRelationResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/relations/create", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        speakerCharacterId: request.speakerCharacterId,
        listenerCharacterId: request.listenerCharacterId,
        relationLabel: request.relationLabel,
        addressing: request.addressing,
        toneNote: request.toneNote,
        translationNote: request.translationNote,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeRelationError(error);
  }

  if (!isRelationResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listRelations(
  config: CoreClientConfig,
  request: CoreRelationListRequest
): Promise<CoreRelationListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/relations/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeRelationError(error);
  }

  if (!isRelationListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function updateRelation(
  config: CoreClientConfig,
  request: CoreRelationUpdateRequest
): Promise<CoreRelationResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/relations/update", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        relationId: request.relationId,
        speakerCharacterId: request.speakerCharacterId,
        listenerCharacterId: request.listenerCharacterId,
        relationLabel: request.relationLabel,
        addressing: request.addressing,
        toneNote: request.toneNote,
        translationNote: request.translationNote,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeRelationError(error);
  }

  if (!isRelationResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function deleteRelation(
  config: CoreClientConfig,
  request: CoreRelationDeleteRequest
): Promise<CoreRelationDeleteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/relations/delete", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        relationId: request.relationId
      })
    });
  } catch (error) {
    throw normalizeRelationError(error);
  }

  if (!isRelationDeleteResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function createWorkContext(
  config: CoreClientConfig,
  request: CoreWorkContextCreateRequest
): Promise<CoreWorkContextResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/work-contexts/create", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        scopeType: request.scopeType,
        name: request.name,
        summary: request.summary,
        toneNote: request.toneNote,
        narrationNote: request.narrationNote,
        translationNote: request.translationNote,
        status: request.status,
        startSegmentId: request.startSegmentId,
        endSegmentId: request.endSegmentId
      })
    });
  } catch (error) {
    throw normalizeWorkContextError(error);
  }

  if (!isWorkContextResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listWorkContexts(
  config: CoreClientConfig,
  request: CoreWorkContextListRequest
): Promise<CoreWorkContextListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/work-contexts/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        scopeType: request.scopeType
      })
    });
  } catch (error) {
    throw normalizeWorkContextError(error);
  }

  if (!isWorkContextListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function updateWorkContext(
  config: CoreClientConfig,
  request: CoreWorkContextUpdateRequest
): Promise<CoreWorkContextResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/work-contexts/update", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        workContextId: request.workContextId,
        scopeType: request.scopeType,
        name: request.name,
        summary: request.summary,
        toneNote: request.toneNote,
        narrationNote: request.narrationNote,
        translationNote: request.translationNote,
        status: request.status,
        startSegmentId: request.startSegmentId,
        endSegmentId: request.endSegmentId
      })
    });
  } catch (error) {
    throw normalizeWorkContextError(error);
  }

  if (!isWorkContextResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function deleteWorkContext(
  config: CoreClientConfig,
  request: CoreWorkContextDeleteRequest
): Promise<CoreWorkContextDeleteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/work-contexts/delete", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        workContextId: request.workContextId
      })
    });
  } catch (error) {
    throw normalizeWorkContextError(error);
  }

  if (!isWorkContextDeleteResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export type ReviewSearchFilters = {
  text?: string;
  textTarget?: "both" | "source" | "translation";
  status?: CoreTranslationStatus;
  speakerId?: string;
  speakerUnset?: boolean;
  listenerId?: string;
  listenerUnset?: boolean;
  chapterContextId?: string;
  chapterUnset?: boolean;
  sceneContextId?: string;
  sceneUnset?: boolean;
  tag?: string;
  tagUnset?: boolean;
  sourceFormat?: string;
  sourceFormatUnset?: boolean;
};

type ReviewChoice = { id: string; label: string };
export type ReviewSearchOptions = {
  characters: ReviewChoice[];
  chapters: ReviewChoice[];
  scenes: (ReviewChoice & { scopeType: "scene" | "selection" })[];
  tags: string[];
  formats: string[];
};

type SearchRequest = {
  projectPath: string;
  filters: ReviewSearchFilters;
  offset: number;
  limit: number;
  anchorSegmentId?: string;
  includeOptions: boolean;
};

type ReviewSearchResult = {
  translations: (CoreTranslationDto & {
    inputRevision: number;
    translationRevision: number;
    reviewMeta: {
      chapterContextId: string | null;
      sceneContextId: string | null;
      tags: string[];
      formats: string[];
    };
  })[];
  total: number;
  projectTotal: number;
  offset: number;
  nextSegmentId?: string;
  options?: ReviewSearchOptions;
};

function validChoices(values: unknown, scenes = false): boolean {
  return Array.isArray(values) && values.every(v => isRecord(v) && typeof v.id === "string" &&
    v.id.trim() && typeof v.label === "string" && (!scenes || v.scopeType === "scene" || v.scopeType === "selection")) &&
    new Set(values.map(v => v.id)).size === values.length;
}

function validSearchValues(values: unknown): boolean {
  return Array.isArray(values) && values.every(v => typeof v === "string" && v.trim()) && new Set(values).size === values.length;
}

function validReviewSearch(body: unknown, request: SearchRequest): body is ReviewSearchResult {
  if (!isRecord(body) || !validRevision(body.projectTotal) || !validRevision(body.total) ||
      !validRevision(body.offset) || body.total > body.projectTotal || body.offset > Math.max(0, body.total - 1) ||
      !Array.isArray(body.translations) || body.translations.length !== Math.min(request.limit, body.total - body.offset)) return false;
  const { options, translations } = body;
  if (request.includeOptions || options !== undefined) {
    if (!isRecord(options) || !validChoices(options.characters) || !validChoices(options.chapters) ||
        !validChoices(options.scenes, true) || !validSearchValues(options.tags) || !validSearchValues(options.formats)) return false;
  }
  const ids = new Set<string>();
  for (const row of translations) {
    if (!isRecord(row) || !isCoreTranslation(row) || !row.segmentId.trim() || ids.has(row.segmentId) ||
        !validRevision(row.inputRevision) || !validRevision(row.translationRevision) ||
        !validRevision(row.displayOrder) || !validRevision(row.importOrder)) return false;
    ids.add(row.segmentId);
    const meta = "reviewMeta" in row ? row.reviewMeta : null;
    if (!isRecord(meta) || ![meta.chapterContextId, meta.sceneContextId].every(v => v === null || (typeof v === "string" && v.trim())) ||
        !validSearchValues(meta.tags) || !validSearchValues(meta.formats)) return false;
  }
  const hasNext = body.offset + translations.length < body.total;
  const next = body.nextSegmentId;
  if (hasNext ? typeof next !== "string" || !next.trim() || ids.has(next) : next !== undefined) return false;
  const expected = request.offset < body.total ? request.offset :
    Math.floor(Math.max(0, body.total - 1) / request.limit) * request.limit;
  return request.anchorSegmentId && ids.has(request.anchorSegmentId)
    ? body.offset % request.limit === 0 : body.offset === expected;
}

export async function searchTranslations(config: CoreClientConfig, request: SearchRequest): Promise<ReviewSearchResult> {
  const body = await requestJson(config, "/api/projects/translations/search", {
    method: "POST", body: JSON.stringify(request)
  });
  if (!validReviewSearch(body, request)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }
  return body;
}

export async function listTranslations(
  config: CoreClientConfig,
  request: CoreTranslationListRequest
): Promise<CoreTranslationListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translations/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        limit: request.limit ?? 50,
        offset: request.offset ?? 0,
        status: request.status
      })
    });
  } catch (error) {
    throw normalizeTranslationError(error);
  }

  if (!isTranslationListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export type TranslationHistoryEntry = {
  id: number;
  translatedText: string | null;
  translationStatus: CoreTranslationStatus;
  replacedAtMs: number;
};

function validRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isHistoryEntry(entry: unknown): entry is TranslationHistoryEntry {
  return isRecord(entry) && validRevision(entry.id) && entry.id > 0 &&
    (typeof entry.translatedText === "string" || entry.translatedText === null) &&
    isCoreTranslationStatus(entry.translationStatus) && validRevision(entry.replacedAtMs);
}

type HistoryRow = { projectPath: string; segmentId: string };

export async function translationHistory(
  config: CoreClientConfig, request: HistoryRow & { beforeId?: number }
): Promise<{ entries: TranslationHistoryEntry[]; hasMore: boolean }> {
  const body: unknown = await requestJson(config, "/api/projects/translations/history", {
    method: "POST", body: JSON.stringify(request)
  });
  if (!isRecord(body) || !Array.isArray(body.entries) || !body.entries.every(isHistoryEntry) ||
      typeof body.hasMore !== "boolean") {
    throw new CoreClientError("Invalid translation history", "invalid_response");
  }
  return { entries: body.entries, hasMore: body.hasMore };
}

export async function restoreTranslation(
  config: CoreClientConfig, request: HistoryRow & { historyId: number; expectedRevision: number; expectedInputRevision: number }
): Promise<CoreTranslationResponse> {
  const body: unknown = await requestJson(config, "/api/projects/translations/restore", {
    method: "POST", body: JSON.stringify(request)
  });
  if (!isTranslationWriteResponse(body, request)) {
    throw new CoreClientError("Invalid restored translation", "invalid_response");
  }
  return body;
}

export async function updateTranslation(
  config: CoreClientConfig,
  request: CoreTranslationUpdateRequest
): Promise<CoreTranslationResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/translations/update", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        segmentId: request.segmentId,
        translatedText: request.translatedText,
        translationStatus: request.translationStatus,
        expectedInputRevision: request.expectedInputRevision,
        resolveUnknownRunId: request.resolveUnknownRunId,
        expectedRevision: request.expectedRevision
      })
    });
  } catch (error) {
    throw normalizeTranslationError(error);
  }

  if (!isTranslationWriteResponse(body, request)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function exportPreview(
  config: CoreClientConfig,
  request: CoreExportPreviewRequest
): Promise<CoreExportPreviewResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/export/preview", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        format: request.format ?? "csv",
        readiness: request.readiness ?? "reviewed_only",
        externalToolMode: request.externalToolMode ?? false,
        includeSourcePath: request.includeSourcePath === true,
        tabularPreset: request.tabularPreset ?? null,
        columnNameOverrides: request.columnNameOverrides ?? null
      })
    });
  } catch (error) {
    throw normalizeExportError(error);
  }

  if (!isExportPreviewResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function exportWrite(
  config: CoreClientConfig,
  request: CoreExportWriteRequest
): Promise<CoreExportWriteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/export/write", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        format: request.format ?? "csv",
        readiness: request.readiness ?? "reviewed_only",
        externalToolMode: request.externalToolMode ?? false,
        includeSourcePath: request.includeSourcePath === true,
        tabularPreset: request.tabularPreset ?? null,
        columnNameOverrides: request.columnNameOverrides ?? null
      })
    });
  } catch (error) {
    throw normalizeExportError(error);
  }

  if (!isExportWriteResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function listExportPresets(
  config: CoreClientConfig,
  request: CoreExportPresetListRequest
): Promise<CoreExportPresetListResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/export-presets/list", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath
      })
    });
  } catch (error) {
    throw normalizeExportPresetError(error);
  }

  if (!isExportPresetListResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function saveExportPreset(
  config: CoreClientConfig,
  request: CoreExportPresetSaveRequest
): Promise<CoreExportPresetSaveResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/export-presets/save", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        presetId: request.presetId ?? null,
        displayName: request.displayName,
        basePreset: request.basePreset,
        columnNameOverrides: request.columnNameOverrides
      })
    });
  } catch (error) {
    throw normalizeExportPresetError(error);
  }

  if (!isExportPresetSaveResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

export async function deleteExportPreset(
  config: CoreClientConfig,
  request: CoreExportPresetDeleteRequest
): Promise<CoreExportPresetDeleteResponse> {
  let body: unknown;

  try {
    body = await requestJson(config, "/api/projects/export-presets/delete", {
      method: "POST",
      body: JSON.stringify({
        projectPath: request.projectPath,
        presetId: request.presetId
      })
    });
  } catch (error) {
    throw normalizeExportPresetError(error);
  }

  if (!isExportPresetDeleteResponse(body)) {
    throw new CoreClientError("Core APIの応答形式が不正です", "invalid_response");
  }

  return body;
}

async function requestJson(
  config: CoreClientConfig,
  path: string,
  init: CoreRequestInit
): Promise<unknown> {
  const baseUrl = config.baseUrl.trim().replace(/\/+$/, "");
  const token = config.token.trim();

  if (!baseUrl) {
    throw new CoreClientError("接続URLを設定してください", "missing_base_url");
  }

  if (!token) {
    throw new CoreClientError("接続トークンを設定してください", "missing_token");
  }

  const requestId = ++coreRequestSequence;
  const requestKind = classifyRequestKind(path);
  const diagnosticBase = {
    requestId,
    requestKind,
    method: init.method,
    path,
    endpoint: safeUrlHostPort(baseUrl)
  };
  const dedupeKey = readRequestDedupeKey(baseUrl, token, path, init);
  const shouldQueueReadOnlyRequest = isQueuedReadOnlyRequest(path, init);
  const runRequest = () =>
    shouldQueueReadOnlyRequest
      ? enqueueReadOnlyRequest(diagnosticBase, () => requestJsonOnce(baseUrl, path, token, init, diagnosticBase))
      : requestJsonOnce(baseUrl, path, token, init, diagnosticBase);

  if (dedupeKey) {
    const pendingRequest = pendingReadRequests.get(dedupeKey);

    if (pendingRequest) {
      logDiagnostic("core.request.deduped", diagnosticBase);
      return pendingRequest;
    }

    const requestPromise = runRequest()
      .finally(() => {
        if (pendingReadRequests.get(dedupeKey) === requestPromise) {
          pendingReadRequests.delete(dedupeKey);
        }
      });
    pendingReadRequests.set(dedupeKey, requestPromise);
    return requestPromise;
  }

  return runRequest();
}

function enqueueReadOnlyRequest<T>(
  diagnosticBase: CoreRequestDiagnostic,
  task: () => Promise<T>
): Promise<T> {
  if (activeReadOnlyRequests < MAX_CONCURRENT_READ_ONLY_REQUESTS) {
    activeReadOnlyRequests += 1;
    logDiagnostic("core.request.queue.start", {
      ...diagnosticBase,
      activeReadOnlyRequests,
      queueDepth: readOnlyRequestQueue.length,
      maxConcurrentReadOnlyRequests: MAX_CONCURRENT_READ_ONLY_REQUESTS
    });
    return runReadOnlyRequest(task, diagnosticBase);
  }

  return new Promise<T>((resolve, reject) => {
    const queueDepth = readOnlyRequestQueue.push({
      task: task as () => Promise<unknown>,
      resolve: resolve as (value: unknown) => void,
      reject,
      diagnosticBase
    });

    logDiagnostic("core.request.queued", {
      ...diagnosticBase,
      activeReadOnlyRequests,
      queueDepth,
      maxConcurrentReadOnlyRequests: MAX_CONCURRENT_READ_ONLY_REQUESTS
    });
  });
}

function runReadOnlyRequest<T>(
  task: () => Promise<T>,
  diagnosticBase: CoreRequestDiagnostic
): Promise<T> {
  return Promise.resolve()
    .then(task)
    .finally(() => {
      activeReadOnlyRequests = Math.max(0, activeReadOnlyRequests - 1);
      logDiagnostic("core.request.queue.finished", {
        ...diagnosticBase,
        activeReadOnlyRequests,
        queueDepth: readOnlyRequestQueue.length,
        maxConcurrentReadOnlyRequests: MAX_CONCURRENT_READ_ONLY_REQUESTS
      });
      drainReadOnlyRequestQueue();
    });
}

function drainReadOnlyRequestQueue(): void {
  while (
    activeReadOnlyRequests < MAX_CONCURRENT_READ_ONLY_REQUESTS &&
    readOnlyRequestQueue.length > 0
  ) {
    const next = readOnlyRequestQueue.shift();

    if (!next) {
      return;
    }

    activeReadOnlyRequests += 1;
    logDiagnostic("core.request.dequeued", {
      ...next.diagnosticBase,
      activeReadOnlyRequests,
      queueDepth: readOnlyRequestQueue.length,
      maxConcurrentReadOnlyRequests: MAX_CONCURRENT_READ_ONLY_REQUESTS
    });

    void runReadOnlyRequest(next.task, next.diagnosticBase).then(next.resolve, next.reject);
  }
}

async function requestJsonOnce(
  baseUrl: string,
  path: string,
  token: string,
  init: CoreRequestInit,
  diagnosticBase: CoreRequestDiagnostic
): Promise<unknown> {
  logDiagnostic("core.request.start", diagnosticBase);

  let response: Response;

  try {
    response = await fetchCoreJson(baseUrl, path, token, init);
  } catch {
    warnDiagnostic("core.request.network_error", diagnosticBase);
    throw new CoreClientError("アプリ内部の接続先に接続できません", "network_error");
  }

  const body = await parseJsonResponse(response);

  if (!response.ok) {
    const apiError = isApiErrorBody(body) ? body : null;
    const code = apiError?.error ?? (response.status === 401 ? "unauthorized" : "http_error");
    const message =
      code === "core_busy"
        ? "Coreが処理中です。少し待ってから再試行してください。"
        : response.status === 401
          ? "認証に失敗しました"
          : apiError?.message ?? "アプリ内部APIでエラーが発生しました";
    warnDiagnostic("core.request.http_error", {
      ...diagnosticBase,
      status: response.status,
      code
    });
    throw new CoreClientError(message, code, response.status);
  }

  logDiagnostic("core.request.success", {
    ...diagnosticBase,
    status: response.status
  });
  return body;
}

async function fetchCoreJson(
  baseUrl: string,
  path: string,
  token: string,
  init: CoreRequestInit
): Promise<Response> {
  if (isTauriRuntime()) {
    const active = await readTauriCoreConnection();
    if (active?.status !== "connected" || active.baseUrl !== baseUrl || active.token !== token) {
      throw new CoreClientError("Core接続を確認できません", "core_unavailable");
    }
  }
  return fetch(`${baseUrl}${path}`, {
    redirect: "error",
    method: init.method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: init.body
  });
}

function isQueuedReadOnlyRequest(path: string, init: CoreRequestInit): boolean {
  if (init.method === "GET") {
    return path === "/api/health" || path === "/api/dev/last-project/get";
  }

  if (init.method !== "POST") {
    return false;
  }

  return path === "/api/projects/dashboard/summary" || path === "/api/projects/translations/search" || path.endsWith("/list");
}

function classifyRequestKind(path: string): CoreRequestKind {
  if (path === "/api/health") {
    return "connection";
  }

  if (path.startsWith("/api/dev/last-project/") || path === "/api/projects/dashboard/summary") {
    return "background";
  }

  if (path === "/api/projects/translations/search" || path.endsWith("/list")) {
    return "auxiliary";
  }

  return "primary";
}

function readRequestDedupeKey(
  baseUrl: string,
  token: string,
  path: string,
  init: CoreRequestInit
): string | null {
  if (
    path !== "/api/health" &&
    path !== "/api/dev/last-project/get" &&
    path !== "/api/projects/dashboard/summary" &&
    !path.endsWith("/list")
  ) {
    return null;
  }

  // This key is memory-only and must never be included in diagnostics or preferences.
  return JSON.stringify([baseUrl, token, init.method, path, init.body ?? ""]);
}

async function parseJsonResponse(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new CoreClientError("アプリ内部APIの応答形式が不正です", "invalid_json_response", response.status);
  }
}

function isApiErrorBody(value: unknown): value is { error: string; message?: string } {
  return isRecord(value) && typeof value.error === "string";
}

function isHealthResponse(value: unknown): value is CoreHealthResponse {
  return (
    isRecord(value) &&
    value.status === "ok" &&
    typeof value.version === "string" &&
    typeof value.mode === "string"
  );
}

function isProjectResponse(value: unknown): value is CoreProjectResponse {
  return isRecord(value) && isProjectDto(value.project);
}

function isDashboardSummaryResponse(value: unknown): value is CoreDashboardSummaryResponse {
  const translationStatusCounts =
    isRecord(value) && isRecord(value.translationStatusCounts) ? value.translationStatusCounts : null;

  return (
    isRecord(value) &&
    typeof value.segmentCount === "number" &&
    translationStatusCounts !== null &&
    translationStatusKeys.every((status) => typeof translationStatusCounts[status] === "number") &&
    typeof value.characterCount === "number" &&
    typeof value.relationCount === "number" &&
    typeof value.glossaryCount === "number" &&
    typeof value.workContextCount === "number" &&
    typeof value.importCount === "number" &&
    (typeof value.latestImportName === "string" || value.latestImportName === null) &&
    (typeof value.latestImportSegments === "number" || value.latestImportSegments === null) &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === false
  );
}

function isLastProjectResponse(value: unknown): value is CoreLastProjectResponse {
  return (
    isRecord(value) &&
    (typeof value.lastProjectPath === "string" || value.lastProjectPath === null) &&
    (typeof value.updatedAt === "string" || value.updatedAt === null)
  );
}

function isProjectDto(value: unknown): value is CoreProjectDto {
  return (
    isRecord(value) &&
    typeof value.projectId === "string" &&
    typeof value.displayName === "string" &&
    typeof value.projectPath === "string" &&
    typeof value.sourceLanguage === "string" &&
    typeof value.targetLanguage === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isSegmentListResponse(value: unknown): value is CoreSegmentListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.segments) &&
    typeof value.total === "number" &&
    typeof value.projectTotal === "number" &&
    typeof value.limit === "number" &&
    typeof value.offset === "number" &&
    value.segments.every(isCoreSegment)
  );
}

function isSegmentReorderResponse(value: unknown): value is CoreSegmentReorderResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.segments) &&
    value.segments.every(isCoreSegment) &&
    typeof value.total === "number" &&
    value.order === "display_order"
  );
}

function isTxtImportResponse(value: unknown): value is CoreTxtImportResponse {
  return isImportResponseWithFormat(value, "txt");
}

function isMarkdownImportResponse(value: unknown): value is CoreMarkdownImportResponse {
  return isImportResponseWithFormat(value, "markdown");
}

function isPoImportResponse(value: unknown): value is CorePoImportResponse {
  return (
    isImportResponseWithFormat(value, "po") &&
    isRecord(value) &&
    typeof value.skippedHeaderEntries === "number" &&
    typeof value.skippedObsoleteEntries === "number" &&
    typeof value.skippedPluralEntries === "number" &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === true
  );
}

function isXliff12ImportResponse(value: unknown): value is CoreXliff12ImportResponse {
  return (
    isImportResponseWithFormat(value, "xliff12") &&
    isRecord(value) &&
    typeof value.skippedEmptySource === "number" &&
    typeof value.skippedUnsupportedUnits === "number" &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === true
  );
}

function isXliff20ImportResponse(value: unknown): value is CoreXliff20ImportResponse {
  return (
    isImportResponseWithFormat(value, "xliff20") &&
    isRecord(value) &&
    typeof value.skippedEmptySource === "number" &&
    typeof value.skippedUnsupportedUnits === "number" &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === true
  );
}

function isTbxImportResponse(value: unknown): value is CoreTbxImportResponse {
  return (
    isRecord(value) &&
    typeof value.sourceFileName === "string" &&
    typeof value.termsCreated === "number" &&
    typeof value.skippedDuplicateTerms === "number" &&
    typeof value.skippedMissingSourceTerm === "number" &&
    typeof value.skippedUnsupportedEntries === "number" &&
    typeof value.fallbackLanguagePairs === "number" &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === true &&
    value.trace.segmentsCreated === 0
  );
}

function isTabularImportPreviewResponse(value: unknown): value is CoreTabularImportPreviewResponse {
  return (
    isRecord(value) &&
    (value.format === "csv" || value.format === "tsv") &&
    typeof value.sourceFileName === "string" &&
    typeof value.hasHeader === "boolean" &&
    Array.isArray(value.columns) &&
    value.columns.every(
      (column) => isRecord(column) && typeof column.index === "number" && typeof column.name === "string"
    ) &&
    Array.isArray(value.sampleRows) &&
    value.sampleRows.every(
      (row) =>
        isRecord(row) &&
        typeof row.rowNumber === "number" &&
        Array.isArray(row.cells) &&
        row.cells.every((cell) => typeof cell === "string")
    ) &&
    typeof value.totalDataRows === "number" &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === false
  );
}

function isTabularImportResponse(value: unknown): value is CoreTabularImportResponse {
  return (
    isImportResponseWithFormat(value, "csv", "tsv") &&
    isRecord(value) &&
    typeof value.skippedRows === "number" &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === true
  );
}

function isImportResponseWithFormat(value: unknown, ...formats: Array<"txt" | "markdown" | "csv" | "tsv" | "po" | "xliff12" | "xliff20">): boolean {
  return (
    isRecord(value) &&
    isRecord(value.importJob) &&
    typeof value.importJob.id === "string" &&
    typeof value.importJob.projectId === "string" &&
    typeof value.importJob.sourceFileName === "string" &&
    formats.includes(value.importJob.format as "txt" | "markdown" | "csv" | "tsv" | "po" | "xliff12" | "xliff20") &&
    typeof value.importJob.status === "string" &&
    typeof value.importJob.totalSegments === "number" &&
    typeof value.importJob.createdAt === "string" &&
    typeof value.importJob.updatedAt === "string" &&
    typeof value.segmentsCreated === "number"
  );
}

function isImportJobListResponse(value: unknown): value is CoreImportJobListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.imports) &&
    value.imports.every(isCoreImportJob) &&
    typeof value.total === "number"
  );
}

function isCoreImportJob(value: unknown): value is CoreImportJobDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    typeof value.sourceFileName === "string" &&
    (typeof value.sourceFilePath === "string" || value.sourceFilePath === null) &&
    typeof value.format === "string" &&
    typeof value.status === "string" &&
    typeof value.totalSegments === "number" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (typeof value.errorMessage === "string" || value.errorMessage === null)
  );
}

function isSegmentUpdateResponse(value: unknown): value is CoreSegmentUpdateResponse {
  return isRecord(value) && isCoreSegment(value.segment);
}

function isCharacterListResponse(value: unknown): value is CoreCharacterListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.characters) &&
    value.characters.every(isCoreCharacter) &&
    typeof value.total === "number"
  );
}

function isCharacterResponse(value: unknown): value is CoreCharacterResponse {
  return isRecord(value) && isCoreCharacter(value.character);
}

function isCharacterDeleteResponse(value: unknown): value is CoreCharacterDeleteResponse {
  return (
    isRecord(value) &&
    typeof value.deletedCharacterId === "string" &&
    isPersistedNoProviderTrace(value.trace)
  );
}

function isGlossaryListResponse(value: unknown): value is CoreGlossaryListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.glossary) &&
    value.glossary.every(isCoreGlossaryTerm) &&
    typeof value.total === "number"
  );
}

function isGlossaryResponse(value: unknown): value is CoreGlossaryResponse {
  return isRecord(value) && isCoreGlossaryTerm(value.glossaryTerm);
}

function isGlossaryDeleteResponse(value: unknown): value is CoreGlossaryDeleteResponse {
  return (
    isRecord(value) &&
    typeof value.deletedGlossaryTermId === "string" &&
    isPersistedNoProviderTrace(value.trace)
  );
}

function isRelationListResponse(value: unknown): value is CoreRelationListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.relations) &&
    value.relations.every(isCoreRelation) &&
    typeof value.total === "number"
  );
}

function isRelationResponse(value: unknown): value is CoreRelationResponse {
  return isRecord(value) && isCoreRelation(value.relation);
}

function isRelationDeleteResponse(value: unknown): value is CoreRelationDeleteResponse {
  return (
    isRecord(value) &&
    typeof value.deletedRelationId === "string" &&
    isPersistedNoProviderTrace(value.trace)
  );
}

function isWorkContextListResponse(value: unknown): value is CoreWorkContextListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.workContexts) &&
    value.workContexts.every(isCoreWorkContext) &&
    typeof value.total === "number"
  );
}

function isWorkContextResponse(value: unknown): value is CoreWorkContextResponse {
  return isRecord(value) && isCoreWorkContext(value.workContext);
}

function isWorkContextDeleteResponse(value: unknown): value is CoreWorkContextDeleteResponse {
  return (
    isRecord(value) &&
    typeof value.deletedWorkContextId === "string" &&
    isPersistedNoProviderTrace(value.trace)
  );
}

function isTranslationListResponse(value: unknown): value is CoreTranslationListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.translations) &&
    value.translations.every(isCoreTranslation) &&
    typeof value.total === "number"
  );
}

function isTranslationWriteResponse(
  value: unknown,
  request: Pick<CoreTranslationUpdateRequest, "segmentId" | "expectedInputRevision" | "expectedRevision">
): value is CoreTranslationResponse {
  if (!isRecord(value) || !isCoreTranslation(value.translation)) return false;
  const saved = value.translation;
  // A translation write cannot change the input. Identical saves may keep the same revision.
  return saved.segmentId === request.segmentId &&
    validRevision(saved.inputRevision) && saved.inputRevision === request.expectedInputRevision &&
    validRevision(saved.translationRevision) && saved.translationRevision >= request.expectedRevision;
}

function isExportPreviewResponse(value: unknown): value is CoreExportPreviewResponse {
  const record = isRecord(value) ? value : null;

  return (
    record !== null &&
    isExportSummary(value) &&
    isRecord(record.trace) &&
    record.trace.willWriteFile === false &&
    record.trace.persisted === false
  );
}

function isExportWriteResponse(value: unknown): value is CoreExportWriteResponse {
  const record = isRecord(value) ? value : null;

  return (
    record !== null &&
    isExportSummary(value) &&
    typeof record.outputPath === "string" &&
    typeof record.fileName === "string" &&
    typeof record.bytesWritten === "number" &&
    typeof record.exportedAt === "string" &&
    isRecord(record.trace) &&
    record.trace.wroteFile === true &&
    record.trace.outputDirectory === "exports"
  );
}

function isExportPresetListResponse(value: unknown): value is CoreExportPresetListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.presets) &&
    value.presets.every(isCustomExportPreset) &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === false
  );
}

function isExportPresetSaveResponse(value: unknown): value is CoreExportPresetSaveResponse {
  return (
    isRecord(value) &&
    isCustomExportPreset(value.preset) &&
    isRecord(value.trace) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === true
  );
}

function isExportPresetDeleteResponse(value: unknown): value is CoreExportPresetDeleteResponse {
  return (
    isRecord(value) &&
    typeof value.deletedPresetId === "string" &&
    isPersistedNoProviderTrace(value.trace)
  );
}

function isPersistedNoProviderTrace(value: unknown): value is { providerCalled: false; persisted: true } {
  return isRecord(value) && value.providerCalled === false && value.persisted === true;
}

function isCustomExportPreset(value: unknown): value is CoreCustomExportPreset {
  return (
    isRecord(value) &&
    typeof value.presetId === "string" &&
    typeof value.displayName === "string" &&
    isCustomExportPresetBase(value.basePreset) &&
    value.formatFamily === "csv_tsv" &&
    isStringRecord(value.columnNameOverrides) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isCustomExportPresetBase(value: unknown): value is CoreCustomExportPresetBase {
  return value === "standard" || value === "external_tool_metadata" || isCoreTabularExportPreset(value);
}

function isExportSummary(value: unknown): value is CoreExportSummary {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    (value.format === "csv" || value.format === "tsv" || value.format === "markdown" || value.format === "po" || value.format === "xliff12" || value.format === "xliff20" || value.format === "tbx" || value.format === "tmx") &&
    (value.readiness === "reviewed_only" || value.readiness === "reviewed_and_machine") &&
    typeof value.externalToolMode === "boolean" &&
    (value.tabularPreset === undefined || value.tabularPreset === null || isCoreTabularExportPreset(value.tabularPreset)) &&
    typeof value.totalSegments === "number" &&
    typeof value.exportableCount === "number" &&
    typeof value.skippedCount === "number" &&
    isNumberRecord(value.skippedByStatus) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isExportWarning)
  );
}

function isCoreTabularExportPreset(value: unknown): value is CoreTabularExportPreset {
  return (
    value === "milfiyu_standard" ||
    value === "generic_localization" ||
    value === "game_ui" ||
    value === "visual_novel_dialogue" ||
    value === "review_sheet" ||
    value === "cat_review" ||
    value === "tms_generic" ||
    value === "xliff_like" ||
    value === "po_gettext_like"
  );
}

function isExportWarning(value: unknown): value is CoreExportWarning {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    (value.severity === "info" || value.severity === "warning" || value.severity === "error") &&
    typeof value.message === "string"
  );
}

function isContextPreviewResponse(value: unknown): value is CoreContextPreviewResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    Array.isArray(value.selectedSegments) &&
    value.selectedSegments.every(isContextPreviewSegment) &&
    Array.isArray(value.surroundingSegments) &&
    value.surroundingSegments.every(isContextPreviewSegment) &&
    Array.isArray(value.involvedCharacters) &&
    value.involvedCharacters.every(isContextPreviewCharacter) &&
    (value.nameConflicts === undefined || (Array.isArray(value.nameConflicts) &&
      value.nameConflicts.every(c => isRecord(c) && typeof c.source === "string" && c.source.trim() &&
        typeof c.target === "string" && c.target.trim() && typeof c.glossaryTarget === "string" &&
        c.glossaryTarget.trim() && c.target !== c.glossaryTarget))) &&
    Array.isArray(value.segmentCharacterBindings) &&
    value.segmentCharacterBindings.every(isContextPreviewBinding) &&
    Array.isArray(value.matchedRelations) &&
    value.matchedRelations.every(isContextPreviewRelation) &&
    Array.isArray(value.glossaryHits) &&
    value.glossaryHits.every(isContextPreviewGlossaryHit) &&
    Array.isArray(value.matchedWorkContexts) &&
    value.matchedWorkContexts.every(isContextPreviewWorkContext) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isContextPreviewWarning) &&
    Array.isArray(value.contextSummary) &&
    value.contextSummary.every((item) => typeof item === "string") &&
    isContextPreviewTrace(value.trace)
  );
}

function isMockTranslationResponse(value: unknown): value is CoreMockTranslationResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    Array.isArray(value.segmentOrder) &&
    value.segmentOrder.every((segmentId) => typeof segmentId === "string") &&
    isRecord(value.translationsBySegmentId) &&
    Object.values(value.translationsBySegmentId).every(isMockTranslationSegmentResult) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isMockTranslationWarning) &&
    isMockTranslationTrace(value.trace)
  );
}

function isCoreLayerRoutingSegmentType(value: unknown): value is CoreSegmentType {
  return value === "unknown" || value === "dialogue" || value === "narration" ||
    value === "choice" || value === "system";
}

function isLayerRoutingRef(value: unknown): value is CoreLayerRoutingRef {
  return isRecord(value) && typeof value.id === "string" && typeof value.label === "string";
}

function isSegmentLayerApplication(value: unknown): value is CoreSegmentLayerApplication {
  return isRecord(value) && typeof value.referenceSegmentId === "string" &&
    isCoreLayerRoutingSegmentType(value.segmentType) && typeof value.mappingStatus === "string" &&
    (typeof value.speakerId === "string" || value.speakerId === null) &&
    (typeof value.listenerId === "string" || value.listenerId === null) &&
    (typeof value.characterVoiceId === "string" || value.characterVoiceId === null) &&
    (value.voiceBinding === "none" || value.voiceBinding === "provisional" || value.voiceBinding === "confirmed") &&
    (value.voiceBinding === "none") === (value.characterVoiceId === null) &&
    (value.characterVoiceId === null || value.characterVoiceId === value.speakerId) &&
    (value.voiceBinding !== "confirmed" || value.mappingStatus === "confirmed" || value.mappingStatus === "manual_fixed") &&
    (value.segmentType !== "narration" || (value.characterVoiceId === null && Array.isArray(value.relationIndexes) && value.relationIndexes.length === 0)) &&
    [value.relationIndexes, value.backgroundWorkContextIndexes, value.localWorkContextIndexes, value.glossaryIndexes]
      .every(indexes => Array.isArray(indexes) && indexes.every(index => typeof index === "number" && Number.isSafeInteger(index) && index >= 0));
}

function isLayerRoutingSegment(value: unknown): value is CoreLayerRoutingSegment {
  return isRecord(value) &&
    typeof value.segmentId === "string" &&
    typeof value.displayOrderNumber === "number" && Number.isInteger(value.displayOrderNumber) && value.displayOrderNumber >= 1 &&
    isCoreLayerRoutingSegmentType(value.segmentType) &&
    typeof value.mappingStatus === "string" &&
    (typeof value.speakerId === "string" || value.speakerId === null) &&
    (typeof value.listenerId === "string" || value.listenerId === null) &&
    typeof value.speakerCardInSharedContext === "boolean" &&
    (value.promptApplication === undefined || (isSegmentLayerApplication(value.promptApplication) &&
      value.promptApplication.referenceSegmentId === value.segmentId &&
      value.promptApplication.segmentType === value.segmentType &&
      value.promptApplication.mappingStatus === value.mappingStatus &&
      value.promptApplication.speakerId === value.speakerId && value.promptApplication.listenerId === value.listenerId)) &&
    [value.matchingRelationIds, value.otherCharacterCardIds, value.otherRelationIds,
      value.matchingWorkContextIds, value.otherWorkContextIds,
      value.matchingGlossaryIds, value.otherGlossaryIds].every(
        (ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string")
      );
}

function isLayerRoutingDiagnostic(value: unknown): value is CoreLayerRoutingDiagnostic {
  if (!isRecord(value)) return false;
  const { sharedCharacterCards, sharedDirectedRelations, sharedWorkContexts, sharedGlossaryHits } = value;
  return Array.isArray(sharedCharacterCards) && sharedCharacterCards.every(isLayerRoutingRef) &&
    Array.isArray(sharedDirectedRelations) && sharedDirectedRelations.every(isLayerRoutingRef) &&
    Array.isArray(sharedWorkContexts) && sharedWorkContexts.every(isLayerRoutingRef) &&
    Array.isArray(sharedGlossaryHits) && sharedGlossaryHits.every(isLayerRoutingRef) &&
    Array.isArray(value.segments) && value.segments.every(isLayerRoutingSegment) &&
    value.segments.every(segment => {
      const application = segment.promptApplication;
      return !application || (
        (application.characterVoiceId === null || sharedCharacterCards.some(card => card.id === application.characterVoiceId)) &&
        application.relationIndexes.every(index => index < sharedDirectedRelations.length && segment.matchingRelationIds.includes(sharedDirectedRelations[index].id)) &&
        [...application.backgroundWorkContextIndexes, ...application.localWorkContextIndexes].every(index => index < sharedWorkContexts.length && segment.matchingWorkContextIds.includes(sharedWorkContexts[index].id)) &&
        application.glossaryIndexes.every(index => index < sharedGlossaryHits.length && segment.matchingGlossaryIds.includes(sharedGlossaryHits[index].id))
      );
    });
}

function isTranslationContextEstimateResponse(value: unknown): value is CoreTranslationContextEstimateResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    Array.isArray(value.segmentOrder) &&
    value.segmentOrder.every((segmentId) => typeof segmentId === "string") &&
    isRecord(value.estimate) &&
    typeof value.estimate.tokenBudget === "number" &&
    (value.estimate.budgetSource === "default" || value.estimate.budgetSource === "request") &&
    typeof value.estimate.totalEstimatedTokens === "number" &&
    isTranslationContextEstimateStatus(value.estimate.status) &&
    typeof value.estimate.percentOfBudget === "number" &&
    Array.isArray(value.estimate.buckets) &&
    value.estimate.buckets.every(isTranslationContextEstimateBucket) &&
    Array.isArray(value.estimate.recommendations) &&
    value.estimate.recommendations.every((recommendation) => typeof recommendation === "string") &&
    (value.layerRouting === undefined || isLayerRoutingDiagnostic(value.layerRouting)) &&
    isRecord(value.trace) &&
    typeof value.trace.generatedAt === "string" &&
    isCoreTranslationProfile(value.trace.translationProfile) &&
    typeof value.trace.selectedSegmentCount === "number" &&
    typeof value.trace.surroundingSegmentCount === "number" &&
    value.trace.selectedOrder === "display_order" &&
    value.trace.tokenizer === "heuristic" &&
    value.trace.providerCalled === false &&
    value.trace.persisted === false
  );
}

function isTranslationContextEstimateBucket(value: unknown): value is CoreTranslationContextEstimateBucket {
  return (
    isRecord(value) &&
    isTranslationContextEstimateBucketKey(value.key) &&
    typeof value.label === "string" &&
    typeof value.estimatedTokens === "number" &&
    typeof value.characterCount === "number"
  );
}

function isTranslationContextEstimateBucketKey(value: unknown): value is CoreTranslationContextEstimateBucket["key"] {
  return (
    value === "selected_source_segments" ||
    value === "surrounding_context" ||
    value === "work_context" ||
    value === "character_cards" ||
    value === "relation_cards" ||
    value === "glossary_hits" ||
    value === "layer_applications" ||
    value === "prompt_instructions" ||
    value === "provider_prompt_overhead" ||
    value === "provider_response_overhead" ||
    value === "expected_output_json"
  );
}

function isTranslationContextEstimateStatus(value: unknown): value is CoreTranslationContextEstimateStatus {
  return value === "ok" || value === "caution" || value === "warning" || value === "too_large";
}

function isTranslationRunPlanPreviewResponse(value: unknown): value is CoreTranslationRunPlanPreviewResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    isNumberRecord(value.inputRevisions) && !Array.isArray(value.inputRevisions) &&
    isNumberRecord(value.revisions) && !Array.isArray(value.revisions) &&
    isRecord(value.runPlan) &&
    typeof value.runPlan.totalTargetSegments === "number" &&
    typeof value.runPlan.batchSize === "number" &&
    typeof value.runPlan.batchCount === "number" &&
    isNumberRecord(value.runPlan.excludedCountsByStatus) &&
    Array.isArray(value.runPlan.batches) &&
    value.runPlan.batches.every(isTranslationRunPlanBatch) &&
    isRecord(value.trace) &&
    typeof value.trace.generatedAt === "string" &&
    isCoreTranslationProfile(value.trace.translationProfile) &&
    value.trace.selectedOrder === "display_order" &&
    isTranslationRunPlanTargetMode(value.trace.targetMode) &&
    value.trace.providerCalled === false &&
    value.trace.persisted === false
  );
}

function isTranslationRunPlanBatch(value: unknown): value is CoreTranslationRunPlanBatch {
  return (
    isRecord(value) &&
    typeof value.batchIndex === "number" &&
    Array.isArray(value.segmentIds) &&
    value.segmentIds.every((segmentId) => typeof segmentId === "string") &&
    typeof value.displayOrderStart === "number" &&
    typeof value.displayOrderEnd === "number" &&
    isRecord(value.sourcePreview) &&
    typeof value.sourcePreview.first === "string" &&
    typeof value.sourcePreview.last === "string" &&
    typeof value.estimatedTokens === "number" &&
    isTranslationContextEstimateStatus(value.estimateStatus) &&
    (typeof value.warning === "string" || value.warning === null)
  );
}

function isTranslationRunPlanTargetMode(value: unknown): value is CoreTranslationRunPlanPreviewResponse["trace"]["targetMode"] {
  return value === "segmentIds" || value === "range" || value === "untranslated" || value === "filtered";
}

function isTranslationRunExecuteResponse(value: unknown): value is CoreTranslationRunExecuteResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    isRecord(value.runSummary) &&
    typeof value.runSummary.totalTargetSegments === "number" &&
    typeof value.runSummary.batchCount === "number" &&
    typeof value.runSummary.succeededBatches === "number" &&
    typeof value.runSummary.failedBatches === "number" &&
    typeof value.runSummary.savedSegments === "number" &&
    typeof value.runSummary.skippedSegments === "number" &&
    typeof value.runSummary.failedSegments === "number" &&
    Array.isArray(value.batchResults) &&
    value.batchResults.every(isTranslationRunExecuteBatchResult) &&
    isRecord(value.trace) &&
    typeof value.trace.generatedAt === "string" &&
    isCoreTranslationProfile(value.trace.translationProfile) &&
    value.trace.selectedOrder === "display_order" &&
    isTranslationRunPlanTargetMode(value.trace.targetMode) &&
    typeof value.trace.providerCalled === "boolean" &&
    typeof value.trace.persisted === "boolean" &&
    typeof value.trace.persistedRunMetadata === "boolean" &&
    value.trace.persistedPrompts === false &&
    value.trace.persistedRawProviderResponses === false &&
    value.trace.apiKeyPersisted === false &&
    optionalRunExecutionQa(value.qa, value.batchResults, value.runSummary.totalTargetSegments)
  );
}

function isTranslationRunExecuteBatchResult(value: unknown): value is CoreTranslationRunExecuteBatchResult {
  return (
    isRecord(value) &&
    typeof value.batchIndex === "number" &&
    Array.isArray(value.segmentIds) &&
    value.segmentIds.every((segmentId) => typeof segmentId === "string") &&
    typeof value.displayOrderStart === "number" &&
    typeof value.displayOrderEnd === "number" &&
    (value.status === "saved" || value.status === "failed") &&
    Array.isArray(value.savedSegmentIds) &&
    value.savedSegmentIds.every((segmentId) => typeof segmentId === "string") &&
    Array.isArray(value.skippedSegmentIds) &&
    value.skippedSegmentIds.every((segmentId) => typeof segmentId === "string") &&
    Array.isArray(value.failedSegmentIds) &&
    value.failedSegmentIds.every((segmentId) => typeof segmentId === "string") &&
    (value.error === null ||
      (isRecord(value.error) && typeof value.error.code === "string" && typeof value.error.message === "string"))
  );
}

function isCoreTranslationProfile(value: unknown): value is CoreTranslationProfile {
  return (
    value === "general" ||
    value === "novel" ||
    value === "visual_novel" ||
    value === "game" ||
    value === "system_ui" ||
    value === "custom"
  );
}

function isProviderTranslationResponse(value: unknown): value is CoreProviderTranslationResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    Array.isArray(value.segmentOrder) &&
    value.segmentOrder.every((segmentId) => typeof segmentId === "string") &&
    isRecord(value.translationsBySegmentId) &&
    (value.unknownRunId === undefined || (value.segmentOrder.length === 1 &&
      typeof value.unknownRunId === "string" && /^[a-f0-9]{32}$/i.test(value.unknownRunId))) &&
    Object.values(value.translationsBySegmentId).every(isProviderTranslationSegmentResult) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isProviderTranslationWarning) &&
    isProviderTranslationTrace(value.trace) &&
    optionalExecutionQa(value.qa, "preview", value.segmentOrder)
  );
}

function isProviderTranslationBatchResponse(value: unknown): value is CoreProviderTranslationBatchResponse {
  return (
    isRecord(value) &&
    isContextPreviewProject(value.project) &&
    Array.isArray(value.segmentOrder) &&
    value.segmentOrder.every((segmentId) => typeof segmentId === "string") &&
    Array.isArray(value.translations) &&
    value.translations.every(isProviderTranslationBatchSegmentResult) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isProviderTranslationWarning) &&
    isProviderTranslationBatchContextTrace(value.contextTrace) &&
    isProviderTranslationTrace(value.providerTrace) &&
    optionalExecutionQa(value.qa, "preview", value.segmentOrder)
  );
}

function isContextPreviewProject(value: unknown): value is CoreContextPreviewResponse["project"] {
  return (
    isRecord(value) &&
    typeof value.projectId === "string" &&
    typeof value.displayName === "string" &&
    typeof value.sourceLanguage === "string" &&
    typeof value.targetLanguage === "string"
  );
}

function isContextPreviewSegment(value: unknown): value is CoreContextPreviewSegment {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    typeof value.stableKey === "string" &&
    typeof value.sourceText === "string" &&
    isRecord(value.sourceRef) &&
    (typeof value.speakerId === "string" || value.speakerId === null) &&
    (typeof value.speakerDisplayName === "string" || value.speakerDisplayName === null) &&
    (typeof value.listenerId === "string" || value.listenerId === null) &&
    (typeof value.listenerDisplayName === "string" || value.listenerDisplayName === null) &&
    typeof value.mappingStatus === "string" &&
    (value.segmentType === undefined || isCoreLayerRoutingSegmentType(value.segmentType)) &&
    (typeof value.requestOrderIndex === "number" || value.requestOrderIndex === null) &&
    typeof value.sourceOrderIndex === "number" &&
    isContextPreviewSegmentScope(value.scope) &&
    typeof value.isTranslationTarget === "boolean"
  );
}

function isContextPreviewCharacter(value: unknown): value is CoreContextPreviewCharacter {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.displayName === "string" &&
    (typeof value.targetName === "string" || value.targetName === null) &&
    Array.isArray(value.aliases) &&
    value.aliases.every((alias) => typeof alias === "string") &&
    (typeof value.role === "string" || value.role === null) &&
    (typeof value.profile === "string" || value.profile === null) &&
    (typeof value.speechStyle === "string" || value.speechStyle === null) &&
    (typeof value.firstPerson === "string" || value.firstPerson === null) &&
    (typeof value.secondPerson === "string" || value.secondPerson === null) &&
    typeof value.status === "string" &&
    isContextStrength(value.contextStrength)
  );
}

function isContextPreviewBinding(value: unknown): value is CoreContextPreviewBinding {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    (typeof value.speakerId === "string" || value.speakerId === null) &&
    (typeof value.listenerId === "string" || value.listenerId === null)
  );
}

function isContextPreviewRelation(value: unknown): value is CoreContextPreviewRelation {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.speakerCharacterId === "string" &&
    typeof value.listenerCharacterId === "string" &&
    (typeof value.speakerDisplayName === "string" || value.speakerDisplayName === null) &&
    (typeof value.listenerDisplayName === "string" || value.listenerDisplayName === null) &&
    (typeof value.relationLabel === "string" || value.relationLabel === null) &&
    (typeof value.addressing === "string" || value.addressing === null) &&
    (typeof value.toneNote === "string" || value.toneNote === null) &&
    (typeof value.translationNote === "string" || value.translationNote === null) &&
    typeof value.status === "string" &&
    isContextStrength(value.contextStrength)
  );
}

function isContextPreviewGlossaryHit(value: unknown): value is CoreContextPreviewGlossaryHit {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.sourceTerm === "string" &&
    (typeof value.targetTerm === "string" || value.targetTerm === null) &&
    (typeof value.category === "string" || value.category === null) &&
    (typeof value.note === "string" || value.note === null) &&
    typeof value.status === "string" &&
    Array.isArray(value.matchedSegments) &&
    value.matchedSegments.every(isContextPreviewGlossaryMatch) &&
    isContextStrength(value.contextStrength)
  );
}

function isContextPreviewGlossaryMatch(value: unknown): value is CoreContextPreviewGlossaryHit["matchedSegments"][number] {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    isContextPreviewSegmentScope(value.scope) &&
    typeof value.matchCount === "number"
  );
}

function isContextPreviewWorkContext(value: unknown): value is CoreContextPreviewWorkContext {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isCoreWorkContextScopeType(value.scopeType) &&
    typeof value.name === "string" &&
    (typeof value.summary === "string" || value.summary === null) &&
    (typeof value.toneNote === "string" || value.toneNote === null) &&
    (typeof value.narrationNote === "string" || value.narrationNote === null) &&
    (typeof value.translationNote === "string" || value.translationNote === null) &&
    typeof value.status === "string" &&
    isContextStrength(value.contextStrength) &&
    Array.isArray(value.matchedSegmentIds) &&
    value.matchedSegmentIds.every((segmentId) => typeof segmentId === "string") &&
    isContextPreviewWorkContextMatchScope(value.matchScope)
  );
}

function isContextPreviewWarning(value: unknown): value is CoreContextPreviewWarning {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    (value.severity === "info" || value.severity === "warning") &&
    typeof value.message === "string" &&
    (typeof value.segmentId === "string" || typeof value.segmentId === "undefined") &&
    (typeof value.characterId === "string" || typeof value.characterId === "undefined") &&
    (typeof value.relationId === "string" || typeof value.relationId === "undefined") &&
    (typeof value.glossaryTermId === "string" || typeof value.glossaryTermId === "undefined")
  );
}

function isMockTranslationSegmentResult(value: unknown): value is CoreMockTranslationSegmentResult {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    typeof value.sourceText === "string" &&
    typeof value.mockTranslatedText === "string" &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isMockTranslationWarning) &&
    (typeof value.contextTrace === "undefined" || isMockTranslationContextTrace(value.contextTrace))
  );
}

function isMockTranslationWarning(value: unknown): value is CoreMockTranslationWarning {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    (value.severity === "info" || value.severity === "warning" || value.severity === "error") &&
    typeof value.message === "string" &&
    (typeof value.segmentId === "string" || typeof value.segmentId === "undefined")
  );
}

function isMockTranslationContextTrace(
  value: unknown
): value is NonNullable<CoreMockTranslationSegmentResult["contextTrace"]> {
  return (
    isRecord(value) &&
    typeof value.contextPreviewUsed === "boolean" &&
    typeof value.contextWarningCount === "number" &&
    typeof value.glossaryHitCount === "number" &&
    typeof value.relationCount === "number"
  );
}

function isMockTranslationTrace(value: unknown): value is CoreMockTranslationResponse["trace"] {
  return (
    isRecord(value) &&
    value.adapter === "mock" &&
    value.persisted === false &&
    value.providerCalled === false &&
    typeof value.contextPreviewUsed === "boolean"
  );
}

function isProviderTranslationSegmentResult(value: unknown): value is CoreProviderTranslationSegmentResult {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    typeof value.sourceText === "string" &&
    typeof value.translatedText === "string" &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isProviderTranslationWarning) &&
    (typeof value.contextTrace === "undefined" || isProviderTranslationContextTrace(value.contextTrace))
  );
}

function isProviderTranslationBatchSegmentResult(
  value: unknown
): value is CoreProviderTranslationBatchSegmentResult {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    typeof value.sourceText === "string" &&
    typeof value.translatedText === "string" &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isProviderTranslationWarning)
  );
}

function isProviderTranslationWarning(value: unknown): value is CoreProviderTranslationWarning {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    (value.severity === "info" || value.severity === "warning" || value.severity === "error") &&
    typeof value.message === "string" &&
    (typeof value.segmentId === "string" || typeof value.segmentId === "undefined")
  );
}

function isProviderTranslationBatchContextTrace(value: unknown): value is CoreProviderTranslationBatchResponse["contextTrace"] {
  return (
    isRecord(value) &&
    typeof value.contextPreviewUsed === "boolean" &&
    isCoreTranslationProfile(value.translationProfile) &&
    typeof value.selectedSegmentCount === "number" &&
    typeof value.surroundingSegmentCount === "number" &&
    value.selectedOrder === "display_order" &&
    typeof value.glossaryHitCount === "number" &&
    typeof value.relationCount === "number" &&
    typeof value.workContextCount === "number"
  );
}

function isProviderTranslationUsage(value: unknown): value is CoreProviderTranslationUsage {
  return (
    isRecord(value) &&
    (typeof value.promptTokens === "number" || typeof value.promptTokens === "undefined") &&
    (typeof value.completionTokens === "number" || typeof value.completionTokens === "undefined") &&
    (typeof value.totalTokens === "number" || typeof value.totalTokens === "undefined") &&
    (typeof value.reasoningTokens === "number" || typeof value.reasoningTokens === "undefined")
  );
}

function isProviderTranslationContextTrace(
  value: unknown
): value is NonNullable<CoreProviderTranslationSegmentResult["contextTrace"]> {
  return (
    isRecord(value) &&
    typeof value.contextPreviewUsed === "boolean" &&
    typeof value.contextWarningCount === "number" &&
    typeof value.glossaryHitCount === "number" &&
    typeof value.relationCount === "number"
  );
}

function isProviderTranslationTrace(
  value: unknown
): value is CoreProviderTranslationResponse["trace"] | CoreProviderTranslationBatchResponse["providerTrace"] {
  return (
    isRecord(value) &&
    isCoreProviderKind(value.adapter) &&
    typeof value.providerBaseUrl === "string" &&
    typeof value.model === "string" &&
    value.providerCalled === true &&
    value.persisted === false &&
    typeof value.validatedJson === "boolean" &&
    (typeof value.usage === "undefined" || isProviderTranslationUsage(value.usage))
  );
}

function isCoreProviderKind(value: unknown): value is CoreProviderKind {
  return value === "openai_compatible" || value === "openai" || value === "anthropic_claude";
}

function isContextPreviewTrace(value: unknown): value is CoreContextPreviewResponse["trace"] {
  return (
    isRecord(value) &&
    typeof value.generatedAt === "string" &&
    typeof value.selectedSegmentCount === "number" &&
    typeof value.surroundingSegmentCount === "number" &&
    typeof value.selectedOrder === "string" &&
    typeof value.requestOrderPreservedAs === "string"
  );
}

function isContextPreviewSegmentScope(value: unknown): value is CoreContextPreviewSegmentScope {
  return value === "selected" || value === "surrounding";
}

function isContextPreviewWorkContextMatchScope(value: unknown): value is CoreContextPreviewWorkContextMatchScope {
  return value === "project" || value === "selected" || value === "surrounding";
}

function isContextStrength(value: unknown): value is CoreContextStrength {
  return value === "strong" || value === "weak";
}

function isCoreRelation(value: unknown): value is CoreRelationDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    typeof value.speakerCharacterId === "string" &&
    typeof value.listenerCharacterId === "string" &&
    (typeof value.relationLabel === "string" || value.relationLabel === null) &&
    (typeof value.addressing === "string" || value.addressing === null) &&
    (typeof value.toneNote === "string" || value.toneNote === null) &&
    (typeof value.translationNote === "string" || value.translationNote === null) &&
    isCoreRelationStatus(value.status) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isCoreGlossaryTerm(value: unknown): value is CoreGlossaryTermDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    typeof value.sourceTerm === "string" &&
    (typeof value.targetTerm === "string" || value.targetTerm === null) &&
    (typeof value.category === "string" || value.category === null) &&
    (typeof value.note === "string" || value.note === null) &&
    isCoreGlossaryStatus(value.status) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isCoreWorkContext(value: unknown): value is CoreWorkContextDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    isCoreWorkContextScopeType(value.scopeType) &&
    typeof value.name === "string" &&
    (typeof value.summary === "string" || value.summary === null) &&
    (typeof value.toneNote === "string" || value.toneNote === null) &&
    (typeof value.narrationNote === "string" || value.narrationNote === null) &&
    (typeof value.translationNote === "string" || value.translationNote === null) &&
    isCoreWorkContextStatus(value.status) &&
    (typeof value.startSegmentId === "string" || value.startSegmentId === null) &&
    (typeof value.endSegmentId === "string" || value.endSegmentId === null) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isCoreCharacter(value: unknown): value is CoreCharacterDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    typeof value.displayName === "string" &&
    (typeof value.targetName === "string" || value.targetName === null) &&
    Array.isArray(value.aliases) &&
    value.aliases.every((alias) => typeof alias === "string") &&
    (typeof value.role === "string" || value.role === null) &&
    (typeof value.profile === "string" || value.profile === null) &&
    (typeof value.speechStyle === "string" || value.speechStyle === null) &&
    (typeof value.firstPerson === "string" || value.firstPerson === null) &&
    (typeof value.secondPerson === "string" || value.secondPerson === null) &&
    isCoreCharacterStatus(value.status) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isCoreSegment(value: unknown): value is CoreSegmentDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.projectId === "string" &&
    (typeof value.importJobId === "string" || value.importJobId === null) &&
    typeof value.stableKey === "string" &&
    typeof value.importOrder === "number" &&
    typeof value.displayOrder === "number" &&
    typeof value.sourceText === "string" &&
    typeof value.importedSourceText === "string" &&
    (typeof value.correctedSourceText === "string" || value.correctedSourceText === null) &&
    typeof value.effectiveSourceText === "string" &&
    typeof value.hasSourceCorrection === "boolean" &&
    (value.sourceCorrectionStatus === "none" || value.sourceCorrectionStatus === "corrected") &&
    (typeof value.sourceCorrectedAt === "string" || value.sourceCorrectedAt === null) &&
    (typeof value.translatedText === "string" || value.translatedText === null) &&
    typeof value.sourceLanguage === "string" &&
    typeof value.targetLanguage === "string" &&
    typeof value.segmentType === "string" &&
    (typeof value.speakerId === "string" || value.speakerId === null) &&
    (typeof value.listenerId === "string" || value.listenerId === null) &&
    typeof value.mappingStatus === "string" &&
    (value.inputRevision === undefined || validRevision(value.inputRevision)) &&
    (value.translationRevision === undefined || validRevision(value.translationRevision)) &&
    isCoreTranslationStatus(value.translationStatus) &&
    isRecord(value.sourceRef) &&
    (typeof value.chapterContextId === "string" || value.chapterContextId === null) &&
    (typeof value.chapterContextName === "string" || value.chapterContextName === null) &&
    (isCoreWorkContextStatus(value.chapterContextStatus) || value.chapterContextStatus === null) &&
    (typeof value.sceneContextId === "string" || value.sceneContextId === null) &&
    (typeof value.sceneContextName === "string" || value.sceneContextName === null) &&
    (isCoreWorkContextStatus(value.sceneContextStatus) || value.sceneContextStatus === null) &&
    (isCoreWorkContextScopeType(value.sceneContextScopeType) || value.sceneContextScopeType === null) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isCoreTranslation(value: unknown): value is CoreTranslationDto {
  return (
    isRecord(value) &&
    typeof value.segmentId === "string" &&
    typeof value.importOrder === "number" &&
    typeof value.displayOrder === "number" &&
    typeof value.sourceText === "string" &&
    (typeof value.translatedText === "string" || value.translatedText === null) &&
    (value.inputRevision === undefined || validRevision(value.inputRevision)) &&
    (value.translationRevision === undefined || validRevision(value.translationRevision)) &&
    isCoreTranslationStatus(value.translationStatus) &&
    (typeof value.speakerId === "string" || value.speakerId === null) &&
    (typeof value.listenerId === "string" || value.listenerId === null) &&
    isRecord(value.sourceRef) &&
    typeof value.updatedAt === "string"
  );
}

function isCoreCharacterStatus(value: unknown): value is CoreCharacterStatus {
  return (
    value === "raw_imported" ||
    value === "ai_suggested" ||
    value === "needs_review" ||
    value === "confirmed" ||
    value === "manual_fixed"
  );
}

function isCoreGlossaryStatus(value: unknown): value is CoreGlossaryStatus {
  return value === "raw_imported" || value === "needs_review" || value === "confirmed" || value === "manual_fixed";
}

function isCoreRelationStatus(value: unknown): value is CoreRelationStatus {
  return value === "raw_imported" || value === "needs_review" || value === "confirmed" || value === "manual_fixed";
}

function isCoreWorkContextScopeType(value: unknown): value is CoreWorkContextScopeType {
  return value === "project" || value === "chapter" || value === "scene" || value === "selection";
}

function isCoreWorkContextStatus(value: unknown): value is CoreWorkContextStatus {
  return value === "raw_imported" || value === "needs_review" || value === "confirmed" || value === "manual_fixed";
}

function isCoreTranslationStatus(value: unknown): value is CoreTranslationStatus {
  return (
    value === "untranslated" ||
    value === "machine_translated" ||
    value === "needs_review" ||
    value === "reviewed" ||
    value === "manual_fixed" ||
    value === "error"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "number");
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}

function normalizeImportError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 404) {
    return new CoreClientError("ファイルまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 409) {
    return new CoreClientError("重複インポートです", error.code, error.status);
  }

  if (error.status === 400) {
    const detail = sanitizeImportValidationDetail(error.message);
    return new CoreClientError(
      detail ? `入力内容が不正です: ${detail}` : "入力内容が不正です",
      error.code,
      error.status
    );
  }

  return error;
}

function sanitizeImportValidationDetail(message: string): string {
  return message.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 180);
}

function normalizeImportSourceFilePath(sourceFilePath: string): string {
  const trimmed = sourceFilePath.trim();

  if (trimmed.length < 2) {
    return trimmed;
  }

  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];

  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function normalizeImportHistoryError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 && error.code === "not_found") {
    return new CoreClientError(
      "取り込み履歴APIが見つかりません。Coreを再起動して最新のCoreサーバーを起動してください",
      error.code,
      error.status
    );
  }

  if (error.status === 404 || error.code === "project_not_found") {
    return new CoreClientError("プロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400) {
    return new CoreClientError(`履歴読込の入力またはプロジェクト構造が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeProjectError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 404) {
    return new CoreClientError("プロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 409) {
    return new CoreClientError("既にプロジェクトが存在します", error.code, error.status);
  }

  if (error.status === 400) {
    const missingRequirements = requiredProjectSchemaItemsFromError(error.message);

    if (missingRequirements.length) {
      return new CoreClientError(
        `このプロジェクトは古い開発中schemaの可能性があります。現在のMVP baselineでは ${missingRequirements.join(
          ", "
        )} などが必要です。migration/repairは未実装のため、新しいprojectを作成してください。`,
        error.code,
        error.status
      );
    }

    return new CoreClientError("入力内容またはプロジェクト構造が不正です", error.code, error.status);
  }

  return error;
}

function normalizeDashboardSummaryError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "project_not_found") {
    return new CoreClientError("プロジェクトが見つかりません。Dashboardで開き直してください。", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`Dashboard概要の入力またはプロジェクト構造が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function requiredProjectSchemaItemsFromError(message: string): string[] {
  const requiredTables = [
    "__milfiyu_db_info",
    "segments",
    "import_jobs",
    "characters",
    "glossary_terms",
    "character_relations",
    "work_contexts"
  ];
  const requiredColumns = [
    "characters.target_name",
    "segments.source_ref_json",
    "segments.translation_status",
    "glossary_terms.target_term",
    "character_relations.speaker_character_id",
    "character_relations.listener_character_id",
    "work_contexts.scope_type",
    "work_contexts.translation_note"
  ];

  return [
    ...requiredTables.filter((tableName) => message.includes(`${tableName} table is required`)),
    ...requiredColumns.filter((columnName) => message.includes(`${columnName} column is required`))
  ];
}

function normalizeLastProjectError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`前回のプロジェクト保存場所の入力が不正です: ${error.message}`, error.code, error.status);
  }

  if (error.status === 500 || error.code === "internal_error") {
    return new CoreClientError("前回のプロジェクト保存場所の保存または読込に失敗しました", error.code, error.status);
  }

  return error;
}

function normalizeSegmentUpdateError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400) {
    return new CoreClientError("入力内容が不正です", error.code, error.status);
  }

  return error;
}

function normalizeContextPreviewError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`Context Previewの入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeMockTranslationError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`Mock翻訳の入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeContextEstimateError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`翻訳量の目安の入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeRunPlanPreviewError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`実行計画の入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeTranslationRunExecuteError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.code === "segment_not_found") {
    return new CoreClientError("翻訳対象のセグメントが見つかりません。計画を再作成してください。", error.code, error.status);
  }

  if (error.code === "project_not_found") {
    return new CoreClientError("プロジェクトが見つかりません。Dashboardで開き直してください。", error.code, error.status);
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.code === "provider_busy") {
    return new CoreClientError("別のAI翻訳が実行中です。完了後に再実行してください。", error.code, error.status);
  }

  if (error.code.startsWith("provider_")) {
    return normalizeProviderTranslationError(error);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`まとめて翻訳の入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeProviderTranslationError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404) {
    return new CoreClientError("セグメントまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.code === "provider_busy") {
    return new CoreClientError("別のAI翻訳が実行中です。完了後に再実行してください。", error.code, error.status);
  }

  if (error.code === "provider_connection_failed") {
    return new CoreClientError(
      "AI翻訳エンジンに接続できません。LM Studio local serverとbaseUrlを確認してください",
      error.code,
      error.status
    );
  }

  if (error.code === "provider_timeout") {
    return new CoreClientError(
      "AI翻訳エンジンの応答がタイムアウトしました。timeoutMsを長くする、選択行を減らす、thinking/reasoningをオフにする、周辺コンテキストを減らす、のいずれかを試してください",
      error.code,
      error.status
    );
  }

  if (error.code === "provider_request_failed") {
    const detail =
      error.message && error.message !== "provider returned a non-success status"
        ? `: ${error.message}`
        : "";
    return new CoreClientError(`AI翻訳エンジンがリクエストを受け付けませんでした${detail}`, error.code, error.status);
  }

  if (error.code === "provider_invalid_response") {
    return new CoreClientError("AI翻訳エンジンの応答をJSONとして解釈できません", error.code, error.status);
  }

  if (error.code === "provider_output_validation_error") {
    const retryHint = error.message.includes("再実行") ? "" : " 選択件数を減らすか、再実行してください";
    return new CoreClientError(
      `AI応答のJSONキーが崩れました。segmentId keyed JSON検証に失敗しました: ${error.message}${retryHint}`,
      error.code,
      error.status
    );
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`AI翻訳プレビューの入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeCharacterError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "character_not_found") {
    return new CoreClientError("キャラクターまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.code === "character_referenced") {
    return new CoreClientError("この項目は既存データから参照されているため、完全削除できません。", error.code, error.status);
  }

  if (error.code === "duplicate_character" || (error.status === 409 && !error.code)) {
    return new CoreClientError("同じ表示名のキャラクターが既に存在します", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError("入力内容が不正です", error.code, error.status);
  }

  return error;
}

function normalizeGlossaryError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "glossary_term_not_found") {
    return new CoreClientError("用語またはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 409 || error.code === "duplicate_glossary_term") {
    return new CoreClientError("同じ原文用語が既に存在します", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError("入力内容が不正です", error.code, error.status);
  }

  return error;
}

function normalizeRelationError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "character_relation_not_found") {
    return new CoreClientError("関係性またはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 409 || error.code === "duplicate_character_relation") {
    return new CoreClientError("同じ方向の関係性が既に存在します", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError("入力内容が不正です", error.code, error.status);
  }

  return error;
}

function normalizeWorkContextError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "work_context_not_found") {
    return new CoreClientError("作品文脈またはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError("作品文脈の入力内容が不正です", error.code, error.status);
  }

  return error;
}

function normalizeTranslationError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "segment_not_found") {
    return new CoreClientError("翻訳行またはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`翻訳レビューの入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

function normalizeExportError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`Exportの入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  if (error.status === 500 || error.code === "export_write_failed") {
    return new CoreClientError("Exportファイルの書き込みに失敗しました", error.code, error.status);
  }

  return error;
}

function normalizeExportPresetError(error: unknown): Error {
  if (!(error instanceof CoreClientError)) {
    return error instanceof Error ? error : new CoreClientError("Core APIでエラーが発生しました");
  }

  if (error.status === 401 || error.code === "missing_token") {
    return new CoreClientError("認証に失敗しました", error.code, error.status);
  }

  if (error.status === 404 || error.code === "export_preset_not_found" || error.code === "project_not_found") {
    return new CoreClientError("カスタムプリセットまたはプロジェクトが見つかりません", error.code, error.status);
  }

  if (error.status === 409 || error.code === "duplicate_export_preset") {
    return new CoreClientError("同じ名前のカスタムプリセットが既にあります", error.code, error.status);
  }

  if (error.status === 400 || error.code === "validation_error") {
    return new CoreClientError(`カスタムプリセットの入力内容が不正です: ${error.message}`, error.code, error.status);
  }

  return error;
}

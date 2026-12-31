export type ScreenId =
  | "dashboard"
  | "import"
  | "segments"
  | "speaker"
  | "listener"
  | "contextScopes"
  | "characters"
  | "relations"
  | "glossary"
  | "review"
  | "export"
  | "appSettings"
  | "settings";

export type ShellIconName = ScreenId;

export type UiLanguage = "ja" | "en";

export type AppearancePreference = "light" | "dark" | "system";

export type FontSizePreference = "standard" | "large" | "extraLarge" | "maximum";

export type DensityPreference = "standard" | "compact";

export type ProviderSettingsMode =
  | "lm_studio"
  | "ollama"
  | "llama_cpp"
  | "vllm"
  | "custom_openai_compatible"
  | "openai"
  | "anthropic_claude";

export const SEGMENT_TABLE_COLUMN_KEYS = [
  "chapter",
  "scene",
  "status",
  "speaker",
  "listener",
  "tags",
  "source",
  "translation",
  "format"
] as const;

export type SegmentTableColumnKey = (typeof SEGMENT_TABLE_COLUMN_KEYS)[number];

export const REQUIRED_SEGMENT_TABLE_COLUMN_KEYS = ["source", "translation"] as const satisfies readonly SegmentTableColumnKey[];

export type SegmentTablePreferences = {
  visibleColumns: SegmentTableColumnKey[];
  pageSize: 100 | 200 | 500;
};

export const REASONING_EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export type PersistedProviderModeSettings = {
  baseUrl: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  temperature: string;
  timeoutMs: string;
  contextBudget: string;
};

export type PersistedProviderSettings = {
  selectedProviderMode: ProviderSettingsMode;
  providerSettingsByMode: Record<ProviderSettingsMode, PersistedProviderModeSettings>;
};

export type AppPreferences = {
  language: UiLanguage;
  appearance: AppearancePreference;
  fontSize: FontSizePreference;
  density: DensityPreference;
  providerSettings: PersistedProviderSettings;
  segmentTable: SegmentTablePreferences;
};

export type WorkStatus =
  | "unset"
  | "ai"
  | "confirmed"
  | "review"
  | "translated"
  | "issue"
  | "inherited"
  | "override";

export type StatusKey = WorkStatus;

export type BadgeLabel =
  | "未設定"
  | "AI候補"
  | "確認済み"
  | "要確認"
  | "翻訳済み"
  | "問題あり"
  | "継承中"
  | "上書きあり";

export type NavItemView = {
  id: ScreenId;
  label: string;
  group: string;
  icon: ShellIconName;
};

export type NavItem = NavItemView;

export type ProjectSummaryView = {
  title: string;
  sourceLanguage: string;
  targetLanguage: string;
  connectionLabel: string;
};

export type DashboardNextStepView = {
  no: number;
  label: string;
  count: string;
  target: ScreenId;
};

export type DashboardMetricView = {
  label: string;
  value: string;
};

export type RecentActivityView = {
  label: string;
  time?: string;
  status?: WorkStatus;
};

export type SegmentRowView = {
  uiRowId?: string;
  no: number;
  segmentId?: string;
  segmentType?: "unknown" | "dialogue" | "narration" | "choice" | "system";
  speakerId?: string | null;
  listenerId?: string | null;
  mappingStatus?: "raw_imported" | "auto_detected" | "ai_suggested" | "needs_review" | "confirmed" | "manual_fixed";
  inputRevision?: number;
  translationRevision?: number;
  translationStatus?: "untranslated" | "machine_translated" | "needs_review" | "reviewed" | "manual_fixed" | "error";
  previewTranslation?: string;
  previewTranslationStatus?: "unsaved" | "failed";
  chapter: string;
  scene: string;
  chapterContextId?: string | null;
  chapterContextStatus?: "raw_imported" | "needs_review" | "confirmed" | "manual_fixed" | null;
  sceneContextId?: string | null;
  sceneContextStatus?: "raw_imported" | "needs_review" | "confirmed" | "manual_fixed" | null;
  sceneContextScopeType?: "project" | "chapter" | "scene" | "selection" | null;
  importSource?: string;
  sourceFormat?: string;
  status: WorkStatus;
  speaker: string;
  listener: string;
  relation: string;
  tags: string[];
  source: string;
  importedSource?: string;
  correctedSource?: string | null;
  effectiveSource?: string;
  hasSourceCorrection?: boolean;
  sourceCorrectionStatus?: "none" | "corrected";
  sourceCorrectedAt?: string | null;
  translation: string;
  issue: string;
};

export type SegmentRow = SegmentRowView;

export type SegmentDetailView = {
  updatedBy: string;
  updatedAt: string;
  statusLabel: string;
  scope: string;
  importSource?: string;
  speaker: string;
  listener: string;
  tags: string;
  source: string;
  translation: string;
  workMemo: string;
  effectiveContext: string;
};

export type CharacterView = {
  name: string;
  status: WorkStatus;
  role: string;
  count: number;
};

export type CharacterRow = CharacterView;

export type RelationRuleView = {
  pair: string;
  status: WorkStatus;
  count: number;
  preset: string;
};

export type RelationRow = RelationRuleView;

export type GlossaryTermView = {
  source: string;
  target: string;
  rule: "must_use" | "preferred" | "spoiler_sensitive";
  tags: string[];
  status: WorkStatus;
};

export type GlossaryRow = GlossaryTermView;

export type ContextScopeView = {
  name: string;
  type: "作品全体" | "章" | "シーン" | "選択範囲";
  range: string;
  status: WorkStatus;
  summary: string;
};

export type ContextScopeRow = ContextScopeView;

export type ReviewIssueView = {
  status: string;
  speaker: string;
  source: string;
  translation: string;
  context: string[];
  issueType: string;
  reason: string;
  reference: string;
  workMemo: string;
  history: string[];
};

export type ApiProfileView = {
  label: string;
  endpoint: string;
  keyHandling: string;
  active?: boolean;
};

export type ProviderPreviewSettings = PersistedProviderModeSettings & {
  providerMode: ProviderSettingsMode;
  apiKey: { providerMode: ProviderSettingsMode; origin: string; value: string } | null;
};

export type CoreConnectionStatus =
  | "initializing"
  | "unchecked"
  | "connected"
  | "disconnected"
  | "unauthorized"
  | "unavailable"
  | "error";

export type CoreConnectionConfig = {
  baseUrl: string;
  token: string;
  projectPath: string;
  managedByTauri?: boolean;
};

export type CoreConnectionState = CoreConnectionConfig & {
  status: CoreConnectionStatus;
  message: string;
};

export type LastProjectDevState = {
  status: "idle" | "loading" | "restored" | "empty" | "saved" | "cleared" | "error";
  message: string;
  path: string | null;
  updatedAt: string | null;
};

export type SegmentDataSource = "mock" | "core";

export type SegmentDisplayState = {
  rows: SegmentRow[];
  selectedRowId?: string;
  selectedNo: number;
  dataSource: SegmentDataSource;
  loadMessage: string;
  total: number;
  projectTotal: number;
  limit: number;
  offset: number;
};

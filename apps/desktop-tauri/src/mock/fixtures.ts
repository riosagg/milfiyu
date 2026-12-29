import type {
  ApiProfileView,
  BadgeLabel,
  CharacterRow,
  ContextScopeRow,
  DashboardMetricView,
  DashboardNextStepView,
  GlossaryRow,
  NavItem,
  ProjectSummaryView,
  RecentActivityView,
  RelationRow,
  ReviewIssueView,
  SegmentDetailView,
  SegmentRow,
  WorkStatus
} from "../types/ui";

export const projectSummary: ProjectSummaryView = {
  title: "サンプルプロジェクト",
  sourceLanguage: "ja",
  targetLanguage: "en",
  connectionLabel: "接続表示はサンプル"
};

export const screens: NavItem[] = [
  { id: "dashboard", label: "ダッシュボード", group: "プロジェクト", icon: "dashboard" },
  { id: "import", label: "インポート", group: "原稿", icon: "import" },
  { id: "segments", label: "セグメント", group: "作業", icon: "segments" },
  { id: "speaker", label: "話者タグ付け", group: "作業", icon: "speaker" },
  { id: "listener", label: "受話者タグ付け", group: "作業", icon: "listener" },
  { id: "contextScopes", label: "章・シーン", group: "翻訳コンテキスト", icon: "contextScopes" },
  { id: "characters", label: "キャラクター", group: "翻訳コンテキスト", icon: "characters" },
  { id: "relations", label: "関係性", group: "翻訳コンテキスト", icon: "relations" },
  { id: "glossary", label: "用語集", group: "翻訳コンテキスト", icon: "glossary" },
  { id: "review", label: "レビュー", group: "翻訳", icon: "review" },
  { id: "export", label: "エクスポート", group: "翻訳", icon: "export" },
  { id: "appSettings", label: "設定", group: "システム", icon: "appSettings" },
  { id: "settings", label: "API設定", group: "システム", icon: "settings" }
];

export const statusLabels: Record<WorkStatus, BadgeLabel> = {
  unset: "未設定",
  ai: "AI候補",
  confirmed: "確認済み",
  review: "要確認",
  translated: "翻訳済み",
  issue: "問題あり",
  inherited: "継承中",
  override: "上書きあり"
};

export const dashboardNextSteps: DashboardNextStepView[] = [
  { no: 1, label: "未確認の話者を確認", count: "48件", target: "speaker" },
  { no: 2, label: "章コンテキスト未確認", count: "2件", target: "contextScopes" },
  { no: 3, label: "関係性ルール未設定", count: "6ペア", target: "relations" },
  { no: 4, label: "用語集 must_use 違反", count: "3件", target: "review" }
];

export const dashboardMetrics: DashboardMetricView[] = [
  { label: "原稿", value: "1,248行" },
  { label: "話者確認", value: "82%" },
  { label: "翻訳済み", value: "36%" },
  { label: "問題あり", value: "9件" }
];

export const recentActivities: RecentActivityView[] = [
  { label: "scenario_ch01.tsv をインポート", time: "15:12" },
  { label: "第2章コンテキストを前章からコピー", status: "override" },
  { label: "星骸炉の用語違反を検出", status: "issue" }
];

export const segments: SegmentRow[] = [
  {
    no: 18,
    chapter: "第2章",
    scene: "王都崩壊",
    status: "ai",
    speaker: "ミナ",
    listener: "レン",
    relation: "一時的に距離あり",
    tags: ["scene:audience", "emotion:embarrassed"],
    source: "……別に、あんたのためじゃないし。",
    translation: "It's not like I did it for you or anything.",
    issue: "-"
  },
  {
    no: 19,
    chapter: "第2章",
    scene: "王都崩壊",
    status: "confirmed",
    speaker: "レン",
    listener: "ミナ",
    relation: "確認済み",
    tags: ["scene:audience"],
    source: "はいはい。",
    translation: "Yeah, sure.",
    issue: "口調"
  },
  {
    no: 20,
    chapter: "第2章",
    scene: "王都崩壊",
    status: "unset",
    speaker: "-",
    listener: "-",
    relation: "-",
    tags: ["scene:audience"],
    source: "星骸炉が、夜空を裂いた。",
    translation: "-",
    issue: "用語"
  },
  {
    no: 21,
    chapter: "第2章",
    scene: "謁見",
    status: "issue",
    speaker: "王様",
    listener: "ミナ",
    relation: "AI候補",
    tags: ["scene:audience", "emotion:tense"],
    source: "王都リュミナへ向かうがよい。",
    translation: "You should go to Lumina.",
    issue: "用語"
  },
  {
    no: 22,
    chapter: "第2章",
    scene: "回想",
    status: "translated",
    speaker: "謎の少女",
    listener: "-",
    relation: "-",
    tags: ["scene:memory"],
    source: "影喰いは、もう目覚めている。",
    translation: "The Shadow Eater has already awakened.",
    issue: "-"
  }
];

export const selectedSegmentDetail: SegmentDetailView = {
  updatedBy: "reviewer_a",
  updatedAt: "15:42",
  statusLabel: "要確認",
  scope: "第2章 / 王都崩壊",
  speaker: "ミナ",
  listener: "レン",
  tags: "scene:audience, emotion:embarrassed",
  source: "……別に、あんたのためじゃないし。",
  translation: "It's not like I did it for you or anything.",
  workMemo: "この行はミナの照れ隠しを残す。次回レビューで語尾を確認。",
  effectiveContext: "作品全体 + 第2章 + scene:audience + ミナ -> レン + 用語3件"
};

export const characters: CharacterRow[] = [
  { name: "ミナ", status: "confirmed", role: "幼なじみ", count: 312 },
  { name: "レン", status: "confirmed", role: "主人公", count: 288 },
  { name: "王様", status: "review", role: "王都の統治者", count: 42 },
  { name: "謎の少女", status: "ai", role: "正体不明", count: 18 }
];

export const relationPairs: RelationRow[] = [
  { pair: "ミナ -> レン", status: "override", count: 128, preset: "幼なじみ" },
  { pair: "レン -> ミナ", status: "confirmed", count: 96, preset: "親友" },
  { pair: "王様 -> ミナ", status: "review", count: 12, preset: "敬語関係" },
  { pair: "謎の少女 -> レン", status: "ai", count: 8, preset: "初対面" }
];

export const glossary: GlossaryRow[] = [
  { source: "星骸炉", target: "Starfall Reactor", rule: "must_use", tags: ["world"], status: "issue" },
  { source: "王都リュミナ", target: "Royal Capital Lumina", rule: "must_use", tags: ["place"], status: "confirmed" },
  { source: "影喰い", target: "Shadow Eater", rule: "preferred", tags: ["enemy"], status: "confirmed" },
  { source: "黒星門", target: "Blackstar Gate", rule: "spoiler_sensitive", tags: ["place"], status: "review" }
];

export const contextScopes: ContextScopeRow[] = [
  { name: "作品全体 / 基本設定", type: "作品全体", range: "全セグメント", status: "confirmed", summary: "Layer 0 デフォルト" },
  { name: "第1章 / 導入", type: "章", range: "seg_001 - seg_119", status: "inherited", summary: "基本通り / 継承中" },
  { name: "第2章 / 王都崩壊", type: "章", range: "seg_120 - seg_260", status: "override", summary: "不穏、静か、緊張感" },
  { name: "scene:audience / 謁見", type: "シーン", range: "seg_180 - seg_218", status: "inherited", summary: "章コンテキストを継承" },
  { name: "range:18-32 / 告白前", type: "選択範囲", range: "seg_018 - seg_032", status: "review", summary: "重要範囲メモあり" }
];

export const translationLayers = [
  "Layer 0: Project / Narrative / World Style",
  "Layer 1: Character Profile",
  "Layer 2: Speech Style",
  "Layer 3: Relationship Rules",
  "Layer 4: Glossary / World Terms"
];

export const reviewIssue: ReviewIssueView = {
  status: "問題あり",
  speaker: "未設定",
  source: "星骸炉が、夜空を裂いた。",
  translation: "The Starfall Reactor split the night sky.",
  context: ["地の文: 第2章の不穏なトーン", "関係性: ミナ -> レン 一時的に距離あり", "用語: 星骸炉 -> Starfall Reactor"],
  issueType: "用語違反",
  reason: "「星骸炉」は must_use 用語です。この範囲では “Starfall Reactor” を使用する必要があります。",
  reference: "用語集 > 星骸炉",
  workMemo: "訳語は修正済み。文体がやや説明的なので最終確認で見る。",
  history: ["15:20 translator_a: 初回翻訳", "15:42 reviewer_a: 用語を修正", "15:48 reviewer_b: 文体確認待ち"]
};

export const apiProfiles: ApiProfileView[] = [
  { label: "OpenAI互換", endpoint: "user provided /v1", keyHandling: "secure storage想定", active: true },
  { label: "LM Studio", endpoint: "http://127.0.0.1:1234/v1", keyHandling: "通常は任意" },
  { label: "Ollama", endpoint: "http://127.0.0.1:11434/v1", keyHandling: "通常は任意" },
  { label: "OpenRouter", endpoint: "https://openrouter.ai/api/v1", keyHandling: "secure storage想定" },
  { label: "Mock", endpoint: "キー不要", keyHandling: "ローカル表示用" }
];

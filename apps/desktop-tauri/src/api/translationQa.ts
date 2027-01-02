// Boolean settings are a legacy API adapter; the editor and engine use definitions + applications.
export type CoreQaRuleDefinition = { id: string; checker: string; parameters?: Record<string, unknown> };
export type CoreQaScope = { type: "targets" } | { type: "segments"; segmentIds: string[] };
export type CoreQaConfiguration = { rules: CoreQaRuleDefinition[]; applications: { ruleId: string; scope: CoreQaScope }[] };
export const DEFAULT_QA_CONFIGURATION: CoreQaConfiguration = { rules: [], applications: [] };
export type CoreQaChecker = { id: string; label: { ja: string; en: string }; requires: string };
export type CoreQaRuleResult = { ruleId: string; checker: string; status: "checked" | "not_applicable" | "unsupported" | "not_checked"; reason: string | null; checkedItems: number };
export type CoreQaRules = { forbidKanji: boolean; checkMandatoryTerms: boolean };
export const DEFAULT_QA_RULES: CoreQaRules = { forbidKanji: false, checkMandatoryTerms: true };
export type CoreQaState = "available" | "missing" | "failed" | "skipped" | "pending" | "unverified";
export type CoreQaFinding = {
  code: string;
  ruleId?: string | null;
  characters: string | null;
  sourceTerm: string | null;
  targetTerm: string | null;
  glossaryTarget?: string;
};
export type CoreQaSegment = {
  segmentId: string;
  displayOrderNumber: number | null;
  state: CoreQaState;
  checkedTermCount: number;
  findings: CoreQaFinding[];
  ruleResults?: CoreQaRuleResult[];
};
export type CoreQaReport = {
  basis: "execution_request" | "current_settings";
  stage: "preview" | "saved_run" | "saved_current";
  generatedAt: string;
  rules: CoreQaRules;
  configuration?: CoreQaConfiguration;
  completion: {
    status: "complete" | "incomplete";
    expectedCount: number;
    availableCount: number;
    missingCount: number;
    failedCount: number;
    skippedCount: number;
    pendingCount: number;
    unverifiedCount: number;
    duplicateSegmentIds: string[];
    unexpectedSegmentIds: string[];
  };
  segments: CoreQaSegment[];
  trace: { providerCalled: false; persisted: false };
};
export type CoreCurrentQaRequest = { projectPath: string; segmentIds?: string[]; rules?: CoreQaRules; qaConfig?: CoreQaConfiguration };

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const uniqueIds = (value: unknown): value is string[] => Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
const states: CoreQaState[] = ["available", "missing", "failed", "skipped", "pending", "unverified"];

export function isQaConfiguration(value: unknown): value is CoreQaConfiguration {
  if (!record(value) || !Array.isArray(value.rules) || !Array.isArray(value.applications) || value.rules.length > 32 || value.applications.length > 64) return false;
  const ids = new Set<string>();
  for (const rule of value.rules) {
    if (!record(rule) || !text(rule.id) || rule.id.length > 128 || ids.has(rule.id) || !text(rule.checker) || rule.checker.length > 128 || (rule.parameters !== undefined && !record(rule.parameters))) return false;
    ids.add(rule.id);
  }
  const segments = new Set<string>();
  for (const app of value.applications) {
    if (!record(app) || !text(app.ruleId) || !ids.has(app.ruleId) || !record(app.scope)) return false;
    if (app.scope.type === "segments") {
      if (!uniqueIds(app.scope.segmentIds) || !app.scope.segmentIds.length || app.scope.segmentIds.length > 500) return false;
      for (const id of app.scope.segmentIds) segments.add(id);
    } else if (app.scope.type !== "targets") return false;
  }
  return segments.size <= 500;
}
export function qaRuleApplies(config: CoreQaConfiguration, ruleId: string, segmentId: string): boolean {
  return config.applications.some(app => app.ruleId === ruleId && (app.scope.type === "targets" || app.scope.segmentIds.includes(segmentId)));
}
export function isQaCheckers(value: unknown): value is { checkers: CoreQaChecker[] } {
  return record(value) && Array.isArray(value.checkers) && value.checkers.every(c => record(c) && text(c.id) && record(c.label) && text(c.label.ja) && text(c.label.en) && text(c.requires)) && new Set(value.checkers.map(c => c.id)).size === value.checkers.length;
}
export function uncheckedQaResults(id: string, config: CoreQaConfiguration): CoreQaRuleResult[] {
  return config.rules.map(rule => ({ruleId: rule.id, checker: rule.checker, status: qaRuleApplies(config, rule.id, id) ? "not_checked" : "not_applicable", reason: qaRuleApplies(config, rule.id, id) ? "translation_unavailable" : "outside_scope", checkedItems: 0}));
}
function validateRuleResults(row: Record<string, unknown>, config: CoreQaConfiguration, basis: CoreQaReport["basis"]): boolean {
  if (!Array.isArray(row.ruleResults) || row.ruleResults.length !== config.rules.length) return false;
  const seen = new Set<string>();
  for (const result of row.ruleResults) {
    if (!record(result) || !text(result.ruleId) || seen.has(result.ruleId) || !count(result.checkedItems)) return false;
    seen.add(result.ruleId);
    const rule = config.rules.find(r => r.id === result.ruleId);
    if (!rule || rule.checker !== result.checker) return false;
    const applies = qaRuleApplies(config, rule.id, row.segmentId as string);
    if (rule.checker === "dialogue_quotes" && result.status === "checked" &&
        (basis !== "current_settings" || result.checkedItems !== 1)) return false;
    if (!applies) { if (result.status !== "not_applicable" || result.reason !== "outside_scope" || result.checkedItems !== 0) return false; }
    else if (row.state !== "available") { if (result.status !== "not_checked" || result.reason !== "translation_unavailable" || result.checkedItems !== 0) return false; }
    else if (result.status === "checked") { if (result.reason !== null || !result.checkedItems) return false; }
    else if (result.status === "unsupported") { if (result.reason !== "checker_unavailable" || result.checkedItems !== 0) return false; }
    else if (result.status === "not_checked" || result.status === "not_applicable") { if (result.reason === "outside_scope" || !text(result.reason) || result.checkedItems !== 0) return false; }
    else return false;
  }
  return true;
}
const canonical = (value: unknown): unknown => value && typeof value === "object" ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)).map(([key,item]) => [key,canonical(item)])) : value;
const stable = (value: unknown): string => JSON.stringify(canonical(value));
export function omitUnverifiableLegacyQa(body: unknown, config: CoreQaConfiguration | undefined, stage: "preview" | "saved_run"): unknown {
  if (config && record(body) && isTranslationQaReport(body.qa) && body.qa.configuration === undefined && (stage === "preview" ? optionalExecutionQa(body.qa, stage, body.segmentOrder) : record(body.runSummary) && optionalRunExecutionQa(body.qa, body.batchResults, body.runSummary.totalTargetSegments))) {
    const {qa: _legacy, ...translation} = body;
    return translation; // Keep valid translation/save behavior; do not claim the requested checks ran.
  }
  return body;
}
export function matchesQaSelection(value: CoreQaReport | undefined, rules?: CoreQaRules, config?: CoreQaConfiguration): boolean {
  if (config === undefined) return matchesQaRules(value, rules);
  if (value === undefined) return true; // Older translation responses remain usable, but provide no QA evidence.
  if (!value.configuration) return false;
  const normalize = (c: CoreQaConfiguration) => ({ ...c, rules: c.rules.map(r => ({...r,parameters:r.parameters??{}})) });
  return stable(normalize(value.configuration)) === stable(normalize(config));
}

export function isTranslationQaReport(value: unknown): value is CoreQaReport {
  if (!record(value) || !record(value.rules) || !record(value.completion) || !record(value.trace) || !Array.isArray(value.segments)) return false;
  if (!text(value.generatedAt) || typeof value.rules.forbidKanji !== "boolean" || typeof value.rules.checkMandatoryTerms !== "boolean") return false;
  if (value.basis !== "execution_request" && value.basis !== "current_settings") return false;
  if (value.basis === "current_settings" ? value.stage !== "saved_current" : value.stage !== "preview" && value.stage !== "saved_run") return false;
  if (value.trace.providerCalled !== false || value.trace.persisted !== false) return false;
  const config = value.configuration;
  if (config !== undefined && !isQaConfiguration(config)) return false;
  const c = value.completion;
  if (!uniqueIds(c.duplicateSegmentIds) || !uniqueIds(c.unexpectedSegmentIds)) return false;
  for (const key of ["expectedCount", "availableCount", "missingCount", "failedCount", "skippedCount", "pendingCount", "unverifiedCount"]) {
    if (!count(c[key])) return false;
  }
  const ids = new Set<string>();
  const totals = Object.fromEntries(states.map(state => [state, 0])) as Record<CoreQaState, number>;
  for (const row of value.segments) {
    if (!record(row) || !text(row.segmentId) || ids.has(row.segmentId) || !states.includes(row.state as CoreQaState) || !count(row.checkedTermCount) || !Array.isArray(row.findings)) return false;
    if (row.displayOrderNumber !== null && (!count(row.displayOrderNumber) || row.displayOrderNumber < 1)) return false;
    if (value.basis === "current_settings" && row.displayOrderNumber === null) return false;
    if (config !== undefined && !validateRuleResults(row, config, value.basis)) return false;
    if (row.state !== "available" && (row.findings.length > 0 || row.checkedTermCount !== 0)) return false;
    let missingTerms = 0;
    // Canonical findings belong to named instances, including repeated checkers.
    // The undefined key keeps legacy reports limited to one kanji finding per row.
    const kanjiFindingRules = new Set<string | undefined>();
    const dialogueFindingRules = new Set<string>();
    const missingTermsByRule = new Map<string, Set<string>>();
    const namesByRule = new Map<string, Set<string>>();
    for (const finding of row.findings) {
      if (!record(finding)) return false;
      if (finding.code !== "character_glossary_conflict" && finding.glossaryTarget !== undefined) return false;
      let checkedRule: CoreQaRuleResult | undefined;
      if (config !== undefined) {
        if (!text(finding.code) || !text(finding.ruleId) || !Array.isArray(row.ruleResults)) return false;
        checkedRule = row.ruleResults.find(r => record(r) && r.ruleId === finding.ruleId && r.status === "checked");
        if (!checkedRule || !qaRuleApplies(config, checkedRule.ruleId, row.segmentId)) return false;
      }
      if (finding.code === "forbidden_kanji") {
        if ((config === undefined && !value.rules.forbidKanji) || (checkedRule && checkedRule.checker !== "forbid_kanji") || !text(finding.characters) || [...finding.characters].length > 8 || finding.sourceTerm !== null || finding.targetTerm !== null || kanjiFindingRules.has(checkedRule?.ruleId)) return false;
        kanjiFindingRules.add(checkedRule?.ruleId);
      } else if (finding.code === "missing_required_term") {
        if ((config === undefined && !value.rules.checkMandatoryTerms) || (checkedRule && checkedRule.checker !== "mandatory_terms") || !text(finding.sourceTerm) || !text(finding.targetTerm) || finding.characters !== null) return false;
        if (checkedRule) {
          const terms = missingTermsByRule.get(checkedRule.ruleId) ?? new Set<string>();
          const term = JSON.stringify([finding.sourceTerm, finding.targetTerm]);
          if (terms.has(term) || terms.size >= checkedRule.checkedItems) return false;
          terms.add(term);
          missingTermsByRule.set(checkedRule.ruleId, terms);
        }
        missingTerms++;
      } else if (finding.code === "character_glossary_conflict" || finding.code === "missing_character_name") {
        if (checkedRule?.checker !== "character_names" || finding.characters !== null ||
            !text(finding.sourceTerm) || !text(finding.targetTerm)) return false;
        if (finding.code === "character_glossary_conflict" &&
            (!text(finding.glossaryTarget) || finding.glossaryTarget === finding.targetTerm)) return false;
        const names = namesByRule.get(checkedRule.ruleId) ?? new Set<string>();
        const key = JSON.stringify([finding.sourceTerm, finding.targetTerm, finding.glossaryTarget]);
        if (names.has(key) || names.size >= checkedRule.checkedItems) return false;
        names.add(key);
        namesByRule.set(checkedRule.ruleId, names);
      } else if (checkedRule?.checker === "character_names") {
        return false;
      } else if (finding.code === "unbalanced_dialogue_quotes") {
        if (checkedRule?.checker !== "dialogue_quotes" || dialogueFindingRules.has(checkedRule.ruleId) ||
            finding.characters !== null || finding.sourceTerm !== null || finding.targetTerm !== null) return false;
        dialogueFindingRules.add(checkedRule.ruleId);
      } else if (config === undefined || checkedRule?.checker === "dialogue_quotes" || checkedRule?.checker === "forbid_kanji" || checkedRule?.checker === "mandatory_terms" || finding.characters !== null || finding.sourceTerm !== null || finding.targetTerm !== null) return false;
    }
    if (missingTerms > row.checkedTermCount || (config === undefined && !value.rules.checkMandatoryTerms && row.checkedTermCount !== 0)) return false;
    ids.add(row.segmentId);
    totals[row.state as CoreQaState]++;
  }
  if (c.expectedCount !== ids.size || c.unexpectedSegmentIds.some(id => ids.has(id))) return false;
  for (const state of states) {
    if (c[`${state}Count`] !== totals[state]) return false;
  }
  const complete = totals.available + totals.skipped === ids.size && !c.duplicateSegmentIds.length && !c.unexpectedSegmentIds.length;
  return c.status === (complete ? "complete" : "incomplete");
}

// The cursor counts requests. Phase offsets count rows and restart at zero
// after preparation. Only check steps may contribute to saved-row totals.
export type ProjectQaPosition = {
  sessionId: string;
  cursor: number;
  total: number;
  phase: "source" | "dialogue" | "check" | "done";
  offset: number;
  done: boolean;
};

export function isProjectQaStart(value: unknown): value is ProjectQaPosition {
  return record(value) && typeof value.sessionId === "string" && /^[0-9a-f]{32}$/.test(value.sessionId) &&
    value.cursor === 0 && count(value.total) && value.offset === 0 && value.report === undefined &&
    (value.total === 0
      ? value.done === true && value.phase === "done"
      : value.done === false && (value.phase === "source" || value.phase === "check"));
}

export function isProjectQaStep(
  value: unknown,
  previous: ProjectQaPosition,
  config: CoreQaConfiguration,
  seen: ReadonlySet<string>
): value is ProjectQaPosition & { report?: CoreQaReport } {
  if (!record(value) || previous.done || value.sessionId !== previous.sessionId ||
      value.cursor !== previous.cursor + 1 || value.total !== previous.total) return false;
  const size = Math.min(500, previous.total - previous.offset);
  const end = previous.offset + size;
  const phaseComplete = end === previous.total;
  const finished = previous.phase === "check" && phaseComplete;
  if (value.done !== finished || value.offset !== (phaseComplete && !finished ? 0 : end)) return false;
  if (!phaseComplete) {
    if (value.phase !== previous.phase) return false;
  } else if (finished) {
    if (value.phase !== "done") return false;
  } else if (value.phase !== "check" && !(previous.phase === "source" && value.phase === "dialogue")) {
    return false;
  }

  if (previous.phase !== "check") return value.report === undefined && seen.size === 0;
  const report = value.report;
  return seen.size === previous.offset && isTranslationQaReport(report) &&
    report.basis === "current_settings" && matchesQaSelection(report, undefined, config) &&
    report.segments.length === size && !report.completion.duplicateSegmentIds.length &&
    !report.completion.unexpectedSegmentIds.length &&
    report.segments.every(row => {
      if (seen.has(row.segmentId) || row.state === "pending" || row.state === "skipped") return false;
      // The project summary adds this count across batches. Each applied
      // mandatory-term rule contributes separately, even on the same row.
      const terms = row.ruleResults?.reduce((total, rule) =>
        rule.checker === "mandatory_terms" ? total + rule.checkedItems : total, 0);
      return terms === row.checkedTermCount;
    });
}

export function optionalExecutionQa(value: unknown, stage: "preview" | "saved_run", idsOrCount: unknown): boolean {
  if (value === undefined) return true; // Older Core responses remain usable.
  if (!isTranslationQaReport(value) || value.basis !== "execution_request" || value.stage !== stage) return false;
  if (typeof idsOrCount === "number") return value.completion.expectedCount === idsOrCount;
  if (!uniqueIds(idsOrCount) || value.segments.length !== idsOrCount.length) return false;
  const expected = new Set(idsOrCount);
  return value.segments.every(row => expected.has(row.segmentId));
}

export function matchesQaRules(value: CoreQaReport | undefined, rules = DEFAULT_QA_RULES): boolean {
  return value === undefined || (value.rules.forbidKanji === rules.forbidKanji && value.rules.checkMandatoryTerms === rules.checkMandatoryTerms);
}

export function optionalRunExecutionQa(value: unknown, batches: unknown, total: unknown): boolean {
  if (!optionalExecutionQa(value, "saved_run", total)) return false;
  if (value === undefined) return true;
  if (!isTranslationQaReport(value) || !Array.isArray(batches)) return false;
  const states = new Map<string, CoreQaState>();
  const attempted = new Set<string>();
  for (const batch of batches) {
    if (!record(batch) || !uniqueIds(batch.segmentIds)) return false;
    for (const id of batch.segmentIds) {
      if (attempted.has(id)) return false;
      attempted.add(id);
    }
    for (const [key, state] of [["savedSegmentIds", "available"], ["failedSegmentIds", "failed"], ["skippedSegmentIds", "skipped"]] as const) {
      const ids = batch[key];
      if (!uniqueIds(ids)) return false;
      for (const id of ids) {
        if (!batch.segmentIds.includes(id) || states.has(id)) return false;
        states.set(id, state);
      }
    }
  }
  const expected = new Set(value.segments.map(row => row.segmentId));
  return [...attempted].every(id => expected.has(id)) && value.segments.every(row =>
    row.state === (states.get(row.segmentId) ?? (attempted.has(row.segmentId) ? "unverified" : "pending")));
}

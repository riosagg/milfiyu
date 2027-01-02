import { uncheckedQaResults } from "../api/translationQa";
import type { CoreQaReport, CoreQaRules, CoreQaSegment, CoreQaState, CoreQaConfiguration } from "../api/translationQa";

// Composition only: every quality finding comes from a particular Core request.
// The foreground UI sends separate backend requests, so pending client batches
// must not disappear when presenting completion for the whole intended run.
export function combineExecutionQa(
  expectedIds: string[], reports: CoreQaReport[], attemptedIds: string[], rules: CoreQaRules, configuration?: CoreQaConfiguration
): CoreQaReport {
  const byId = new Map<string, CoreQaSegment>();
  const duplicates = new Set<string>();
  const unexpected = new Set<string>();
  const expected = new Set(expectedIds);
  for (const report of reports) {
    for (const id of report.completion.duplicateSegmentIds) duplicates.add(id);
    for (const id of report.completion.unexpectedSegmentIds) unexpected.add(id);
    for (const row of report.segments) {
      if (!expected.has(row.segmentId)) { unexpected.add(row.segmentId); continue; }
      if (byId.has(row.segmentId)) duplicates.add(row.segmentId);
      byId.set(row.segmentId, configuration && !row.ruleResults ? {...row, ruleResults: uncheckedQaResults(row.segmentId, configuration)} : row);
    }
  }
  const attempted = new Set(attemptedIds);
  const segments: CoreQaSegment[] = expectedIds.map(segmentId => byId.get(segmentId) ?? {
    segmentId, displayOrderNumber: null, state: attempted.has(segmentId) ? "unverified" : "pending", checkedTermCount: 0, findings: [], ...(configuration ? {ruleResults: uncheckedQaResults(segmentId, configuration)} : {})
  });
  const count = (state: CoreQaState) => segments.filter(row => row.state === state).length;
  return {
    basis: "execution_request", stage: "saved_run", generatedAt: reports.at(-1)?.generatedAt ?? new Date().toISOString(), rules: { ...rules }, ...(configuration ? {configuration} : {}),
    completion: {
      status: count("available") + count("skipped") === expectedIds.length && !duplicates.size && !unexpected.size ? "complete" : "incomplete",
      expectedCount: expectedIds.length, availableCount: count("available"), missingCount: count("missing"), failedCount: count("failed"),
      skippedCount: count("skipped"), pendingCount: count("pending"), unverifiedCount: count("unverified"),
      duplicateSegmentIds: [...duplicates], unexpectedSegmentIds: [...unexpected]
    }, segments, trace: { providerCalled: false, persisted: false }
  };
}

// B2 validates each batch (including ID uniqueness) before it reaches the UI.
// Keep counters and reviewable details, never the complete sequence of reports.
export function projectQaSummary(total: number, config: CoreQaConfiguration) {
  const findings: CoreQaSegment[] = [];
  const other: CoreQaSegment[] = [];
  const coverage = config.rules.map(({ id, checker }) => ({
    id, checker, checked: 0, not_checked: 0, not_applicable: 0, unsupported: 0, findings: 0
  }));
  const byId = new Map(coverage.map(rule => [rule.id, rule]));
  const counts = {
    processed: 0, available: 0, missing: 0, failed: 0, unverified: 0,
    unchecked: 0, findings: 0, terms: 0
  };
  let generatedAt: string | undefined;
  return {
    append(report: CoreQaReport) {
      generatedAt = report.generatedAt;
      const c = report.completion;
      counts.processed += c.expectedCount;
      counts.available += c.availableCount;
      counts.missing += c.missingCount;
      counts.failed += c.failedCount;
      counts.unverified += c.unverifiedCount;
      for (const row of report.segments) {
        counts.findings += row.findings.length;
        counts.terms += row.checkedTermCount;
        for (const finding of row.findings) {
          const rule = finding.ruleId && byId.get(finding.ruleId);
          if (rule) rule.findings++;
        }
        let unchecked = false;
        let show = row.state !== "available";
        for (const result of row.ruleResults ?? []) {
          const rule = byId.get(result.ruleId);
          if (rule) rule[result.status]++;
          if (result.status !== "checked") show = true;
          if (result.status === "not_checked" || result.status === "unsupported") unchecked = true;
        }
        if (unchecked) counts.unchecked++;
        if (row.findings.length) findings.push(row);
        else if (show) other.push(row);
      }
    },
    finish(stopped: boolean) {
      return {
        total, stopped, generatedAt, counts, coverage,
        pending: total - counts.processed,
        rows: findings.concat(other)
      };
    }
  };
}

export type ProjectQaResult = ReturnType<ReturnType<typeof projectQaSummary>["finish"]>;

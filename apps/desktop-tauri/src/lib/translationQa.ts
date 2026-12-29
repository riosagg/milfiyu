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

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { checkTranslationQa, startProjectQa, listQaCheckers, CoreClientError, type CoreQaReport, type CoreQaConfiguration, type CoreQaChecker } from "../api/coreClient";
import type { CoreClientConfig, CoreProjectQaProgress, CoreProjectQaSession } from "../api/coreClient";
import { projectQaSummary, type ProjectQaResult } from "../lib/translationQa";
import { useI18n, type I18nKey } from "../i18n";

const reasonKeys: Record<string, I18nKey> = {
  no_character_names: "qa.reason.noNames",
  outside_scope: "qa.reason.outsideScope",
  translation_unavailable: "qa.reason.noTranslation",
  result_unavailable: "qa.reason.noResult",
  checker_unavailable: "qa.reason.noChecker",
  no_applied_terms: "qa.reason.noTerms",
  saved_recheck_required: "qa.reason.savedRecheck",
  no_multiline_dialogue: "qa.reason.noDialogue",
  incomplete_dialogue: "qa.reason.incompleteDialogue",
  no_corner_quotes: "qa.reason.noCornerQuotes"
};

const evidenceKeys: Record<string, I18nKey> = {
  character_names: "qa.requiresNames",
  saved_dialogue: "qa.requiresDialogue",
  applied_mandatory_terms: "qa.requiresTerms"
};

type NamePair = [string, string];
function NameAliases({ pairs, busy, onChange }: {
  pairs: NamePair[]; busy: boolean; onChange: (next: NamePair[]) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [alias, setAlias] = useState("");
  const next: NamePair[] = [...pairs, [name.trim(), alias.trim()]];
  const full = pairs.length >= 16 || new TextEncoder().encode(JSON.stringify({allowedAliases: next})).length > 4096;
  const duplicate = pairs.some(([n, a]) => n === name.trim() && a === alias.trim());
  return <details>
    <summary>{t("qa.aliases", { count: pairs.length })}</summary>
    {pairs.map(([n, a], i) => <div className="qa-controls" key={i}>
      <span>{n} → {a}</span>
      <button type="button" disabled={busy} onClick={() => onChange(pairs.filter((_, j) => i !== j))}>{t("qa.removeAlias")}</button>
    </div>)}
    <div className="qa-controls qa-name-inputs">
      <input className="input" disabled={busy} value={name} onChange={e => setName(e.target.value)}
        aria-label={t("qa.registeredName")} placeholder={t("qa.registeredName")} />
      <input className="input" disabled={busy} value={alias} onChange={e => setAlias(e.target.value)}
        aria-label={t("qa.allowedName")} placeholder={t("qa.allowedName")} />
      <button type="button" disabled={busy || !name.trim() || !alias.trim() || duplicate || full}
        onClick={() => { onChange(next); setName(""); setAlias(""); }}>{t("qa.addAlias")}</button>
    </div>
    {full && <p className="small">{t("qa.aliasLimit")}</p>}
  </details>;
}

function release(session: CoreProjectQaSession) {
  // Invalidate the UI immediately. Core expires abandoned sessions if close fails.
  void session.close().catch(() => {});
}

type Props = {
  connection: CoreClientConfig; projectPath: string; enabled: boolean; busy: boolean;
  selectedIds: string[]; rowsRevision: unknown; revision: number;
  configuration: CoreQaConfiguration; onConfigurationChange: (configuration: CoreQaConfiguration) => void;
  execution: CoreQaReport | null;
};
export function TranslationQaPanel({ connection, projectPath, enabled, busy, selectedIds, rowsRevision, revision, configuration, onConfigurationChange, execution }: Props) {
  const { t, language } = useI18n();
  const [scope, setScope] = useState("project");
  const [opened, setOpened] = useState(false);
  const [current, setCurrent] = useState<CoreQaReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<I18nKey | null>(null);
  const [progress, setProgress] = useState<CoreProjectQaProgress | null>(null);
  const [projectResult, setProjectResult] = useState<ProjectQaResult | null>(null);
  const activeProject = useRef<{
    session: CoreProjectQaSession;
    summary: ReturnType<typeof projectQaSummary>;
  } | null>(null);
  const [checkers, setCheckers] = useState<CoreQaChecker[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [newChecker, setNewChecker] = useState("");
  const nextRule = useRef(0);
  const sequence = useRef(0);
  useEffect(() => {
    if (!opened) return;
    let active = true;
    setCheckers([]); setCatalogError(false);
    void listQaCheckers(connection).then(items => { if (active) { setCheckers(items); setNewChecker(items[0]?.id ?? ""); } }, () => { if (active) setCatalogError(true); });
    return () => { active = false; };
  }, [connection.baseUrl, connection.token, catalogRevision, opened]);
  const targetKey = scope === "selected" ? selectedIds.join("\0") : "project";
  const configurationKey = JSON.stringify(configuration);
  useLayoutEffect(() => {
    sequence.current++;
    setCurrent(null);
    setProjectResult(null);
    setProgress(null);
    setLoading(false);
    setError(null);
    return () => {
      sequence.current++;
      if (activeProject.current) release(activeProject.current.session);
      activeProject.current = null;
    };
  }, [projectPath, connection.baseUrl, connection.token, enabled, busy, rowsRevision, revision, scope, targetKey, configurationKey]);
  const setApplication = (id: string, selected: boolean) => {
    if (selected && !selectedIds.length) return;
    onConfigurationChange({ ...configuration, applications: [...configuration.applications.filter(a => a.ruleId !== id), { ruleId: id, scope: selected ? {type:"segments",segmentIds:[...selectedIds]} : {type:"targets"} }] });
  };
  const addRule = () => {
    if (!newChecker || configuration.rules.length >= 32) return;
    let id: string;
    do { id = `qa-${++nextRule.current}`; } while (configuration.rules.some(r => r.id === id));
    onConfigurationChange({rules:[...configuration.rules,{id,checker:newChecker,parameters:{}}], applications:[...configuration.applications,{ruleId:id,scope:{type:"targets"}}]});
  };
  const stop = () => {
    ++sequence.current;
    const active = activeProject.current;
    activeProject.current = null;
    setLoading(false);
    setProgress(null);
    if (active) {
      setProjectResult(active.summary.finish(true));
      release(active.session);
    } else {
      // Start may still be outstanding. Its late response is closed below.
      setError("qa.stoppedBeforeStart");
    }
  };

  const run = async () => {
    if (!enabled || busy || loading || (scope === "selected" && !selectedIds.length)) return;
    const request = ++sequence.current;
    setCurrent(null);
    setProjectResult(null);
    setProgress(null);
    setLoading(true);
    setError(null);
    try {
      if (scope === "selected") {
        if (selectedIds.length > 500) {
          setError("qa.limit");
          return;
        }
        const result = await checkTranslationQa(connection, { projectPath, segmentIds: [...selectedIds], qaConfig: configuration });
        if (sequence.current === request) setCurrent(result);
        return;
      }
      const session = await startProjectQa(connection, { projectPath, qaConfig: configuration });
      if (sequence.current !== request) {
        release(session);
        return;
      }
      const summary = projectQaSummary(session.progress.total, configuration);
      activeProject.current = { session, summary };
      setProgress(session.progress);
      while (!session.progress.done) {
        const step = await session.step();
        if (sequence.current !== request) return;
        if (step.report) summary.append(step.report);
        setProgress(session.progress);
      }
      setProjectResult(summary.finish(false));
    } catch (cause) {
      if (sequence.current !== request) return;
      const code = cause instanceof CoreClientError ? cause.code : "";
      setError(code === "qa_state_changed" ? "qa.changed"
        : code === "qa_unsupported" ? "qa.upgrade"
        : code === "qa_session_not_found" ? "qa.expired"
        : code === "qa_busy" ? "qa.busy"
        : code === "qa_target_limit" ? "qa.limit" : "qa.failed");
    } finally {
      if (sequence.current === request) {
        if (activeProject.current) release(activeProject.current.session);
        activeProject.current = null;
        setProgress(null);
        setLoading(false);
      }
    }
  };
  return <details className="translation-qa" onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>{t("qa.title")}</summary>
    <div className="translation-qa-body">
      <p className="muted small">{t("qa.help")}</p>
      {catalogError ? <p role="alert">{t("qa.catalogFailed")} <button type="button" onClick={() => setCatalogRevision(v => v + 1)}>{t("qa.catalogRetry")}</button></p> : null}
      <div className="qa-controls">
        <select className="select" aria-label={t("qa.addChecker")} disabled={busy || !checkers.length} value={newChecker} onChange={e => setNewChecker(e.target.value)}>
          {checkers.map(c => <option key={c.id} value={c.id}>{language === "ja" ? c.label.ja : c.label.en}</option>)}
        </select>
        <button type="button" disabled={busy || !checkers.length || configuration.rules.length >= 32} onClick={addRule}>{t("qa.addRule")}</button>
      </div>
      {!configuration.rules.length ? <p className="human-note-copy">{t("qa.noRules")}</p> : null}
      {configuration.rules.map((rule, index) => {
        const descriptor = checkers.find(c => c.id === rule.checker);
        const application = configuration.applications.find(a => a.ruleId === rule.id);
        return <div className="qa-rule-editor" key={rule.id}>
          <strong>{index + 1}. {descriptor ? language === "ja" ? descriptor.label.ja : descriptor.label.en : t("qa.unknownChecker")}</strong>
          <p className="muted small">{t(evidenceKeys[descriptor?.requires ?? ""] ?? "qa.requiresExplicit")}</p>
          {rule.checker === "character_names" && <NameAliases busy={busy}
            pairs={(rule.parameters?.allowedAliases ?? []) as NamePair[]}
            onChange={pairs => onConfigurationChange({ ...configuration, rules: configuration.rules.map(r =>
              r.id === rule.id ? { ...r, parameters: pairs.length ? { allowedAliases: pairs } : {} } : r) })} />}
          <div className="qa-controls">
            <button type="button" disabled={busy} aria-pressed={application?.scope.type === "targets"} onClick={() => setApplication(rule.id, false)}>{t("qa.allTargets")}</button>
            <button type="button" disabled={busy || !selectedIds.length} onClick={() => setApplication(rule.id, true)}>{t("qa.useSelected")}</button>
            <span>{application?.scope.type === "segments" ? t("qa.boundCount",{count:application.scope.segmentIds.length}) : t("qa.allTargets")}</span>
            <button type="button" disabled={busy} onClick={() => onConfigurationChange({rules:configuration.rules.filter(r=>r.id!==rule.id),applications:configuration.applications.filter(a=>a.ruleId!==rule.id)})}>{t("qa.removeRule")}</button>
          </div>
        </div>;
      })}
      <p className="muted small">{t("qa.ruleTiming")}</p>
      <div className="qa-controls">
        <select className="select" aria-label={t("qa.scope")} disabled={busy} value={scope} onChange={e => setScope(e.target.value)}>
          <option value="project">{t("qa.project")}</option><option value="selected">{t("qa.selected")}</option>
        </select>
        <button type="button" disabled={!enabled || busy || loading || (scope === "selected" && !selectedIds.length)} onClick={() => void run()}>
          {t(loading ? "qa.loading" : projectResult?.stopped ? "qa.restart" : "qa.runCurrent")}
        </button>
        {loading && scope === "project" && <button type="button" onClick={stop}>{t("qa.stop")}</button>}
      </div>
      {loading && scope === "project" && <ProjectProgress progress={progress} />}
      {error && <p role="alert">{t(error)}</p>}
      {projectResult && <ProjectResult result={projectResult} checkers={checkers} />}
      {current && <QaReportView report={current} checkers={checkers} />}
      {!loading && !projectResult && !current && !error && <p className="muted small">{t("qa.manual")}</p>}
      {execution ? <QaReportView report={execution} checkers={checkers} /> : <p className="muted small">{t("qa.noExecution")}</p>}
    </div>
  </details>;
}

function ProjectProgress({ progress }: { progress: CoreProjectQaProgress | null }) {
  const { t } = useI18n();
  const label = !progress ? t("qa.starting")
    : t(progress.phase === "source" ? "qa.preparingSource"
      : progress.phase === "dialogue" ? "qa.preparingDialogue" : "qa.checking",
      { count: progress.offset, total: progress.total });
  return <div className="qa-progress">
    <span role="status">{label}</span>
    <progress aria-label={label} max={progress?.total || 1} value={progress?.offset} />
  </div>;
}

function ProjectResult({ result, checkers }: { result: ProjectQaResult; checkers: CoreQaChecker[] }) {
  const { t, language } = useI18n();
  const { total, stopped, pending, counts, rows, coverage, generatedAt } = result;
  const label = t("qa.currentBasis");
  return <section className="qa-report" aria-label={label}>
    <h3>{label}</h3>
    <p className={stopped ? "qa-stopped" : undefined} role="status">
      <strong>{t(stopped ? "qa.stopped" : "qa.finished", { count: counts.processed, total, pending })}</strong>
    </p>
    {stopped && <p className="muted small">{t("qa.restartHint")}</p>}
    {!total && <p>{t("qa.empty")}</p>}
    {counts.processed > 0 && <>
      {generatedAt && <QaTime value={generatedAt} />}
      <p className="human-note-copy">{t("qa.currentNote")}</p>
      <p>{t("qa.projectCounts", counts)}</p>
      <p>{t("qa.findings", { findings: counts.findings, terms: counts.terms })}</p>
      {!coverage.length ? <p>{t("qa.noRules")}</p> : <>
        <p>{t("qa.uncheckedRows", { count: counts.unchecked })}</p>
        <details className="qa-coverage">
          <summary>{t("qa.ruleBreakdown", { count: coverage.length })}</summary>
          {coverage.map((rule, index) => {
            const checker = checkers.find(c => c.id === rule.checker);
            return <div key={rule.id}>
              <strong>{index + 1}. {checker ? checker.label[language] : t("qa.unknownChecker")}</strong>
              <p className="small">{t("qa.ruleCounts", rule)}</p>
            </div>;
          })}
        </details>
      </>}
      <QaRows rows={rows} original={rows} checkers={checkers} />
    </>}
  </section>;
}

function QaTime({ value }: { value: string }) {
  const { t, language } = useI18n();
  const generated = new Date(value.startsWith("unix:") ? Number(value.slice(5)) * 1000 : value);
  const timestamp = Number.isNaN(generated.getTime()) ? "—" : generated.toLocaleString(language === "ja" ? "ja-JP" : "en-US");
  return <p className="muted small">{t("qa.generated", { time: timestamp })}</p>;
}

export function QaReportView({ report, checkers = [] }: { report: CoreQaReport; checkers?: CoreQaChecker[] }) {
  const { t } = useI18n();
  const c = report.completion;
  const rows = report.segments.filter(row => (row.state !== "available" && row.state !== "skipped") || row.findings.length || row.ruleResults?.some(r=>r.status!=="checked"));
  // Keep findings ahead of rows with no applicable names or dialogue.
  if (report.configuration?.rules.some(rule => rule.checker === "dialogue_quotes" || rule.checker === "character_names")) {
    rows.sort((a, b) => Number(b.findings.length > 0) - Number(a.findings.length > 0));
  }
  const findings = report.segments.reduce((n, row) => n + row.findings.length, 0);
  const terms = report.segments.reduce((n, row) => n + row.checkedTermCount, 0);
  const label = t(report.basis === "current_settings" ? "qa.currentBasis" : "qa.executionBasis");
  const assessments = report.segments.flatMap(r=>r.ruleResults??[]);
  const checked = assessments.filter(r=>r.status==="checked").length;
  const outside = assessments.filter(r=>r.status==="not_applicable").length;
  const unchecked = assessments.length - checked - outside;
  return <section className="qa-report" aria-label={label}>
    <h3>{label}</h3>
    <QaTime value={report.generatedAt} />
    <p className="human-note-copy">{t(report.basis === "current_settings" ? "qa.currentNote" : "qa.executionNote")}</p>
    <p className="muted small">{t(report.stage === "preview" ? "qa.stage.preview" : report.stage === "saved_run" ? "qa.stage.savedRun" : "qa.stage.savedCurrent")}</p>
    <p><strong>{t(c.status === "complete" ? "qa.complete" : "qa.incomplete")}</strong> — {t("qa.counts", { expected: c.expectedCount, available: c.availableCount, missing: c.missingCount, failed: c.failedCount, skipped: c.skippedCount, pending: c.pendingCount, unverified: c.unverifiedCount })}</p>
    <p>{t("qa.findings", { findings, terms })}</p>
    {report.configuration ? <>
      <p className="muted small">{t("qa.configSnapshot",{count:report.configuration.rules.length})}</p>
      {!report.configuration.rules.length ? <p>{t("qa.noRules")}</p> : <p>{t("qa.coverage",{checked,outside,unchecked})}</p>}
    </> : <><p className="muted small">{t("qa.snapshotRules", { kanji: t(report.rules.forbidKanji ? "qa.on" : "qa.off"), terms: t(report.rules.checkMandatoryTerms ? "qa.on" : "qa.off") })}</p><p>{t("qa.legacyCoverage")}</p></>}
    {c.duplicateSegmentIds.length || c.unexpectedSegmentIds.length ? <p role="alert">{t("qa.idMismatch", { duplicate: c.duplicateSegmentIds.length, unexpected: c.unexpectedSegmentIds.length })}</p> : null}
    {!c.expectedCount ? <p>{t("qa.empty")}</p> : null}
    <QaRows rows={rows} original={report.segments} checkers={checkers} />
  </section>;
}

function QaRows({ rows, original, checkers }: {
  rows: CoreQaReport["segments"]; original: CoreQaReport["segments"]; checkers: CoreQaChecker[];
}) {
  const { t, language } = useI18n();
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [original]);
  const first = page * 25;
  const stateKeys: Record<string, I18nKey> = { available: "qa.state.available", missing: "qa.state.missing", failed: "qa.state.failed", pending: "qa.state.pending", skipped: "qa.state.skipped", unverified: "qa.state.unverified" };
  return <>
    {rows.slice(first, first + 25).map(row => {
      const position = row.displayOrderNumber ?? original.indexOf(row) + 1;
      return <div className="qa-row" key={row.segmentId}>
        <strong>{t(row.displayOrderNumber === null ? "qa.targetNumber" : "qa.rowNumber", { number: position })} — {t(stateKeys[row.state])}</strong>
        {row.findings.map((finding, index) => {
          let message = t("qa.genericFinding");
          if (finding.code === "character_glossary_conflict") {
            message = t("qa.nameConflict", { source: finding.sourceTerm ?? "", target: finding.targetTerm ?? "", glossary: finding.glossaryTarget ?? "" });
          } else if (finding.code === "missing_character_name") {
            message = t("qa.nameMissing", { source: finding.sourceTerm ?? "", target: finding.targetTerm ?? "" });
          } else if (finding.code === "unbalanced_dialogue_quotes") {
            message = t("qa.dialogueFinding");
          } else if (finding.code === "forbidden_kanji") {
            message = t("qa.kanjiFinding", { characters: finding.characters ?? "" });
          } else if (finding.code === "missing_required_term") {
            message = t("qa.termFinding", { source: finding.sourceTerm ?? "", target: finding.targetTerm ?? "" });
          }
          return <p className="text-wrap-anywhere" key={index}>{message}</p>;
        })}
        {row.ruleResults?.map(result => {
          const descriptor = checkers.find(c=>c.id===result.checker);
          const resultKeys: Record<string,I18nKey> = {checked:"qa.result.checked",not_applicable:"qa.result.notApplicable",unsupported:"qa.result.unsupported",not_checked:"qa.result.notChecked"};
          return <p className="small" key={result.ruleId}>{descriptor ? language === "ja" ? descriptor.label.ja : descriptor.label.en : t("qa.registeredCheck")}：{t(resultKeys[result.status])}{result.reason ? ` — ${t(reasonKeys[result.reason]??"qa.reason.noResult")}` : ""}</p>;
        })}
        <details><summary>{t("qa.internalId")}</summary><code className="text-wrap-anywhere">{row.segmentId}</code></details>
      </div>;
    })}
    {rows.length > 25 ? <div className="qa-controls">
      <span>{t("qa.page", { start: first + 1, end: Math.min(first + 25, rows.length), total: rows.length })}</span>
      <button type="button" disabled={!page} onClick={() => setPage(p => p - 1)}>{t("qa.previous")}</button>
      <button type="button" disabled={first + 25 >= rows.length} onClick={() => setPage(p => p + 1)}>{t("qa.next")}</button>
    </div> : null}
  </>;
}

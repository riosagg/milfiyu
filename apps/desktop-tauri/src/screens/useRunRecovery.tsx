import { useEffect, useState } from "react";
import { readRunRecovery, type RunRecovery } from "../api/coreClient";
import { useI18n } from "../i18n";
import type { CoreConnectionConfig } from "../types/ui";

// Load only on request. Row IDs and a run ID are never a provider configuration.
export function useRunRecovery(config: CoreConnectionConfig, active: boolean, running: boolean) {
  const { language, t } = useI18n();
  const { token, baseUrl } = config;
  const path = config.projectPath.trim();
  const [request, refresh] = useState(0);
  const [selection, select] = useState<string>();
  const [result, setResult] = useState<{ path: string; data?: RunRecovery }>();
  useEffect(() => {
    if (!active) {
      setResult(undefined);
      select(undefined);
      return;
    }
    if (running) return;
    let disposed = false;
    setResult(undefined);
    void readRunRecovery({ baseUrl, token }, path).then(
      data => { if (!disposed) setResult({ path, data }); },
      () => { if (!disposed) setResult({ path }); }
    );
    return () => { disposed = true; };
  }, [active, path, token, baseUrl, request, running]);
  const loaded = active && result?.path === path;
  const data = loaded ? result.data : undefined;
  const runs = data?.runs ?? [];
  const run = selection === undefined
    ? runs.find(r => r.remainingIds.length || r.unknown.length) ?? runs[0]
    : runs.find(r => r.runId === selection);
  // Never broaden an explicitly selected run to the whole project if it disappears.
  const missingRun = Boolean(selection && !run);
  const ids = missingRun ? undefined : run?.remainingIds ?? data?.unfinishedIds;
  async function stillEligible(planned: string[]) {
    // Explicit ID plans can also translate previously translated rows. Check the
    // recovery scope again after planning, before allowing external confirmation.
    const current = await readRunRecovery({ baseUrl, token }, path);
    const eligible = new Set(run ? current.runs.find(r => r.runId === run.runId)?.remainingIds : current.unfinishedIds);
    return planned.every(id => eligible.has(id));
  }
  const unknown = run?.unknown ?? [...new Set(runs.flatMap(r => r.unknown))];
  const panel = active && (
    <div className="run-recovery project-preview small">
      <div className="toolbar">
        <label htmlFor="resume-run">{t("segments.recovery.source")}</label>
        <button type="button" className="compact-secondary-button" disabled={running || !loaded}
          onClick={() => refresh(n => n + 1)}>{t("segments.recovery.reload")}</button>
      </div>
      {data && <select className="compact-select" id="resume-run" disabled={running} value={missingRun ? selection : run?.runId ?? ""}
        onChange={e => select(e.target.value)}>
        {missingRun && <option value={selection} disabled>{t("segments.recovery.empty")}</option>}
        {runs.map((r, i) => <option key={r.runId} value={r.runId}>
          {new Date(r.startedMs).toLocaleString(language)} · #{runs.length - i}
        </option>)}
        <option value="">{t("segments.recovery.all")}</option>
      </select>}
      <div role="status" className="run-recovery-summary">
        {!loaded ? t("segments.recovery.loading") : !data ? t("segments.recovery.error")
          : missingRun ? t("segments.recovery.changed") : run ? <>
            <span>{t("segments.recovery.saved", { count: run.saved })}</span>{" "}
            <span>{t("segments.recovery.failed", { count: run.failed })}</span>{" "}
            <span>{t("segments.recovery.pending", { count: run.pending })}</span>{" "}
            <span>{t("segments.recovery.unknownCount", { count: unknown.length })}</span>{" "}
            <span>{t("segments.recovery.skipped", { count: run.skipped })}</span>
          </> : t("segments.recovery.count", { count: ids?.length ?? 0 })}
      </div>
      {run && !running && <strong>{t("segments.recovery.count", { count: ids?.length ?? 0 })}</strong>}
      {unknown.length > 0 && <div className="context-preview-warning context-preview-warning-subtle">
        {t("segments.recovery.unknown", { rows: unknown.map(n => "#" + n).join(", ") })}
      </div>}
      {data && !running && !ids?.length && <strong>{t("segments.recovery.empty")}</strong>}
      {run && <span className="muted">{t("segments.recovery.excluded")}</span>}
    </div>
  );
  return { ids, runId: run?.runId, panel, request, stillEligible, reload: () => refresh(n => n + 1) };
}

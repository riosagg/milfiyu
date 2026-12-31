import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { projectBackups, type AutomaticStatus, type CoreProjectDto } from "../api/coreClient";
import { useI18n } from "../i18n";
import type { CoreConnectionState } from "../types/ui";

const IDLE_MS = 10_000;
const POLL_MS = 15_000;
const RETRY_MS = 60_000;
const notices = {
  backup_no_space: "backup.space",
  automatic_state_error: "backup.autoStateError",
  cleanup_warning: "backup.autoCleanup",
  network_error: "backup.autoNetwork",
  invalid_backup: "backup.corrupt",
  unsupported_schema_version: "backup.version",
  not_found: "backup.oldCore"
} as const;

type Session = {
  project: CoreProjectDto;
  status?: AutomaticStatus;
  pending: boolean;
  warning: string;
  configure: (enabled: boolean | "status") => void;
};

const Context = createContext<Session | null>(null);

// Keep one timer for the open project across screen changes. The Core owns
// eligibility, persistence and retention. Closing the app never awaits a poll.
export function AutomaticBackupProvider({ config, project, children }: {
  config: CoreConnectionState;
  project: CoreProjectDto | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [session, setSession] = useState<Session | null>(null);
  const { baseUrl, token } = config;
  const ready = Boolean(baseUrl && token && (!config.managedByTauri || config.status === "connected"));
  const active = ready && project?.projectPath === config.projectPath ? project : null;
  useEffect(() => {
    setSession(null);
    if (!active) return;
    const api = projectBackups({ baseUrl, token });
    let disposed = false;
    let running = false;
    let lastActivity = Date.now();
    let retryAfter = 0;
    let status: AutomaticStatus | undefined;
    let warning = "";
    const configure = (action: boolean | "status") => { void request(action); };
    function show(pending: boolean) {
      if (!disposed && active) setSession({ project: active, status, pending, warning, configure });
    }
    async function request(action: boolean | "check" | "status") {
      if (disposed || !active || running) return;
      running = true;
      const check = action === "check";
      // Don't re-render unrelated workspaces for fast, unchanged polls.
      let shown = !check;
      if (shown) show(true);
      const slow = check ? window.setTimeout(() => { shown = true; show(true); }, 300) : undefined;
      let changed = false;
      try {
        const result = await api.automatic(active.projectPath, action);
        if (disposed) return;
        if (check && result.outcome === "deferred") return;
        const different = result.lastSuccessMs !== status?.lastSuccessMs || result.enabled !== status?.enabled;
        status = result;
        if (check && !different && result.outcome === "idle" && (!warning || warning === "cleanup_warning")) return;
        changed = true;
        warning = result.outcome === "cleanup_warning" ? "cleanup_warning" : "";
        retryAfter = 0;
      } catch (reason) {
        if (disposed) return;
        const code = (reason as {code?: string})?.code;
        if (check && (code === "core_busy" || code === "project_busy")) return;
        changed = true;
        warning = code || "unknown";
        retryAfter = Date.now() + RETRY_MS;
        // Re-read settings after an uncertain toggle. Never replay a write.
        if (typeof action === "boolean") status = undefined;
      } finally {
        window.clearTimeout(slow);
        running = false;
        if (shown || changed) show(false);
      }
    }
    const activity = () => { lastActivity = Date.now(); };
    const events = ["pointerdown", "keydown", "input", "wheel"];
    for (const event of events) window.addEventListener(event, activity, true);
    void request("status");
    const timer = window.setInterval(() => {
      if (running || Date.now() < retryAfter || Date.now() - lastActivity < IDLE_MS ||
          document.querySelector("dialog[open], [aria-modal=true], [data-project-busy=true]")) return;
      if (!status) void request("status");
      else if (status.enabled) void request("check");
    }, POLL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      for (const event of events) window.removeEventListener(event, activity, true);
    };
  }, [active, baseUrl, token]);
  const value = session?.project === active ? session : null;
  const code = value?.warning;
  return <Context.Provider value={value}>
    {code && <div className="project-problem small" role="alert">
      <strong>{t("backup.autoTitle")}　</strong>
      {t(Object.hasOwn(notices, code) ? notices[code as keyof typeof notices] : "backup.autoFailed")}
    </div>}
    {children}
  </Context.Provider>;
}

export function AutomaticBackupSettings({ disabled }: { disabled: boolean }) {
  const value = useContext(Context);
  const { t, language } = useI18n();
  if (!value) return null;
  const { status, pending, configure } = value;
  const label = !status ? t(pending ? "backup.working" : "backup.autoUnavailable")
    : t(status.enabled ? "backup.autoOn" : "backup.autoOff");
  return <details className="automatic-backup small">
    <summary>{t("backup.autoTitle")}　{label}
      {status?.lastSuccessMs != null && <span className="muted">　{t("backup.autoLast")} {new Date(status.lastSuccessMs).toLocaleString(language, {dateStyle:"short", timeStyle:"short"})}</span>}
    </summary>
    <div className="project-preview">
      <div>{t("backup.autoSchedule")}</div>
      <div>{t("backup.autoRetention")}</div>
      <div className="muted">{t("backup.privacy")}</div>
      <div className="project-actions">
        <button disabled={disabled || pending} onClick={() => configure(status ? !status.enabled : "status")}>
          {t(!status ? "backup.autoRetry" : status.enabled ? "backup.autoDisable" : "backup.autoEnable")}
        </button>
        {status?.enabled && status.lastSuccessMs === null && <span className="muted">{t("backup.autoWaiting")}</span>}
      </div>
    </div>
  </details>;
}

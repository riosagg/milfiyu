import { useRef, useState } from "react";
import { AutomaticBackupSettings } from "./AutomaticBackup";
import { projectBackups, type BackupEntry, type BackupSource, type BackupSummary } from "../api/coreClient";
import { useI18n } from "../i18n";
import type { DashboardScreenProps } from "../screens/DashboardScreen";
import { isTauriRuntime, selectProjectFolderFromTauri } from "../tauriCore";
import { folderName, join, ProjectDialog, validName } from "./ProjectDialog";

type Step = "create" | "created" | "list" | "external" | "select" | "done";
type Selection = Awaited<ReturnType<ReturnType<typeof projectBackups>["verify"]>>;
type Props = {
  config: DashboardScreenProps["coreConnection"];
  current: string;
  name?: string;
  disabled: boolean;
  onOpen: DashboardScreenProps["onOpenProject"];
};

function Summary({ backup }: { backup: BackupSummary }) {
  const { language, t } = useI18n();
  const size = backup.dataBytes < 1048576
    ? Math.ceil(backup.dataBytes / 1024) + " KiB"
    : (backup.dataBytes / 1048576).toFixed(1) + " MiB";
  return <>
    <div className="backup-summary">
      <strong>{new Date(backup.createdAtMs).toLocaleString(language)}</strong>
      <span className="small">{t(backup.kind === "automatic" ? "backup.automatic" : "backup.manual")} · {t(backup.status === "verified" ? "backup.verified" : "backup.unchecked")}</span>
    </div>
    <div className="backup-summary small muted">
      <span>{t("backup.rows")}　{backup.translatedCount} / {backup.segmentCount}</span>
      <span>{size}</span>
    </div>
  </>;
}

const errorKeys = {
  folder_exists: "backup.conflict", backup_exists: "backup.conflict", invalid_destination: "backup.destinationError",
  project_busy: "backup.inUse", core_busy: "backup.inUse", backup_no_space: "backup.space",
  invalid_backup: "backup.corrupt", backup_not_found: "backup.corrupt", backup_changed: "backup.changed",
  unsupported_backup_version: "backup.version", unsupported_schema_version: "backup.version",
  not_found: "backup.oldCore", invalid_response: "backup.unknown", network_error: "backup.unknown"
} as const;

export function BackupActions({ config, current, name, disabled, onOpen }: Props) {
  const { t, language } = useI18n();
  const [step, setStep] = useState<Step | null>(null);
  const [entries, setEntries] = useState<BackupEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [created, setCreated] = useState<BackupSummary | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [folder, setFolder] = useState("");
  const [parent, setParent] = useState("");
  const [child, setChild] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const api = projectBackups(config);
  const root = current && join(current, "backups");
  const destination = parent.trim() && validName(child) ? join(parent.trim(), child) : "";

  async function run(operation: () => Promise<void>) {
    if (locked.current || disabled) return;
    locked.current = true;
    setError("");
    setBusy(true);
    try {
      await operation();
    } catch (reason) {
      const code = (reason as { code?: string } | null)?.code;
      const key = code && Object.hasOwn(errorKeys, code) ? errorKeys[code as keyof typeof errorKeys] : "backup.failed";
      setError(t(step === "done" ? "backup.openError" : key));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function close() {
    setStep(null);
    setError("");
    setSelection(null);
    setCreated(null);
    setEntries([]);
    setNext(null);
    setFolder("");
    setParent("");
  }

  async function list(before?: string) {
    const result = await api.list(current, before);
    setEntries(previous => before ? [...previous, ...result.entries] : result.entries);
    setNext(result.next);
  }

  async function verify(source: BackupSource) {
    const checked = await api.verify(source);
    setSelection(checked);
    setEntries(rows => rows.map(row => row.backupId === checked.backup.backupId ? checked.backup : row));
    const date = new Date(checked.backup.createdAtMs);
    const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
      .map(n => String(n).padStart(2, "0")).join("");
    const title = "projectPath" in source && name ? Array.from(folderName(name)).slice(0, 60).join("") : "";
    const proposed = title + t("backup.suffix");
    setChild(title && validName(proposed) ? proposed : t("backup.prefix") + stamp);
    setStep("select");
  }

  function pathField(source: boolean) {
    const value = source ? folder : parent;
    const update = source ? setFolder : setParent;
    const id = source ? "backup-source" : "restore-parent";
    return <div className="backup-folders">
      <label className="field-label" htmlFor={id}>{t(source ? "backup.source" : "backup.parent")}</label>
      <div className="project-actions">
        <input id={id} className="input" value={value} onChange={e => { setError(""); update(e.target.value); }} />
        {isTauriRuntime() && <button onClick={() => void run(async () => {
          const path = await selectProjectFolderFromTauri(source ? "backup" : "parent", language, value || undefined);
          if (path) update(path);
        })}>{t("projects.browse")}</button>}
      </div>
    </div>;
  }

  const finished = step === "created" || step === "done";
  const invalid = child && !validName(child);
  return <>
    <div className="project-actions backup-actions">
      {current && <>
        <button className="compact-secondary-button" disabled={disabled} onClick={() => setStep("create")}>{t("backup.create")}</button>
        <button className="compact-secondary-button" disabled={disabled} onClick={() => {
          setStep("list"); void run(() => list());
        }}>{t("backup.list")}</button>
      </>}
      <button className="compact-secondary-button" disabled={disabled} onClick={() => setStep("external")}>{t("backup.external")}</button>
    </div>
    {current && <AutomaticBackupSettings disabled={disabled || Boolean(step)} />}
    {step && <ProjectDialog key={step} title={t(`backup.${step}`)} busy={busy} cancel={close}>
      <fieldset disabled={busy || disabled} aria-busy={busy}>
        {(step === "create" || step === "list") && <div className="project-preview">
          <strong>{name}</strong>
          <div className="small muted">{t("backup.location")}</div>
          <span>{root}</span>
        </div>}
        {step === "create" && <>
          <span>{t("backup.saved")}</span>
          <span className="small muted">{t("backup.privacy")}</span>
        </>}
        {step === "created" && created && <>
          <Summary backup={created} />
          <span className="small">{t("backup.store")}</span>
          <div className="project-preview">{join(root, created.backupId)}</div>
        </>}
        {step === "list" && <div className="backup-list">
          {!busy && !error && !entries.length && <span>{t("backup.empty")}</span>}
          {entries.map(row => <div className="project-preview" key={row.backupId}>
            {row.status === "invalid"
              ? <span>{t(row.error === "unsupported_backup_version" ? "backup.version" : "backup.corrupt")}</span>
              : <Summary backup={row} />}
            <span className="small muted">{row.backupId}</span>
            {row.status !== "invalid" && <div className="project-actions project-footer">
              <button onClick={() => void run(() => verify({ projectPath: current, backupId: row.backupId }))}>
                {t("backup.select")}
              </button>
            </div>}
          </div>)}
          {next && <button onClick={() => void run(() => list(next))}>{t("backup.next")}</button>}
        </div>}
        {step === "external" && <>
          <span>{t("backup.hint")}</span>
          {pathField(true)}
        </>}
        {step === "select" && selection && <>
          <div className="project-preview">
            <Summary backup={selection.backup} />
            <span className="small muted">{"backupPath" in selection.source
              ? selection.source.backupPath : join(root, selection.backup.backupId)}</span>
          </div>
          {pathField(false)}
          <label className="field-label" htmlFor="restore-child">{t("backup.folder")}</label>
          <input className="input" id="restore-child" value={child} onChange={e => { setChild(e.target.value); setError(""); }} />
          <div className="project-preview">
            <span className="small muted">{t("backup.destination")}</span>
            <output>{!child || invalid ? t("projects.invalid") : destination || t("backup.needParent")}</output>
          </div>
          <span className="small">{t("backup.safe")}</span>
        </>}
        {step === "done" && <>
          <div className="project-preview"><span className="small muted">{t("backup.destination")}</span>{destination}</div>
          <span>{t("backup.restored")}</span>
        </>}
        {error && <div className="project-problem" role="alert">{error}</div>}
        {busy && <span role="status">{t("backup.working")}</span>}
        <div className="project-actions project-footer">
          <button disabled={busy} onClick={close}>{t(finished || step === "list" ? "backup.close" : "projects.cancel")}</button>
          {step === "create" && <button className="primary-button" onClick={() => void run(async () => {
            setCreated(await api.create(current)); setStep("created");
          })}>{t("backup.create")}</button>}
          {step === "external" && <button className="primary-button" disabled={!folder.trim()}
            onClick={() => void run(() => verify({ backupPath: folder.trim() }))}>{t("backup.inspect")}</button>}
          {step === "select" && selection && <>
            <button onClick={() => { setError(""); setStep("backupPath" in selection.source ? "external" : "list"); }}>{t("backup.back")}</button>
            <button className="primary-button" disabled={!destination} onClick={() => void run(async () => {
              await api.restore(selection, destination); setStep("done");
            })}>{t("backup.commit")}</button>
          </>}
          {step === "done" && <button className="primary-button" onClick={() => void run(async () => {
            await onOpen(destination); close();
          })}>{t("backup.open")}</button>}
        </div>
      </fieldset>
    </ProjectDialog>}
  </>;
}

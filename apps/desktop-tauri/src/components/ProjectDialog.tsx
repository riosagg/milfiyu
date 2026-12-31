import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CoreProjectCreateRequest } from "../api/coreClient";
import { useI18n } from "../i18n";
import { isTauriRuntime, selectProjectFolderFromTauri } from "../tauriCore";
import { LanguageCodeField } from "./ProjectLanguages";

export function ProjectDialog({ title, busy, cancel, children }: {
  title: string;
  busy: boolean;
  cancel: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="project-dialog" ref={ref} aria-labelledby="project-dialog-heading"
      onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
      <h2 id="project-dialog-heading">{title}</h2>
      {children}
    </dialog>
  );
}

export function projectPathKey(path: string) {
  const normalized = path.startsWith("/") ? path : path.replaceAll("\\", "/");
  return normalized.replace(/\/+$/, "");
}

export function folderName(title: string) {
  const clean = title.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-");
  return Array.from(clean).slice(0, 80).join("").replace(/[. ]+$/, "");
}

export function validName(value: string) {
  return Boolean(value && value === folderName(value) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value));
}

export function join(parent: string, name: string) {
  const separator = !parent.startsWith("/") && parent.includes("\\") ? "\\" : "/";
  return parent.replace(/[\\/]+$/, "") + separator + name;
}

export function NewProjectDialog({ initial, submit, cancel, busy, error }: {
  initial: string;
  submit: (request: CoreProjectCreateRequest) => void;
  cancel: () => void;
  busy: boolean;
  error: string;
}) {
  const { t, language } = useI18n();
  const [title, setTitle] = useState("");
  const [base, setBase] = useState(initial);
  const [custom, setCustom] = useState("");
  const [direct, setDirect] = useState(false);
  const [source, setSource] = useState("ja");
  const [target, setTarget] = useState("en");
  const [selecting, setSelecting] = useState(false);
  const [pickerFailed, setPickerFailed] = useState(false);
  const [edited, setEdited] = useState(false);
  const parent = base.trim();
  const child = custom || folderName(title);
  const invalid = parent && !/^(?:\/|[a-zA-Z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(parent)
    ? t("projects.absolute")
    : !direct && title.trim() && !validName(child) ? t("projects.invalid") : "";
  const projectPath = direct ? parent : child && parent ? join(parent, child) : "";
  const disabled = busy || selecting;
  const ready = !disabled && !invalid && title.trim() && source.trim() && target.trim() && projectPath;
  const browse = async () => {
    setSelecting(true);
    setPickerFailed(false);
    try {
      const picked = await selectProjectFolderFromTauri(direct ? "empty" : "parent", language, parent || initial);
      if (picked) { setBase(picked); setEdited(true); }
    } catch {
      setPickerFailed(true);
    } finally {
      setSelecting(false);
    }
  };

  return (
    <ProjectDialog title={t("projects.fresh")} busy={disabled} cancel={cancel}>
      <form onChange={() => { setEdited(true); setPickerFailed(false); }} onSubmit={event => {
        event.preventDefault();
        if (!ready) return;
        setEdited(false);
        submit({
          mode: direct ? "existingEmpty" : "newFolder", displayName: title.trim(), projectPath,
          sourceLanguage: source.trim(), targetLanguage: target.trim()
        });
      }}>
        <fieldset disabled={disabled}>
          <label className="field-label" htmlFor="new-title">{t("dashboard.project.name")}</label>
          <input className="input" id="new-title" value={title} onChange={e => setTitle(e.target.value)} />
          <label className="field-label" htmlFor="new-base">{t(direct ? "projects.direct" : "projects.location")}</label>
          <div className="project-actions">
            <input className="input" id="new-base" value={base} onChange={e => setBase(e.target.value)} />
            {isTauriRuntime() && <button type="button" onClick={browse}>
              {t(selecting ? "dashboard.project.selectingFolder" : "projects.browse")}
            </button>}
          </div>
          {!direct && <div className="small muted">{t("projects.nameHelp")}</div>}
          <LanguageCodeField code={source} label={t("dashboard.project.sourceLanguage")} language={language} t={t} onChange={setSource} />
          <LanguageCodeField code={target} label={t("dashboard.project.targetLanguage")} language={language} t={t} onChange={setTarget} />
          <div className="project-preview">
            <div className="small muted">{t("projects.actual")}</div>
            <output>{projectPath || t("projects.previewHint")}</output>
          </div>
          <details>
            <summary>{t("projects.details")}</summary>
            <label className="project-check">
              <input type="checkbox" checked={direct} onChange={e => { setDirect(e.target.checked); setBase(""); }} />
              {t("projects.useEmpty")}
            </label>
            {!direct && <label className="field-label">{t("projects.folderName")}
              <input className="input" placeholder={folderName(title) || t("projects.autoName")} value={custom} onChange={e => setCustom(e.target.value)} />
            </label>}
          </details>
        </fieldset>
        <div className="project-problem" role="alert">{invalid || (pickerFailed ? t("projects.pickFallback") : edited ? "" : error)}</div>
        <div className="project-actions project-footer">
          <button type="button" disabled={disabled} onClick={cancel}>{t("projects.cancel")}</button>
          <button className="primary-button" disabled={!ready}>{t(busy ? "dashboard.project.creating" : "projects.create")}</button>
        </div>
      </form>
    </ProjectDialog>
  );
}

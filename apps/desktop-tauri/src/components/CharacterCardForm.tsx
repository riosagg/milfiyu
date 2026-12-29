import type { CoreCharacterStatus } from "../api/coreClient";
import { useI18n, type I18nKey } from "../i18n";

export type CharacterDraft = {
  displayName: string;
  targetName: string;
  aliasesText: string;
  role: string;
  profile: string;
  speechStyle: string;
  firstPerson: string;
  secondPerson: string;
  status: CoreCharacterStatus;
};

type CharacterCardFormProps = {
  draft: CharacterDraft;
  disabled?: boolean;
  onDraftChange: (draft: CharacterDraft) => void;
};

export const characterStatusOptions: CoreCharacterStatus[] = [
  "raw_imported",
  "needs_review",
  "confirmed",
  "manual_fixed"
];

type TranslateFn = (key: I18nKey, values?: Record<string, string | number>) => string;

const characterStatusLabelKeys: Record<CoreCharacterStatus, I18nKey> = {
  raw_imported: "character.status.rawImported",
  ai_suggested: "character.status.needsReview",
  needs_review: "character.status.needsReview",
  confirmed: "character.status.confirmed",
  manual_fixed: "character.status.manualFixed"
};

export function characterStatusLabel(t: TranslateFn, status: CoreCharacterStatus): string {
  return t(characterStatusLabelKeys[status]);
}

export function CharacterCardForm({ draft, disabled = false, onDraftChange }: CharacterCardFormProps) {
  const { t } = useI18n();
  const updateField = (field: keyof CharacterDraft) => {
    return (value: string) => {
      onDraftChange({
        ...draft,
        [field]: field === "status" ? (value as CoreCharacterStatus) : value
      });
    };
  };

  return (
    <>
      <div className="field-grid">
        <label className="field-label" htmlFor="character-display-name">
          {t("character.field.displayName")}
        </label>
        <input
          className="input"
          disabled={disabled}
          id="character-display-name"
          onChange={(event) => updateField("displayName")(event.target.value)}
          placeholder={t("character.placeholder.displayName")}
          value={draft.displayName}
        />

        <label className="field-label" htmlFor="character-target-name">
          {t("character.field.targetName")}
        </label>
        <div>
          <input
            className="input"
            disabled={disabled}
            id="character-target-name"
            onChange={(event) => updateField("targetName")(event.target.value)}
            placeholder={t("character.placeholder.targetName")}
            value={draft.targetName}
          />
          <p className="muted small field-help">
            {t("character.help.targetName")}
          </p>
        </div>

        <label className="field-label" htmlFor="character-aliases">
          {t("character.field.aliases")}
        </label>
        <input
          className="input"
          disabled={disabled}
          id="character-aliases"
          onChange={(event) => updateField("aliasesText")(event.target.value)}
          placeholder={t("character.placeholder.aliases")}
          value={draft.aliasesText}
        />

        <label className="field-label" htmlFor="character-role">
          {t("character.field.role")}
        </label>
        <input
          className="input"
          disabled={disabled}
          id="character-role"
          onChange={(event) => updateField("role")(event.target.value)}
          value={draft.role}
        />

        <label className="field-label" htmlFor="character-first-person">
          {t("character.field.firstPerson")}
        </label>
        <input
          className="input"
          disabled={disabled}
          id="character-first-person"
          onChange={(event) => updateField("firstPerson")(event.target.value)}
          value={draft.firstPerson}
        />

        <label className="field-label" htmlFor="character-second-person">
          {t("character.field.secondPerson")}
        </label>
        <input
          className="input"
          disabled={disabled}
          id="character-second-person"
          onChange={(event) => updateField("secondPerson")(event.target.value)}
          value={draft.secondPerson}
        />

        <label className="field-label" htmlFor="character-profile">
          {t("character.field.profile")}
        </label>
        <textarea
          className="textarea"
          disabled={disabled}
          id="character-profile"
          onChange={(event) => updateField("profile")(event.target.value)}
          value={draft.profile}
        />

        <label className="field-label" htmlFor="character-speech-style">
          {t("character.field.speechStyle")}
        </label>
        <textarea
          className="textarea"
          disabled={disabled}
          id="character-speech-style"
          onChange={(event) => updateField("speechStyle")(event.target.value)}
          value={draft.speechStyle}
        />

        <label className="field-label" htmlFor="character-status">
          {t("character.field.status")}
        </label>
        <select
          className="select"
          disabled={disabled}
          id="character-status"
          onChange={(event) => updateField("status")(event.target.value)}
          value={draft.status}
        >
          {characterStatusOptions.map((status) => (
            <option key={status} value={status}>
              {characterStatusLabel(t, status)}
            </option>
          ))}
        </select>
      </div>
      <details className="details-block">
        <summary>{t("character.details.summary")}</summary>
        <p className="muted small">{t("character.details.body")}</p>
      </details>
    </>
  );
}

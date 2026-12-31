import type { I18nContextValue } from "../i18n";
import {
  isLanguagePresetCode,
  languagePresetLabel,
  languagePresets,
  type LanguagePresetCode
} from "../lib/languagePresets";
const customLanguageSelectValue = "custom";

export function LanguageCodeField({
  code,
  label,
  language,
  onChange,
  t
}: {
  code: string;
  label: string;
  language: I18nContextValue["language"];
  onChange: (value: string) => void;
  t: I18nContextValue["t"];
}) {
  const trimmedCode = code.trim();
  const selectValue = isLanguagePresetCode(trimmedCode) ? trimmedCode : customLanguageSelectValue;
  const isCustom = selectValue === customLanguageSelectValue;

  const handleSelectChange = (nextValue: string) => {
    if (nextValue === customLanguageSelectValue) {
      onChange(isLanguagePresetCode(trimmedCode) ? "" : trimmedCode);
      return;
    }
    onChange(nextValue);
  };

  return (
    <>
      <div className="field-label">{label}</div>
      <div className="language-code-control">
        <select
          aria-label={label}
          className="select"
          onChange={(event) => handleSelectChange(event.target.value)}
          value={selectValue}
        >
          {languagePresets.map((preset) => (
            <option key={preset.code} value={preset.code}>
              {languagePresetOptionLabel(preset.code, language)}
            </option>
          ))}
          <option value={customLanguageSelectValue}>{t("dashboard.language.custom")}</option>
        </select>
        {isCustom ? (
          <label className="language-custom-field">
            <span className="field-label">{t("dashboard.language.customCode")}</span>
            <input
              className="input"
              onChange={(event) => onChange(event.target.value)}
              placeholder={t("dashboard.language.customPlaceholder")}
              value={code}
            />
            <span className="muted small">{t("dashboard.language.customHelp")}</span>
          </label>
        ) : null}
      </div>
    </>
  );
}

function languagePresetOptionLabel(code: LanguagePresetCode, language: I18nContextValue["language"]): string {
  return `${languagePresetLabel(code, language)} (${code})`;
}

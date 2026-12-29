type FieldProps = {
  label: string;
  value: string;
  multiline?: boolean;
  select?: boolean;
  type?: string;
  onChange?: (value: string) => void;
};

export function Field({ label, value, multiline = false, select = false, type = "text", onChange }: FieldProps) {
  return (
    <>
      <div className="field-label">{label}</div>
      {multiline ? (
        <textarea
          className="textarea"
          key={onChange ? "controlled" : value}
          {...(onChange ? { onChange: (event) => onChange(event.target.value), value } : { defaultValue: value })}
        />
      ) : select ? (
        <select
          className="select"
          key={onChange ? "controlled" : value}
          {...(onChange ? { onChange: (event) => onChange(event.target.value), value } : { defaultValue: value })}
        >
          <option>{value}</option>
        </select>
      ) : (
        <input
          className="input"
          key={onChange ? "controlled" : value}
          type={type}
          {...(onChange ? { onChange: (event) => onChange(event.target.value), value } : { defaultValue: value })}
        />
      )}
    </>
  );
}

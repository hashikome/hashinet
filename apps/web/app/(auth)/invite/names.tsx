/** First and last name, as auth keeps them: the account is made with these, in the person's own words. */
export interface Names {
  givenName: string;
  familyName: string;
}

const FIELDS = [
  { key: "givenName", label: "First name", fill: "given-name" },
  { key: "familyName", label: "Last name", fill: "family-name" },
] as const;

/** What is missing, as each field says it. */
export const namesMissing = (names: Names): Record<string, string> =>
  Object.fromEntries(
    FIELDS.filter((f) => !names[f.key].trim()).map((f) => [f.key, `${f.label} is required.`]),
  );

/** The first field that needs attention takes the focus, once its message is drawn. */
export const focusFirstProblem = () =>
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>('.auth-form [aria-invalid="true"]')?.focus(),
  );

export function NameFields({
  names,
  errors,
  set,
}: {
  names: Names;
  errors: Record<string, string>;
  set: (key: keyof Names) => (e: { target: { value: string } }) => void;
}) {
  return (
    <div className="name-pair">
      {FIELDS.map(({ key, label, fill }) => {
        const error = errors[key] ?? null;
        return (
          <div className="field" key={key}>
            <label htmlFor={`inv-${key}`}>{label}</label>
            <input
              id={`inv-${key}`}
              className="input"
              type="text"
              autoComplete={fill}
              value={names[key]}
              onChange={set(key)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `inv-${key}-note` : undefined}
            />
            {error ? (
              <div className="hint danger" id={`inv-${key}-note`}>
                {error}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

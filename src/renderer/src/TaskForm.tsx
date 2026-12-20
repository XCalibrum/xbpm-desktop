import type { TaskField, TaskForm } from "@shared/types";
import { Rich } from "./Rich";
import type { T } from "./bridge";

export type FormValues = Record<string, unknown>;

/** Values the form starts with: what XBPM filled in, `false` for a check box, nothing chosen in a table. */
export function initialValues(form: TaskForm): FormValues {
  const out: FormValues = {};
  for (const f of form.fields) {
    if (f.type === "info") continue;
    const v = form.values[f.key];
    if (f.type === "table") out[f.key] = f.select === "none" ? [] : [];
    else if (f.type === "boolean") out[f.key] = v === true;
    else if (f.type === "multi") out[f.key] = Array.isArray(v) ? v : [];
    else if (v !== undefined && v !== null) out[f.key] = v;
  }
  return out;
}

/** Values to send: only the fields the person may change (XBPM keeps the rest from the task). */
export function valuesToSend(form: TaskForm, values: FormValues): FormValues {
  const out: FormValues = {};
  for (const f of form.fields) {
    if (f.type === "info" || (!f.editable && f.type !== "table")) continue;
    if (f.type === "table" && f.select === "none") continue;
    const v = values[f.key];
    if (v === undefined || v === "") continue;
    out[f.key] = v;
  }
  return out;
}

/** The first required field the person left empty (XBPM checks again, this only saves a trip). */
export function missingField(form: TaskForm, values: FormValues): TaskField | undefined {
  return form.fields.find((f) => {
    if (!f.required || !f.editable || f.type === "info" || f.type === "boolean") return false;
    if (f.type === "table") {
      const rows = form.values[f.key];
      return f.select !== "none" && Array.isArray(rows) && rows.length > 0 && !(values[f.key] as unknown[] | undefined)?.length;
    }
    const v = values[f.key];
    return v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
  });
}

function show(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "✓" : "–";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function Field({ field, form, value, onChange, t }: { field: TaskField; form: TaskForm; value: unknown; onChange: (v: unknown) => void; t: T }) {
  const id = `tf-${field.key}`;
  if (field.type === "info") return field.text ? <Rich markdown={field.text} t={t} /> : null;
  const label = (
    <label htmlFor={id}>
      {field.label}
      {field.required && field.editable && <span aria-hidden> *</span>}
    </label>
  );
  const help = field.help ? <small>{field.help}</small> : null;
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";

  if (field.type === "table") {
    const rows = (Array.isArray(form.values[field.key]) ? form.values[field.key] : []) as Record<string, unknown>[];
    const picked = (Array.isArray(value) ? value : []) as number[];
    const cols = field.columns?.length ? field.columns : Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }));
    const choose = field.editable && field.select !== "none";
    const toggle = (i: number) => {
      if (field.select === "one") onChange([i]);
      else onChange(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i].sort((a, b) => a - b));
    };
    return (
      <div className="field">
        <span className="label">{field.label}</span>
        <div className="form-table">
          <table>
            <thead>
              <tr>
                {choose && <th />}
                {cols.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {choose && (
                    <td>
                      <input type={field.select === "one" ? "radio" : "checkbox"} name={id} aria-label={`${field.label} ${i + 1}`} checked={picked.includes(i)} onChange={() => toggle(i)} />
                    </td>
                  )}
                  {cols.map((c) => (
                    <td key={c.key}>{show(row[c.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {help}
      </div>
    );
  }

  if (!field.editable) {
    return (
      <div className="field">
        <span className="label">{field.label}</span>
        <div className="readonly">{show(form.values[field.key]) || "–"}</div>
        {help}
      </div>
    );
  }

  let input;
  if (field.type === "boolean") {
    input = <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
  } else if (field.type === "choice") {
    input = (
      <select id={id} value={text} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("panel.choose")}</option>
        {field.options?.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else if (field.type === "multi") {
    const list = Array.isArray(value) ? (value as string[]) : [];
    input = (
      <div className="checks" id={id}>
        {field.options?.map((o) => (
          <label key={o.key}>
            <input type="checkbox" checked={list.includes(o.key)} onChange={(e) => onChange(e.target.checked ? [...list, o.key] : list.filter((k) => k !== o.key))} />
            {o.label}
          </label>
        ))}
      </div>
    );
  } else if (field.type === "textarea") {
    input = <textarea id={id} rows={4} maxLength={field.max_length ?? undefined} value={text} onChange={(e) => onChange(e.target.value)} />;
  } else if (field.type === "number" || field.type === "amount") {
    input = (
      <input
        id={id}
        type="number"
        min={field.min ?? undefined}
        max={field.max ?? undefined}
        step={field.step_by ?? (field.type === "amount" ? 0.01 : "any")}
        value={text}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
      />
    );
  } else if (field.type === "date") {
    const kind = field.date_format === "datetime" ? "datetime-local" : field.date_format === "time" ? "time" : "date";
    input = <input id={id} type={kind} value={text} onChange={(e) => onChange(e.target.value)} />;
  } else {
    input = <input id={id} type="text" maxLength={field.max_length ?? undefined} value={text} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div className={field.type === "boolean" ? "field inline" : "field"}>
      {label}
      {input}
      {field.unit && <small>{field.unit}</small>}
      {help}
    </div>
  );
}

/** The form of a task: the same kinds of fields as the process forms, tables to choose rows from, read only values. */
export function TaskFormView({ form, values, onChange, t }: { form: TaskForm; values: FormValues; onChange: (v: FormValues) => void; t: T }) {
  return (
    <div className="task-form">
      {form.fields.map((f) => (
        <Field key={f.key} field={f} form={form} value={values[f.key]} onChange={(v) => onChange({ ...values, [f.key]: v })} t={t} />
      ))}
    </div>
  );
}

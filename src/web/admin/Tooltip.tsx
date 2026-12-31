import { useId, type ReactNode } from "react";

export function Tooltip({ text }: { text: string }) {
  return (
    <button type="button" className="tip" data-tip={text} aria-label={text} onClick={(event) => event.preventDefault()}>
      ?
    </button>
  );
}

/**
 * A form field with a help tip. The tip sits beside the <label>, never inside it: a label belongs to
 * the first control it contains, so the tip would take the field's hover, label clicks and name.
 */
export function TipField({
  label,
  tip,
  hint,
  children
}: {
  label: string;
  tip: string;
  hint?: string;
  children: (field: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <div className="fieldLabel">
        <label htmlFor={id}>{label}</label>
        <Tooltip text={tip} />
      </div>
      {children({ id, "aria-describedby": hintId })}
      {hint ? <small id={hintId}>{hint}</small> : null}
    </div>
  );
}

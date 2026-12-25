import { type ComponentProps, type ReactNode, useId } from 'react';
import { SelectBox } from './select-box';

/** What every field of a form can have around its control. */
interface FieldTexts {
  label: string;
  /** Why the value is not accepted: the field turns red. */
  error?: string | null;
  hint?: ReactNode;
  /** The place of the field in its form. */
  className?: string;
}

/** The label above, the error and the hint below, all tied to the control. */
function Field({
  label,
  error,
  hint,
  className,
  children,
}: FieldTexts & {
  children: (control: {
    id: string;
    'aria-invalid'?: true;
    'aria-describedby'?: string;
  }) => ReactNode;
}) {
  const id = useId();
  const described = [error && `${id}-error`, hint && `${id}-hint`].filter(
    Boolean,
  );
  return (
    <div className={`min-w-0 ${className ?? ''}`}>
      <label htmlFor={id} className="mb-1.5 block text-sm text-stone">
        {label}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described.join(' ') || undefined,
      })}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-stone">
          {hint}
        </p>
      )}
    </div>
  );
}

export function FieldError({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} role="alert" className="mt-1.5 text-sm text-berry">
      {children}
    </p>
  );
}

export function TextField({
  label,
  error,
  hint,
  className,
  ...input
}: FieldTexts & Omit<ComponentProps<'input'>, 'className'>) {
  return (
    <Field {...{ label, error, hint, className }}>
      {(control) => <input {...input} {...control} className="form-field" />}
    </Field>
  );
}

export function TextAreaField({
  label,
  error,
  hint,
  className,
  ...area
}: FieldTexts & Omit<ComponentProps<'textarea'>, 'className'>) {
  return (
    <Field {...{ label, error, hint, className }}>
      {(control) => (
        <textarea
          {...area}
          {...control}
          className="form-field h-auto resize-y py-[11px] leading-normal"
        />
      )}
    </Field>
  );
}

export function SelectField({
  label,
  error,
  hint,
  className,
  ...select
}: FieldTexts & Omit<ComponentProps<'select'>, 'className'>) {
  return (
    <Field {...{ label, error, hint, className }}>
      {(control) => <SelectBox {...select} {...control} />}
    </Field>
  );
}

/** A checkbox with its text; the whole line can be pressed. */
export function Tick({
  label,
  ...input
}: { label: string } & Omit<ComponentProps<'input'>, 'className' | 'type'>) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px] leading-[1.35]">
      <input {...input} type="checkbox" className="check-box" />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

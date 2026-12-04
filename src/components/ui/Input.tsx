import { useId, type InputHTMLAttributes } from "react";

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  error?: string;
  hint?: string;
  label: string;
  labelClassName?: string;
};

export function Input({
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  className = "",
  error,
  hint,
  id,
  label,
  labelClassName = "",
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionIds = [
    ariaDescribedBy,
    hint ? `${inputId}-hint` : undefined,
    error ? `${inputId}-error` : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="grid gap-2">
      <label
        className={`text-sm font-medium text-primary ${labelClassName}`}
        htmlFor={inputId}
      >
        {label}
      </label>
      <input
        {...props}
        aria-describedby={descriptionIds || undefined}
        aria-invalid={error ? true : ariaInvalid}
        className={`min-h-11 w-full rounded-control border border-border bg-white px-3 text-sm text-primary transition-colors duration-fast placeholder:text-muted focus-visible:border-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20 disabled:cursor-not-allowed disabled:bg-soft-grey ${className}`}
        id={inputId}
      />
      {hint && (
        <p className="text-xs leading-5 text-muted" id={`${inputId}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p
          className="text-xs leading-5 text-error"
          id={`${inputId}-error`}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}

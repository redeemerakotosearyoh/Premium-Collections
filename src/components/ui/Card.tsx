import type { HTMLAttributes } from "react";

type CardProps = HTMLAttributes<HTMLDivElement> & {
  padding?: "comfortable" | "compact";
};

const paddingClasses: Record<NonNullable<CardProps["padding"]>, string> = {
  comfortable: "p-5 sm:p-6",
  compact: "p-4 sm:p-5",
};

export function Card({
  children,
  className = "",
  padding = "comfortable",
  ...props
}: CardProps) {
  return (
    <div
      className={`rounded-card border border-border bg-white ${paddingClasses[padding]} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

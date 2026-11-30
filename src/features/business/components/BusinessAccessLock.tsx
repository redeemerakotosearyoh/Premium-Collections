type BusinessAccessLockProps = {
  isUnlocked: boolean;
};

export function BusinessAccessLock({
  isUnlocked,
}: BusinessAccessLockProps) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-soft-grey text-charcoal"
    >
      <svg className="size-4" fill="none" viewBox="0 0 48 48">
        <rect
          fill="currentColor"
          height="24"
          rx="5"
          width="30"
          x="9"
          y="20"
        />
        <g
          className={`origin-center transition-transform duration-500 ease-standard motion-reduce:transition-none ${
            isUnlocked ? "translate-x-2 -translate-y-1 rotate-12" : ""
          }`}
        >
          <path
            d="M16 21v-6a8 8 0 0 1 16 0v6"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="3"
          />
        </g>
        <circle cx="24" cy="31" fill="white" r="2.25" />
        <path
          d="M24 33v4"
          stroke="white"
          strokeLinecap="round"
          strokeWidth="2"
        />
      </svg>
    </span>
  );
}

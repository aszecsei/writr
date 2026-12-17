interface BadgeProps {
  label: string;
  title?: string;
  className?: string;
}

export function Badge({ label, title, className }: BadgeProps) {
  return (
    <span
      title={title}
      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${className ?? ""}`}
    >
      {label}
    </span>
  );
}

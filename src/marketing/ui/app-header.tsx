import type { ReactNode, Ref } from "react";

interface AppHeaderProps {
  title: string;
  subtitle?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  leading?: ReactNode;
  action?: ReactNode;
}

export function AppHeader({ title, subtitle, titleRef, leading, action }: AppHeaderProps) {
  return (
    <div className="flex min-h-14 items-center gap-2 px-4 py-1.5">
      {leading}
      <div className="min-w-0 flex-1">
        <h3
          ref={titleRef}
          tabIndex={-1}
          className="line-clamp-2 min-w-0 pr-px text-lg leading-6 font-bold tracking-tight outline-none"
        >
          {title}
        </h3>
        {subtitle && <p className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

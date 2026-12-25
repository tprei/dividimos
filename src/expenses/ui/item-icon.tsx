import Image from "next/image";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { cn } from "@/shared/ui/cn";

interface ItemIconProps {
  icon?: string;
  size?: "sm" | "md";
  loading?: "lazy" | "eager";
  className?: string;
}

const sizeClasses = { sm: "size-5", md: "size-6" };
const sizePx = { sm: 20, md: 24 };

export function ItemIcon({ icon, size = "md", loading, className }: ItemIconProps) {
  const classes = cn("shrink-0", sizeClasses[size], className);
  if (!isItemIcon(icon)) return <span aria-hidden="true" className={classes} />;

  return (
    <Image
      src={`/item-icons/${icon}.svg`}
      alt=""
      aria-hidden="true"
      width={sizePx[size]}
      height={sizePx[size]}
      loading={loading}
      unoptimized
      className={classes}
    />
  );
}

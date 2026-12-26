import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import styles from "./landing-link.module.css";

interface LandingLinkProps {
  href: string;
  size?: "md" | "lg";
  className?: string;
  children: ReactNode;
}

export function LandingLink({ href, size = "md", className, children }: LandingLinkProps) {
  return (
    <Link href={href} prefetch={false} className={cn(styles.bora, size === "lg" && styles.lg, className)}>
      {children}
    </Link>
  );
}

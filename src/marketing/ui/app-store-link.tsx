import Image from "next/image";
import { BRAND } from "@/shared/kernel/brand";
import { cn } from "@/shared/ui/cn";
import styles from "./app-store-link.module.css";
import appStoreBadge from "./art/app-store-badge-pt-br.svg";

interface AppStoreLinkProps {
  className?: string;
}

export function AppStoreLink({ className }: AppStoreLinkProps) {
  return (
    <a href={BRAND.appStoreUrl} className={cn(styles.link, className)}>
      <Image src={appStoreBadge} alt="Baixar na App Store" width={119.66407} height={40} />
    </a>
  );
}

"use client";

import "@/account/application/connect-contexts";
import { motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { rememberContactKey } from "@/keys/application/trusted-keys";
import type { UserProfileWithKey } from "@/people/domain/account-key";
import { currentSession } from "@/shared/backend/session";
import { PersonProfile } from "@/shell/ui/person-page/person-profile";

export interface PublicPersonProps {
  profile: UserProfileWithKey;
}

export function PublicPerson({ profile }: PublicPersonProps) {
  const router = useRouter();

  useEffect(() => {
    rememberContactKey(profile.id, profile.key, currentSession());
  }, [profile]);

  return (
    <motion.div initial="hidden" animate="visible">
      <PersonProfile userId={profile.id} profile={profile} onBack={() => router.push("/app")} />
    </motion.div>
  );
}

"use client";

import { motion } from "framer-motion";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { PersonProfile } from "@/shell/ui/person-page/person-profile";
import { useStartExpenseWithPerson } from "@/expenses/ui/wizard/use-start-expense-with-person";
import { useAppStore } from "@/store/app-store";

export function PersonDetailPage() {
  const params = useParams<{ userId: string }>();
  const router = useRouter();
  const me = useAppStore((s) => s.me);
  const { openConversation, starting } = useStartExpenseWithPerson();
  const userId = params.userId;

  useEffect(() => {
    if (me !== null && me.id === userId) router.replace("/app/profile");
  }, [me, userId, router]);

  const isSelf = me !== null && me.id === userId;

  return (
    <motion.div initial="hidden" animate="visible">
      {isSelf ? null : (
        <PersonProfile
          userId={userId}
          onBack={() => router.back()}
          onMessage={() => void openConversation(userId)}
          messagePending={starting === "conversation"}
        />
      )}
    </motion.div>
  );
}

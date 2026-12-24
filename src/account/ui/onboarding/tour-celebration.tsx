import { motion } from "framer-motion";
import { PartyPopper } from "lucide-react";
import { springs } from "@/shared/ui/animations";

interface TourCelebrationProps {
  reducedMotion: boolean | null;
}

export function TourCelebration({ reducedMotion }: TourCelebrationProps) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <motion.div
        initial={reducedMotion ? false : { scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={springs.snappy}
        className="flex flex-col items-center gap-3 rounded-2xl bg-card p-8 shadow-2xl"
      >
        <PartyPopper className="h-12 w-12 text-primary-text" />
        <p className="text-lg font-bold">Pronto!</p>
        <p className="text-sm text-muted-foreground">
          Tudo pronto pra dividir.
        </p>
      </motion.div>
    </div>
  );
}

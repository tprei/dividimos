"use client";

import { Maximize2 } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";
import { SectionCard } from "@/shared/ui/section-card";

export interface SharedImageCardProps {
  url: string;
  /** How many images came together. Only the first one is used. */
  imageCount: number;
  /** The file is not a picture this browser can draw. */
  onBroken: () => void;
}

/** The whole image, because the part that matters can be anywhere in a screenshot. */
export function SharedImageCard({ url, imageCount, onBroken }: SharedImageCardProps) {
  const [enlarged, setEnlarged] = useState(false);
  return (
    <div>
      <SectionCard className="gradient-mesh relative">
        <button
          type="button"
          aria-label="Ver a imagem inteira"
          onClick={() => setEnlarged(true)}
          className="flex h-60 w-full items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring compact:h-44"
        >
          <img
            src={url}
            alt="Imagem que você compartilhou"
            onError={onBroken}
            className="max-h-52 max-w-4/5 min-w-24 -rotate-3 rounded-panel border-3 border-card object-cover object-top shadow-lg compact:max-h-36"
          />
          <span
            aria-hidden="true"
            className="absolute right-3 bottom-3 flex size-11 items-center justify-center rounded-full border border-border bg-card shadow-sm"
          >
            <Maximize2 className="size-4.5" />
          </span>
        </button>
      </SectionCard>
      {imageCount > 1 && (
        <p className="mt-2 text-center text-sm text-muted-foreground">
          Você mandou {imageCount} imagens. Só a primeira abriu.
        </p>
      )}
      <Dialog open={enlarged} onOpenChange={setEnlarged}>
        <DialogContent className="p-0">
          <DialogTitle className="sr-only">Imagem que você compartilhou</DialogTitle>
          <img src={url} alt="" className="w-full rounded-2xl" />
        </DialogContent>
      </Dialog>
    </div>
  );
}

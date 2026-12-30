"use client";

import { useRef, useState, type KeyboardEvent, type Ref } from "react";
import { GuideDemo } from "@/rooms/ui/guide/guide-demo";
import type { GuideRole } from "@/rooms/ui/guide/guide-room";
import { GUIDE_SLIDES, type GuideSlide } from "@/rooms/ui/guide/guide-slides";
import { haptics } from "@/shared/device/haptics";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

interface GuideCarouselProps {
  role: GuideRole;
  onClose: () => void;
  ref?: Ref<HTMLDivElement>;
}

function Slide({ slide, place, current }: { slide: GuideSlide; place: string; current: boolean }) {
  return (
    <section
      role="group"
      aria-roledescription="slide"
      aria-label={place}
      inert={!current}
      className="flex w-full shrink-0 snap-center snap-always flex-col items-center justify-center gap-6 px-2 compact:gap-3 landscape:compact:grid landscape:compact:grid-cols-2 landscape:compact:gap-8 landscape:compact:px-6 landscape:compact:py-3"
    >
      <div className="flex min-h-23 w-full max-w-sm flex-col justify-end gap-1.5 px-2 text-center compact:min-h-19 landscape:compact:min-h-0 landscape:compact:self-center landscape:compact:justify-self-center landscape:compact:pb-16">
        <h3 className="text-2xl leading-tight font-extrabold tracking-tight text-balance compact:text-xl">
          {slide.title}
        </h3>
        {slide.support && (
          <p className="text-body-compact leading-snug text-balance text-muted-foreground">{slide.support}</p>
        )}
      </div>
      <GuideDemo slide={slide} playing={current} />
    </section>
  );
}

export function GuideCarousel({ role, onClose, ref }: GuideCarouselProps) {
  const slides = GUIDE_SLIDES[role];
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const isLast = index === slides.length - 1;

  function goTo(next: number) {
    if (next < 0 || next >= slides.length || !track.current) return;
    haptics.selectionChanged();
    track.current.scrollTo({ left: next * track.current.clientWidth, behavior: still ? "auto" : "smooth" });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowRight") goTo(index + 1);
    if (event.key === "ArrowLeft") goTo(index - 1);
  }

  return (
    <div
      ref={ref}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="relative flex h-full min-h-0 flex-col outline-none pt-[var(--safe-area-inset-top,env(safe-area-inset-top,0px))] pr-[var(--safe-area-inset-right,env(safe-area-inset-right,0px))] pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))] pl-[var(--safe-area-inset-left,env(safe-area-inset-left,0px))]"
    >
      <div className="flex shrink-0 justify-end px-2 pt-1 landscape:compact:absolute landscape:compact:z-10">
        <Button type="button" variant="ghost" className="text-muted-foreground" onClick={onClose}>
          Pular
        </Button>
      </div>
      <div
        ref={track}
        onScroll={({ currentTarget }) => setIndex(Math.round(currentTarget.scrollLeft / currentTarget.clientWidth))}
        className="-mb-6 flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain pb-6 [scrollbar-width:none] landscape:compact:mb-0 landscape:compact:pb-0"
      >
        {slides.map((slide, slideIndex) => (
          <Slide
            key={slide.title}
            slide={slide}
            place={`${slideIndex + 1} de ${slides.length}`}
            current={slideIndex === index}
          />
        ))}
      </div>
      <div className="relative mx-auto flex w-full max-w-sm shrink-0 flex-col px-4 pt-1 pb-4 compact:pt-0 compact:pb-3 landscape:compact:absolute landscape:compact:bottom-0 landscape:compact:left-6 landscape:compact:w-[calc(50%-2.5rem)] landscape:compact:max-w-none landscape:compact:px-0">
        <div className="flex justify-center">
          {slides.map((slide, slideIndex) => (
            <button
              key={slide.title}
              type="button"
              aria-label={`Ir pro slide ${slideIndex + 1}: ${slide.title}`}
              aria-current={slideIndex === index}
              onClick={() => goTo(slideIndex)}
              className="grid size-11 place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              <span
                className={cn(
                  "h-2 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none",
                  slideIndex === index ? "w-6 bg-foreground" : "w-2 bg-foreground/30",
                )}
              />
            </button>
          ))}
        </div>
        <Button type="button" className="h-12 text-base" onClick={() => (isLast ? onClose() : goTo(index + 1))}>
          {isLast ? "Começar" : "Próximo"}
        </Button>
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        <p>
          {index + 1} de {slides.length}
        </p>
        <p>{slides[index].title}</p>
        <p>{slides[index].support}</p>
      </div>
    </div>
  );
}

import { cn } from "@/shared/ui/cn";
import type { IntroSlide } from "./intro-slides";
import styles from "./intro-carousel.module.css";

interface StorySlideProps {
  slide: IntroSlide;
  slideIndex: number;
  slideCount: number;
  current: boolean;
}

/** The words for one step. The table they talk about stays put above them. */
export function StorySlide({ slide, slideIndex, slideCount, current }: StorySlideProps) {
  return (
    <section
      role="group"
      aria-roledescription="slide"
      aria-label={`${slideIndex + 1} de ${slideCount}`}
      inert={!current}
      onContextMenu={(event) => event.preventDefault()}
      className="w-full shrink-0 px-7 pt-2 pb-2.5 text-center intro-tiny:pt-1 intro-tiny:pb-1 intro-landscape:text-left lg:pt-3"
    >
      <h2
        className={cn(
          styles.storyTitle,
          "text-auth-story-title font-black text-balance intro-short:text-auth-story-title-short intro-tiny:text-auth-story-title-tiny lg:text-auth-story-title-wide",
        )}
      >
        {slide.title}
      </h2>
      <p
        className={cn(
          styles.storyBody,
          "mx-auto mt-2 min-h-[2lh] max-w-[32ch] text-base text-balance text-muted-foreground intro-short:mt-1.5 intro-short:text-body-compact intro-tiny:text-auth-story-body-tiny intro-landscape:ml-0 intro-landscape:text-foreground lg:min-h-0 lg:max-w-none lg:text-body-emphasis",
        )}
      >
        {slide.support}
      </p>
    </section>
  );
}

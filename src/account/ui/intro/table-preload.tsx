import tableDay from "./art/mesa-day.webp";
import tableNight from "./art/mesa-night.webp";

/** The table is the biggest thing on the first screen, and CSS would only ask for it a second later on a slow phone. */
export function TablePreload() {
  return (
    <>
      <link
        rel="preload"
        as="image"
        href={tableDay.src}
        media="(prefers-color-scheme: light)"
        fetchPriority="high"
      />
      <link
        rel="preload"
        as="image"
        href={tableNight.src}
        media="(prefers-color-scheme: dark)"
        fetchPriority="high"
      />
    </>
  );
}

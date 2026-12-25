import type { Metadata } from "next";
import { ScreenFrame } from "@/app/design/screens/screen-frame";
import { SERVER_PAGES } from "@/app/design/screens/server-pages";

export const metadata: Metadata = { title: "UI screens" };

export default async function DesignScreenPage({
  searchParams,
}: {
  searchParams: Promise<{ s?: string; theme?: string }>;
}) {
  const { s, theme } = await searchParams;
  return (
    <>
      <style>{"nextjs-portal{display:none}"}</style>
      <ScreenFrame screenRef={s} theme={theme}>
        {s === undefined ? null : SERVER_PAGES.get(s)?.()}
      </ScreenFrame>
    </>
  );
}

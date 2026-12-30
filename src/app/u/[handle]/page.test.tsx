import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PersonProfileProps } from "@/shell/ui/person-page/person-profile";
import { AppError } from "@/shared/backend/api-error";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  lookupProfile: vi.fn(),
  getClaims: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));

vi.mock("@/people/server/find-person", () => ({ lookupProfile: mocks.lookupProfile }));
vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: async () => ({ auth: { getClaims: mocks.getClaims } }),
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { fill, priority, ...rest } = props;
    void fill;
    void priority;
    return <img alt="" {...rest} />;
  },
}));

vi.mock("@/shell/ui/frame/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/shell/ui/person-page/person-profile", () => ({
  PersonProfile: ({ userId, profile }: PersonProfileProps) => <p>{`person ${userId} ${profile?.name}`}</p>,
}));

import PublicProfilePage, { generateMetadata } from "./page";

const PROFILE = { id: "user-bob", handle: "daniel", name: "Daniel Santos", avatarUrl: null, isBot: false, key: null };

function renderPage(handle: string): Promise<string> {
  return Promise.resolve({ handle }).then((params) =>
    PublicProfilePage({ params: Promise.resolve(params) }).then((element) =>
      renderToStaticMarkup(element),
    ),
  );
}

beforeEach(() => {
  mocks.lookupProfile.mockReset();
  mocks.getClaims.mockReset();
  mocks.notFound.mockClear();
});

describe("/u/[handle]", () => {
  it("shows another signed-in person's page inside the app", async () => {
    mocks.lookupProfile.mockResolvedValueOnce(PROFILE);
    mocks.getClaims.mockResolvedValueOnce({ data: { claims: { sub: "user-alice" } } });

    const html = await renderPage("Daniel");

    expect(mocks.lookupProfile).toHaveBeenCalledExactlyOnceWith("daniel");
    expect(html).toContain("person user-bob Daniel Santos");
    expect(html).not.toContain("Entrar no Dividimos");
  });

  it("renders the self branch for the profile owner", async () => {
    mocks.lookupProfile.mockResolvedValueOnce(PROFILE);
    mocks.getClaims.mockResolvedValueOnce({ data: { claims: { sub: "user-bob" } } });

    const html = await renderPage("daniel");

    expect(html).toContain("Abrir meu perfil");
    expect(html).not.toContain("Dividir uma conta");
    expect(html).not.toContain("Mandar mensagem");
  });

  it("calls notFound when no onboarded profile owns the handle", async () => {
    mocks.lookupProfile.mockResolvedValueOnce(null);

    await expect(renderPage("ghost")).rejects.toThrow("NOT_FOUND");
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });

  it("calls notFound for a handle that is empty after normalization", async () => {
    mocks.lookupProfile.mockRejectedValueOnce(
      new AppError("USER_INVALID_HANDLE", "Handle obrigatorio"),
    );

    await expect(renderPage("%20")).rejects.toThrow("NOT_FOUND");
  });

  it("renders the unavailable fallback when the boundary fails closed", async () => {
    mocks.lookupProfile.mockRejectedValueOnce(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Serviço temporariamente indisponível"),
    );

    const html = await renderPage("daniel");

    expect(html).toContain("indisponível");
    expect(html).not.toContain("Dividir uma conta");
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });

  it("keeps the anonymous CTA branch when the boundary rejects with 401", async () => {
    mocks.lookupProfile.mockRejectedValueOnce(new AppError("AUTH_UNAUTHORIZED", "Não autenticado"));

    const html = await renderPage("Daniel");

    expect(html).toContain("Entrar no Dividimos");
    expect(html).toContain("@daniel");
    expect(html).not.toContain("Dividir uma conta");
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });
});

describe("the card a chat shows under a profile link", () => {
  const card = (handle: string) => generateMetadata({ params: Promise.resolve({ handle }) });

  it("names the handle without looking the person up", async () => {
    await expect(card("Daniel")).resolves.toMatchObject({ title: { absolute: "@daniel no Dividimos" } });
    expect(mocks.lookupProfile).not.toHaveBeenCalled();
  });

  it.each(["voce%20ganhou%20r%24500", "clique-aqui", "ab"])("never repeats %s, which is no handle", async (text) => {
    await expect(card(text)).resolves.toEqual({});
  });
});

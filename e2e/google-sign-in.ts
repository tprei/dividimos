import type { Page } from "@playwright/test";
import type { SeededUser } from "./seed-helper";

/** Answers "Continuar com o Google" in order, and signs in with this session once Google hands over a token. */
export async function answerGoogleSignIn(
  page: Page,
  session: SeededUser,
  answers: readonly string[] = ["id_token=google-token"],
): Promise<void> {
  const pending = [...answers];
  await page.route("https://accounts.google.com/**", (route) => {
    const back = new URL(route.request().url()).searchParams.get("redirect_uri");
    return route.fulfill({
      contentType: "text/html",
      body: `<script>location.replace(${JSON.stringify(`${back}#${pending.shift()}`)})</script>`,
    });
  });
  await page.route("**/auth/v1/token?grant_type=id_token", (route) =>
    route.fulfill({
      json: {
        access_token: session.accessToken,
        refresh_token: session.refreshToken,
        token_type: "bearer",
        expires_in: 3600,
        user: { id: session.id, email: session.email },
      },
    }),
  );
}

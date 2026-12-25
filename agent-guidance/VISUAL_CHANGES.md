# Visual changes

A visual change is done when the browser proves it, not when the build passes. Every change that touches rendering ships with screenshot evidence at the viewports that matter and zero console errors. This guide is the workflow that produced verified mobile-polish work in the 2026-09-09 design session; follow it for any UI change.

## Standard of proof

"Verified" means all of the following, in a real browser:

- Every affected route renders at 360, 390, and 430 px width with no horizontal overflow.
- No `console.error` or `pageerror` fired while exercising the change.
- Screenshots exist for the changed states, captured after fonts and images settle.
- Interaction edge cases around the change (sticky controls, focus states, reduced motion) behave at short viewports too.

A passing build and clean lint say nothing about any of this. Pixel and overflow bugs only appear in the rendered page.

## Component changes

A change confined to one reusable component is proven in the catalog, with no login and no route sweep:

```txt
DESIGN_EXAMPLE=<slug> npm run test:design
```

It renders that component's examples at 320, 390, 390 dark and 390 with 150% text, runs the layout rules, and writes `design-shots/<slug>/<example>-<setting>.png`. Attach those PNGs, and open `/design?c=<slug>` to try the component by hand. When the change also moves things on a screen, preview the screen as well.

## Screen changes

Start with the previews, which need no login, database or seeded people:

```txt
npm run preview -- <flow, page or screen>
```

It draws the real pages with sample data in light and dark, one PNG per screen plus one image with all of them, and prints the paths. It uses the worktree's running dev server or starts one. Look at the combined image, fix what is wrong, and run it again. Attach that image to the PR, and for a change to an existing screen run it on the parent branch too for the "before".

New UI starts here, before its backend exists:

1. Change or add the real component.
2. Add the state it introduces to `src/app/design/screens/pages/<slug>.tsx` and its title to `src/app/design/screens/pages.ts`. Sample data comes from `src/app/design/screens/sample/`.
3. When it is a step people reach from other screens, add it to a flow in `src/app/design/screens/flows.ts`, so it is seen next to its neighbours.
4. Open `/design?flow=<flow>` or `/design?page=<page>` to try it by hand, or send that link for a visual review.

A preview proves how a screen looks and reacts to taps on the device. It does not prove saving, syncing or other people's changes. Those need the sweep below on a server with seeded data.

## Serve the surface

Start servers as named hub processes, never as background shell commands. Ready conditions are required; process creation is not readiness.

```txt
hub start  name=web  application=npm  args=["run","dev"]  ready={log:"Ready",port:3000}
```

For static prototypes or exported HTML, bind a directory:

```txt
python3 -m http.server 8766 --bind 127.0.0.1 --directory <prototype-dir>
```

## Open named tabs

```js
const tab = await browser.open({ name: "mobile", url: "http://localhost:3000/app", viewport: { width: 390, height: 844 } });
```

- Give every tab a `name` tied to the surface (`mobile`, `settlement`, `gallery`) and reuse it; anonymous tabs multiply and leak.
- Pass `persist: true` only when a flow spans multiple turns (login, seeding).
- Close tabs with `browser.close` when the surface is done. Idle tabs stay alive and consume resources.

Use `observe()` for structure, `evaluate()` for DOM facts, `screenshot()` for visual proof. One screenshot beats a paragraph of claimed outcomes.

## Authenticate

Never drive the Google OAuth UI. Use the dev login route (see "Dev login" in `CONTRIBUTING.md`):

```js
await tab.run(async ({ page }) => {
  await page.evaluate(async () => {
    await fetch("/api/dev/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-dev-login-secret": "<DEV_LOGIN_SECRET from .env.local>" },
      body: JSON.stringify({ email: "tiago@test.dividimos.local", name: "Tiago Rocha", handle: "tiago" }),
    });
  });
});
await tab.goto("http://localhost:3000/app");
```

Seed every participant the flow needs the same way before opening group screens. Emails must be `@test.dividimos.local`.

## Sweep routes × viewports

The core verification loop. One tab, every route, three phone sizes, overflow and console checks per route:

```js
display(await tab.run(async ({ page }) => {
  const routes = ["", "groups", "bills", "charges", "conversations", "activity", "profile", "settings", "bill/new"];
  const sizes = [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 430, height: 932 }];
  const results = [];
  for (const size of sizes) {
    await page.setViewport({ ...size, deviceScaleFactor: 1 });
    for (const route of routes) {
      const errors = [];
      const onConsole = (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); };
      page.on("console", onConsole);
      await page.goto(`http://localhost:3000/app/${route}`, { waitUntil: "networkidle0", timeout: 90000 });
      const info = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          heading: document.querySelector("h1")?.textContent,
        };
      });
      page.off("console", onConsole);
      results.push({ size: size.width, route, ...info, errors });
    }
  }
  return results;
}, { timeout: 600 }));
```

Report the result as a route × width table. `deviceScaleFactor: 1` for sweeps (CSS pixels are what overflow); `2` only for final captures.

## Loading states

A change that adds or moves a wait is not verified until someone has looked at the wait itself. Localhost answers in milliseconds, so hold the network open and capture the pending frame:

```js
await page.setRequestInterception(true);
page.on("request", (request) => {
  const slow = /\/rest\/v1\/rpc\/|\/api\/|[?&]_rsc=|\/_next\/static\/chunks\//.test(request.url());
  setTimeout(() => request.continue(), slow ? 3000 : 0);
});
```

- Open the route with an empty store (a fresh browser context) and capture it at about 1 second. A blank area, a bare spinner, an empty state, or a zero at that moment is a bug. See "Loading states" in `AGENTS.md`.
- Tap each action the change touches and capture the control while the request is held. A button with text must say what it is doing, an icon button must show the mark, and a second tap must do nothing.
- Compare the pending frame with the loaded one. Headers, back buttons, and the first rows stay where they were.
- Fail the request once (`request.abort()`). The skeleton or `pending` state must end in the error, never stay.

## Deterministic screenshots

Capture only after the page settles, or the screenshot lies:

```js
await page.bringToFront();
await page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => i.decode()));
  document.activeElement?.blur();               // no stray focus rings
  document.querySelector("nextjs-portal")?.remove(); // strip dev overlay
  await new Promise((r) => setTimeout(r, 300)); // let animations finish
});
await page.screenshot({ path: "/tmp/shot.webp", type: "webp", quality: 90 });
```

- Finite animations only: if a state animates forever, either the animation must be bounded or wait past it before capturing.
- Focus-dependent states (hover, focus-visible, autofill) need CDP focus emulation when the tab is not the foreground tab:
  `const session = await page.createCDPSession(); await session.send("Emulation.setFocusEmulationEnabled", { enabled: true });`

## Interaction checks beyond pixels

- Sticky controls and footers: re-test at a short viewport (e.g. 390 × 450), scroll the first and last row into view, and assert the edited row stays clear of the sticky chrome.
- Reduced motion: `await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])` — assert the UI is still usable and animations stop.
- Clipboard flows: `await page.browserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"])` before asserting copied text.
- Client state: after actions, assert `localStorage`/store values, not just the screenshot.
- Keyboard states: keep the field focused for the capture. The generic `document.activeElement?.blur()` step above exists to kill stray focus rings, so skip it when the keyboard is the subject.
- A resized browser viewport is not a keyboard. Shrinking the window proves layout math; it does not prove the iOS accessory bar, the Android IME, or `visualViewport.offsetTop`. Those claims need a real device.
- Anchored surfaces: confirm the popover stays inside the visual viewport at 360px wide and at a 390 × 450 short viewport, and that an outside tap dismisses it without activating the control underneath.

## Evidence in the PR

- Save screenshots outside the repo (`/tmp`), attach via secret gist when the PR needs images (see CLAUDE.md PR-image rules). Never commit them.
- The PR body states what was verified: routes, widths, console-clean result, and the interaction edge cases exercised. Link the screenshot set.
- If a check could not run (no dev server surface, terminal-only change), say so explicitly instead of implying visual verification.

## Anti-patterns

- Declaring a UI fix done from code reading or a passing build.
- Screenshotting a single viewport and calling it responsive.
- Capturing mid-animation or before `document.fonts.ready`.
- Ignoring `console.error` because the page "looks right".
- Driving OAuth by hand instead of `/api/dev/login`.
- Leaving browser tabs open after the turn.

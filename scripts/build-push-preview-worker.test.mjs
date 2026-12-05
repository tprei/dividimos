import assert from "node:assert/strict";
import test from "node:test";
import { TextDecoder, TextEncoder } from "node:util";
import { runInNewContext } from "node:vm";
import { buildPreviewWorkerBundle } from "./build-push-preview-worker.mjs";

const BUNDLE_BYTE_CAP = 24 * 1024;

test("the preview worker bundle is deterministic", async () => {
  const first = await buildPreviewWorkerBundle();
  const second = await buildPreviewWorkerBundle();
  assert.equal(second, first);
});

test("the preview worker bundle is a small self-contained iife", async () => {
  const code = await buildPreviewWorkerBundle();
  assert.ok(code.length > 0);
  assert.ok(code.length <= BUNDLE_BYTE_CAP, `bundle is ${code.length} bytes, over the ${BUNDLE_BYTE_CAP} cap`);
  assert.ok(code.startsWith("var DividimosPushPreview"), "bundle must assign the DividimosPushPreview global");
  assert.doesNotMatch(code, /sourceMappingURL/);
});

test("the evaluated bundle exposes openWebPushPreview on the worker global", async () => {
  const code = await buildPreviewWorkerBundle();
  const globalObject = { TextDecoder, TextEncoder };
  runInNewContext(code, globalObject);
  assert.equal(typeof globalObject.DividimosPushPreview, "object");
  assert.equal(typeof globalObject.DividimosPushPreview.openWebPushPreview, "function");
});

import { RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { test } from "node:test";
import { dividimos } from "./dividimos.mjs";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      ecmaFeatures: { jsx: true },
    },
  },
});

const SPINNER =
  "Banned by AGENTS.md, Loading states: use pending on Button, Skeleton for content that can be drawn, and BrandMark for a wait without a shape.";
const SKELETON = "Use Skeleton instead of a hand-made placeholder.";
const DYNAMIC =
  "Pass loading to dynamic(): without it the space stays blank until the code arrives.";
const SYNC_ACTION =
  "This action waits for the network: pass pending so the person sees it working.";

test("no-generic-spinner flags lucide spinner imports and animate-spin in any variant", () => {
  ruleTester.run("no-generic-spinner", dividimos.rules["no-generic-spinner"], {
    valid: [
      { code: 'import { Check } from "lucide-react";\nexport const Done = () => <Check />;' },
      { code: 'import { Loader2 } from "./local-spinner";\nexport const Wait = () => <Loader2 />;' },
      { code: 'export const Wait = () => <BrandMark state="working" className="size-5" />;' },
      { code: 'export const Pulse = () => <i className="animate-pulse" />;' },
    ],
    invalid: [
      {
        code: 'import { Loader2 } from "lucide-react";',
        errors: [{ message: SPINNER, line: 1, column: 10 }],
      },
      {
        code: 'import { LoaderCircle as Spin } from "lucide-react";',
        errors: [{ message: SPINNER, line: 1, column: 10 }],
      },
      {
        code: 'export const Wait = () => <i className="animate-spin" />;',
        errors: [{ message: SPINNER, line: 1, column: 41 }],
      },
      {
        code: 'import { Loader2Icon, LucideLoader } from "lucide-react";',
        errors: [{ message: SPINNER, line: 1, column: 10 }, { message: SPINNER, line: 1, column: 23 }],
      },
      {
        code: 'export const Wait = () => <i className="animate-[spin_1s_linear_infinite]" />;',
        errors: [{ message: SPINNER, line: 1, column: 41 }],
      },
      {
        code: 'export const Wait = () => <i className="motion-safe:animate-spin" />;',
        errors: [{ message: SPINNER, line: 1, column: 41 }],
      },
    ],
  });
});

test("no-manual-skeleton flags a hand-made pulse placeholder on the muted surface", () => {
  ruleTester.run("no-manual-skeleton", dividimos.rules["no-manual-skeleton"], {
    valid: [
      { code: 'export const Row = () => <div className="h-4 w-20 animate-pulse" />;' },
      { code: 'export const Row = () => <div className="h-4 w-20 bg-muted" />;' },
      { code: 'export const Row = () => <Skeleton variant="shimmer" className="h-4 w-20" />;' },
    ],
    invalid: [
      {
        code: 'export const Row = () => <div className="h-4 w-20 animate-pulse bg-muted/50" />;',
        errors: [{ message: SKELETON, line: 1, column: 31 }],
      },
      {
        code: 'export const Row = () => <div className="h-4 md:animate-pulse bg-muted" />;',
        errors: [{ message: SKELETON, line: 1, column: 31 }],
      },
    ],
  });
});

test("dynamic-needs-loading requires a loading fallback on next/dynamic imports", () => {
  ruleTester.run("dynamic-needs-loading", dividimos.rules["dynamic-needs-loading"], {
    valid: [
      {
        code: 'import dynamic from "next/dynamic";\nconst Modal = dynamic(() => import("./modal"), { loading: () => null, ssr: false });',
      },
      {
        code: 'import dynamic from "next/dynamic";\nconst Modal = dynamic(() => import("./modal"), { "loading": () => null });',
      },
      { code: 'import dynamic from "other-lib";\nconst Modal = dynamic(() => import("./modal"));' },
    ],
    invalid: [
      {
        code: 'import dynamic from "next/dynamic";\nconst Modal = dynamic(() => import("./modal"), { loading: undefined });',
        errors: [{ message: DYNAMIC, line: 2, column: 15 }],
      },
      {
        code: 'import dynamic from "next/dynamic";\nconst Modal = dynamic(() => import("./modal"));',
        errors: [{ message: DYNAMIC, line: 2, column: 15 }],
      },
      {
        code: 'import dynamic from "next/dynamic";\nconst Modal = dynamic(() => import("./modal"), { ssr: false });',
        errors: [{ message: DYNAMIC, line: 2, column: 15 }],
      },
    ],
  });
});

test("sync-action-needs-pending flags a control whose handler awaits a sync call without pending", () => {
  ruleTester.run("sync-action-needs-pending", dividimos.rules["sync-action-needs-pending"], {
    valid: [
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = ({ saving }) => <Button pending={saving} onClick={async () => { await saveGroup(); }}>Salvar</Button>;',
      },
      {
        code: 'import { saveGroup } from "@/lib/api/groups";\nexport const Save = () => <Button onClick={async () => { await saveGroup(); }}>Salvar</Button>;',
      },
      {
        code: 'import { isSelected } from "@/groups/application/selection";\nexport const Pick = () => <Button onClick={() => setPicked(items.filter((item) => isSelected(item)))}>Escolher</Button>;',
      },
      {
        code: 'import { requestErrorMessage } from "@/shared/kernel/request-error";\nexport const Copy = () => <Button onClick={async () => { await copy(requestErrorMessage()); }}>Copiar</Button>;',
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = (props) => <Button {...props} onClick={async () => { await saveGroup(); }}>Salvar</Button>;',
      },
      { code: 'export const Open = ({ setOpen }) => <Button onClick={() => setOpen(true)}>Abrir</Button>;' },
    ],
    invalid: [
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => <Button onClick={async () => { await saveGroup(); }}>Salvar</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 27 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => {\n  const save = async () => { await saveGroup(); };\n  return <IconButton aria-label="Salvar" onClick={save}><Check /></IconButton>;\n};',
        errors: [{ message: SYNC_ACTION, line: 4, column: 10 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => {\n  const save = useCallback(() => saveGroup(), []);\n  return <PillButton onClick={save}>Salvar</PillButton>;\n};',
        errors: [{ message: SYNC_ACTION, line: 4, column: 10 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => <Button onClick={() => void saveGroup()}>Salvar</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 27 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => <Button onClick={() => { saveGroup().then(close); }}>Salvar</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 27 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => {\n  const persist = async () => { await saveGroup(); };\n  const save = () => persist();\n  return <Button onClick={save}>Salvar</Button>;\n};',
        errors: [{ message: SYNC_ACTION, line: 5, column: 10 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport const Save = () => <Button pending={false} onClick={async () => { await saveGroup(); }}>Salvar</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 27 }],
      },
      {
        code: 'import { block, unblock } from "@/people/application/block-user";\nexport const Toggle = ({ blocked }) => <Button onClick={async () => { await (blocked ? unblock() : block()); }}>Bloquear</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 40 }],
      },
      {
        code: 'import { voidSettlement } from "@/settlements/application/void-payment";\nexport const Undo = ({ slot }) => <Button onClick={async () => { await slot.run("void", voidSettlement); }}>Desfazer</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 35 }],
      },
      {
        code: 'import { loadGroup } from "@/groups/application/load-group";\nexport const All = () => <Button onClick={async () => { await Promise.all([loadGroup("a"), loadGroup("b")]); }}>Atualizar</Button>;',
        errors: [{ message: SYNC_ACTION, line: 2, column: 26 }],
      },
      {
        code: 'import { joinRoom } from "@/rooms/application/join-room";\nexport const Join = ({ signedIn, signIn }) => {\n  const join = async () => { await joinRoom(); };\n  return <Button onClick={signedIn ? join : signIn}>Entrar</Button>;\n};',
        errors: [{ message: SYNC_ACTION, line: 4, column: 10 }],
      },
      {
        code: 'import { saveGroup } from "@/groups/application/groups";\nexport function Save() {\n  async function save() { await saveGroup(); }\n  return <Button onClick={save}>Salvar</Button>;\n}',
        errors: [{ message: SYNC_ACTION, line: 4, column: 10 }],
      },
    ],
  });
});

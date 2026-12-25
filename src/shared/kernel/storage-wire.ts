import * as z from "zod/mini";
import { JsonObject } from "@/shared/kernel/wire";

export const JsNumber = z.custom<number>((raw) => typeof raw === "number");

const ArrayInput = z.custom<unknown[]>(Array.isArray);

export const OpaqueStoredObject = z.union([JsonObject, ArrayInput]);

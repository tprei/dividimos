import { purgeMatrixRows } from "./purge";

export default async function globalSetup(): Promise<void> {
  await purgeMatrixRows();
}

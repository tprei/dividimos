/** Strict `(created_at, id)` paging boundary shared by every cursored read. */
export interface PageCursor {
  createdAt: string;
  id: string;
}

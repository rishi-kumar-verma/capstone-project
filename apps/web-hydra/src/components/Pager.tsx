import type { PageInfo } from "@brokerflow/api-contracts";
import { Button } from "./ui";

/** "Page 2 of 5" with Previous and Next, under a table. */
export function Pager({ page, loading, onPage }: { page: PageInfo; loading: boolean; onPage: (page: number) => void }) {
  const totalPages = Math.max(1, Math.ceil(page.total / Math.max(1, page.pageSize)));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      <span className="text-muted">{`Page ${page.page} of ${totalPages}`}</span>
      <div className="flex gap-2">
        <Button size="sm" disabled={page.page <= 1 || loading} onClick={() => onPage(page.page - 1)} aria-label="Previous page">
          Previous
        </Button>
        <Button size="sm" disabled={page.page >= totalPages || loading} onClick={() => onPage(page.page + 1)} aria-label="Next page">
          Next
        </Button>
      </div>
    </div>
  );
}

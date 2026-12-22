import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { api } from "../api";
import { formatDate, personName } from "../format";
import { useSession } from "../store/session";
import { useComplianceFile } from "../useComplianceFile";
import { ApproveFile } from "./ApproveFile";
import { DocumentItem, type FileActions } from "./DocumentItem";
import { StatusChip } from "./StatusChip";
import { Button, Card, noticeClass } from "./ui";

interface DocumentsSectionProps {
  transactionId: string;
  /** Only an active transaction's documents can change. */
  active: boolean;
  /** Called after each change, the user's or another one that a conflict reveals. Its audit event is already stored by then. */
  onChanged: () => void;
}

/** A transaction's documents, checklist, signatures and reviews (demo steps 10-13, ADR-011). It loads on its own. */
export function DocumentsSection({ transactionId, active, onChanged }: DocumentsSectionProps) {
  const section = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  const permissions = useSession((s) => s.permissions);
  const { file, error, loading, reload, running, notice, problem, change } = useComplianceFile(transactionId, onChanged);

  const generated = file?.state !== undefined;
  const open = active && file?.state !== "approved";
  const may: FileActions = {
    upload: open && permissions["document:upload"] !== undefined,
    manage: open && permissions["checklist:manage"] !== undefined,
    review: open && permissions["compliance:review"] !== undefined,
  };
  const busy = running !== undefined;

  // The reviewer's list links here. The section has its full height only once it is loaded.
  const shown = file !== undefined;
  useEffect(() => {
    if (shown && hash === "#documents") section.current?.scrollIntoView();
  }, [shown, hash]);

  return (
    <section ref={section} id="documents" aria-labelledby="documents-heading" className="scroll-mt-18 lg:scroll-mt-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 id="documents-heading" tabIndex={-1} className="text-lg font-semibold">
            Documents &amp; compliance
          </h2>
          {file?.state && <StatusChip status={file.state} />}
        </div>

        <p aria-live="polite" className={notice ? `${noticeClass("success")} mb-4` : "sr-only"}>
          {notice}
        </p>
        {problem && !problem.item && (
          <p role="alert" className={`${noticeClass("danger")} mb-4`}>
            {problem.message}
          </p>
        )}
        {error !== undefined && (
          <div role="alert" className={`${noticeClass("danger")} mb-4 flex flex-wrap items-center justify-between gap-3`}>
            <span>Documents aren't available right now.</span>
            <Button size="sm" onClick={reload}>
              Retry
            </Button>
          </div>
        )}
        {!file && loading && <p className="text-sm text-muted">Loading documents…</p>}

        {file?.approvedAt && (
          <p className={`${noticeClass("info")} mb-4`}>
            {`Approved by ${personName(file.approvedBy)} on ${formatDate(file.approvedAt)}. These documents can't change any more.`}
          </p>
        )}
        {file && !generated && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
            <p>The checklist hasn't been generated yet.</p>
            {may.manage && (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => void change({ done: "Checklist generated", run: () => api.generateChecklist(transactionId) })}
              >
                Generate checklist
              </Button>
            )}
          </div>
        )}
        {may.review && file?.state === "ready_to_approve" && <ApproveFile transactionId={transactionId} busy={busy} onChange={change} />}

        {file && (
          <ul aria-label="Checklist" className="divide-y divide-line">
            {file.items.map((item) => (
              <DocumentItem
                key={item.type}
                transactionId={transactionId}
                item={item}
                generated={generated}
                may={may}
                running={running}
                problem={problem?.item === item.type ? problem.message : undefined}
                onChange={change}
              />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

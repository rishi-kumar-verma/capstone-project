import { CHECKLIST_ITEM_TITLES } from "@brokerflow/api-contracts";
import { useEffect, useId, useRef, useState } from "react";
import { api, type ChecklistItem, type DocumentVersion } from "../api";
import type { FileChange } from "../useComplianceFile";
import { ReasonForm } from "./ReasonForm";
import { Button } from "./ui";

interface ReviewActionsProps {
  transactionId: string;
  item: ChecklistItem;
  /** The item's latest version. */
  document: DocumentVersion;
  busy: boolean;
  onChange: (change: FileChange) => Promise<boolean>;
}

/** Accept and Reject on an item's latest version. Once decided, only the other decision. */
export function ReviewActions({ transactionId, item, document, busy, onChange }: ReviewActionsProps) {
  const id = useId();
  const [rejecting, setRejecting] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const title = CHECKLIST_ITEM_TITLES[item.type];
  const decision = document.review?.decision;
  const unsigned = item.signedBy.length > 0 && !(document.sentForSignatureAt && document.signers.every((s) => s.signedAt));

  // Cancelling removes the focused button: give the focus back to the one that opened the form.
  useEffect(() => {
    if (!rejecting && cancelled.current) actions.current?.querySelector<HTMLElement>('button[aria-label^="Reject"]')?.focus();
    cancelled.current = false;
  }, [rejecting]);

  // A decision starts this component afresh (see its key), which closes the form.
  const reject = (reason: string) =>
    onChange({
      item: item.type,
      done: `${title} rejected`,
      run: () => api.reviewDocument(transactionId, document.id, { decision: "rejected", reason }),
    });

  if (rejecting) {
    return (
      <ReasonForm
        label="Reason for rejecting"
        required
        submitLabel={`Reject ${title}`}
        pending={busy}
        onSubmit={(reason) => void reject(reason)}
        onCancel={() => {
          cancelled.current = true;
          setRejecting(false);
        }}
      />
    );
  }
  return (
    <div ref={actions} className="mt-3 flex flex-wrap items-center gap-2">
      {decision !== "accepted" && (
        <Button
          size="sm"
          variant="primary"
          aria-label={`Accept ${title}`}
          aria-describedby={unsigned ? `${id}-unsigned` : undefined}
          disabled={busy || unsigned}
          onClick={() =>
            void onChange({
              item: item.type,
              done: `${title} accepted`,
              run: () => api.reviewDocument(transactionId, document.id, { decision: "accepted" }),
            })
          }
        >
          Accept
        </Button>
      )}
      {decision !== "rejected" && (
        <Button size="sm" aria-label={`Reject ${title}`} disabled={busy} onClick={() => setRejecting(true)}>
          Reject
        </Button>
      )}
      {decision !== "accepted" && unsigned && (
        <p id={`${id}-unsigned`} className="text-sm text-muted">
          It can be accepted once everyone has signed.
        </p>
      )}
    </div>
  );
}

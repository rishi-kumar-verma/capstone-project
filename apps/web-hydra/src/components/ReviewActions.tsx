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
  const returnFocus = useRef<"reject" | "first" | undefined>(undefined);
  const title = CHECKLIST_ITEM_TITLES[item.type];
  const decision = document.review?.decision;
  const unsigned = item.signedBy.length > 0 && !(document.sentForSignatureAt && document.signers.every((s) => s.signedAt));

  // The form unmounts when it closes, which would drop the focus onto the page: hand it back to the buttons.
  useEffect(() => {
    if (rejecting || !returnFocus.current) return;
    const buttons = actions.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    const reject = [...(buttons ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith("Reject"));
    (returnFocus.current === "reject" ? (reject ?? buttons?.[0]) : buttons?.[0])?.focus();
    returnFocus.current = undefined;
  }, [rejecting]);

  async function reject(reason: string) {
    const run = () => api.reviewDocument(transactionId, document.id, { decision: "rejected", reason });
    if (await onChange({ item: item.type, done: `${title} rejected`, run })) {
      returnFocus.current = "first";
      setRejecting(false);
    }
  }

  if (rejecting) {
    return (
      <ReasonForm
        label="Reason for rejecting"
        required
        submitLabel={`Reject ${title}`}
        pending={busy}
        onSubmit={(reason) => void reject(reason)}
        onCancel={() => {
          returnFocus.current = "reject";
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

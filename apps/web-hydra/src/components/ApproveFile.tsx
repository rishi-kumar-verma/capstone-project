import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { FileChange } from "../useComplianceFile";
import { Button, noticeClass } from "./ui";

interface ApproveFileProps {
  transactionId: string;
  busy: boolean;
  onChange: (change: FileChange) => Promise<boolean>;
}

/** The review's last step. It asks first, because nothing reopens an approved file. */
export function ApproveFile({ transactionId, busy, onChange }: ApproveFileProps) {
  const [confirming, setConfirming] = useState(false);
  const approve = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  // Cancelling removes the focused button: give the focus back to the one that opened the question.
  useEffect(() => {
    if (!confirming && cancelled.current) approve.current?.querySelector("button")?.focus();
    cancelled.current = false;
  }, [confirming]);
  return (
    <div className={`${noticeClass("info")} mb-4 flex flex-wrap items-center justify-between gap-3`}>
      <p aria-live="polite">
        {confirming ? "Approval is final: nobody can change these documents afterwards." : "All six items are accepted."}
      </p>
      {confirming ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => void onChange({ done: "File approved", run: () => api.approveFile(transactionId) })}
          >
            Yes, approve file
          </Button>
          {/* Focused first, so that pressing Enter twice doesn't approve. */}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              cancelled.current = true;
              setConfirming(false);
            }}
            autoFocus
          >
            Cancel
          </Button>
        </div>
      ) : (
        <div ref={approve}>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => setConfirming(true)}>
            Approve file
          </Button>
        </div>
      )}
    </div>
  );
}

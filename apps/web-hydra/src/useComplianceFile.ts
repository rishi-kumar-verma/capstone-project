import { useEffect, useRef, useState } from "react";
import { api, ApiError, errorMessage, type ChecklistItemType, type ComplianceFile } from "./api";
import { useLoad } from "./useLoad";

/** Something a user does to the file. */
export interface FileChange {
  /** The row that shows its progress and its problem; the top of the section without one. */
  item?: ChecklistItemType;
  /** "Sending loan.pdf…" */
  doing?: string;
  /** "Loan approval uploaded" */
  done: string;
  run: () => Promise<ComplianceFile>;
  /** The element to give the focus back to, when it isn't the one that has the focus as the change starts. */
  origin?: Element | null;
}

/** Where the focus was when a change started, and which row it belongs to. */
interface FocusMemory {
  started: Element | null;
  origin: Element | null;
  item?: ChecklistItemType;
}

/**
 * A transaction's documents, checklist, signatures and reviews. Every change answers with the whole file, so they run
 * one at a time: an answer can then never replace a newer one.
 */
export function useComplianceFile(transactionId: string, onChanged: () => void) {
  const { data: file, error, loading, reload, replace } = useLoad(transactionId, () => api.complianceFile(transactionId));
  const [running, setRunning] = useState<FileChange>();
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState<{ item?: ChecklistItemType; message: string }>();

  // Once a change has finished and its result is on screen, the keyboard user must not be left on the page's body.
  const memory = useRef<FocusMemory>(undefined);
  const [finished, setFinished] = useState(0);
  useEffect(() => {
    const remembered = memory.current;
    memory.current = undefined;
    if (!remembered) return;
    const { started, origin, item } = remembered;
    const now = document.activeElement;
    // A disabled button keeps the focus in some browsers and loses it to the body in others: neither means "moved".
    const moved = now !== null && now !== document.body && now !== started && now !== origin;
    if (moved) return;
    if (origin instanceof HTMLElement && origin.isConnected && !("disabled" in origin && origin.disabled)) {
      origin.focus();
      return;
    }
    const heading = (item && document.getElementById(`item-${item}`)) || document.getElementById("documents-heading");
    heading?.focus();
  }, [finished]);

  /** Resolves to whether the change was made. */
  async function change(next: FileChange): Promise<boolean> {
    const started = document.activeElement;
    memory.current = { started, origin: next.origin ?? started, item: next.item };
    setRunning(next);
    setNotice("");
    setProblem(undefined);
    try {
      replace(await next.run());
      setNotice(next.done);
      onChanged();
      return true;
    } catch (err) {
      setProblem({ item: next.item, message: errorMessage(err) });
      // Somebody else changed the file first: show how it stands now, before the change counts as finished.
      if (err instanceof ApiError && err.status === 409) {
        try {
          replace(await api.complianceFile(transactionId));
        } catch {
          // Keep the file as it was, with the message of the conflict.
        }
      }
      return false;
    } finally {
      setRunning(undefined);
      setFinished((n) => n + 1);
    }
  }

  return { file, error, loading, reload, running, notice, problem, change };
}

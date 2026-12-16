import { useState } from "react";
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

  /** Resolves to whether the change was made. */
  async function change(next: FileChange): Promise<boolean> {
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
      // Somebody else changed the file first: show how it stands now.
      if (err instanceof ApiError && err.status === 409) reload();
      return false;
    } finally {
      setRunning(undefined);
    }
  }

  return { file, error, loading, reload, running, notice, problem, change };
}

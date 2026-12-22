import { api, type ComplianceFile } from "./api";
import { useChanges, type Change } from "./useChanges";
import { useLoad } from "./useLoad";

/** Something a user does to the file. Its item is a ChecklistItemType. */
export type FileChange = Change<ComplianceFile>;

/** A transaction's documents, checklist, signatures and reviews. Every change answers with the whole file. */
export function useComplianceFile(transactionId: string, onChanged: () => void) {
  const { data: file, error, loading, reload, replace } = useLoad(transactionId, () => api.complianceFile(transactionId));
  const changes = useChanges<ComplianceFile>({
    headingId: "documents-heading",
    show: replace,
    refresh: async () => replace(await api.complianceFile(transactionId)),
    onChanged,
  });
  return { file, error, loading, reload, ...changes };
}

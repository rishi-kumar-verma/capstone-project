// The domain's plain data to and from the Thrift contract. The enums' names are the domain's names in capitals.
import { compliance } from "@brokerflow/contracts";
import {
  ITEMS,
  itemStatus,
  summarize,
  versionsOf,
  type ComplianceFile,
  type DocumentVersion,
} from "./domain/checklist.js";
import type { FileSummary } from "./file-store.js";

type ThriftEnum = Record<string | number, string | number>;

/** "needs_review" -> FileState.NEEDS_REVIEW */
const enumValue = (e: unknown, name: string) => (e as ThriftEnum)[name.toUpperCase()] as number;

/** FileState.NEEDS_REVIEW -> "needs_review"; undefined for a value the enum doesn't have. */
export function enumName<T extends string>(e: unknown, value: number): T | undefined {
  const name = (e as ThriftEnum)[value];
  return typeof name === "string" ? (name.toLowerCase() as T) : undefined;
}

function toThriftDocument(d: DocumentVersion): InstanceType<typeof compliance.Document> {
  return new compliance.Document({
    id: d.id,
    version: d.version,
    fileName: d.fileName,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    uploadedBy: d.uploadedBy,
    uploadedAt: d.uploadedAt,
    sentForSignatureAt: d.sentAt,
    signers: d.signers.map((s) => new compliance.Signer({ ...s, role: enumValue(compliance.SignerRole, s.role) })),
    review: d.review && new compliance.Review({ ...d.review, decision: enumValue(compliance.ReviewDecision, d.review.decision) }),
  });
}

export function toThriftFile(file: ComplianceFile): InstanceType<typeof compliance.ComplianceFile> {
  const { checklist } = file;
  return new compliance.ComplianceFile({
    transactionId: file.transactionId,
    items: ITEMS.map((item) => {
      const versions = versionsOf(file, item.key);
      return new compliance.ChecklistItem({
        type: enumValue(compliance.ChecklistItemType, item.key),
        signedBy: item.signedBy.map((role) => enumValue(compliance.SignerRole, role)),
        status: enumValue(compliance.ItemStatus, itemStatus(item, versions[0])),
        versions: versions.map(toThriftDocument),
      });
    }),
    state: checklist && enumValue(compliance.FileState, summarize(file).state),
    generatedBy: checklist?.generatedBy,
    generatedAt: checklist?.generatedAt,
    approvedBy: checklist?.approvedBy,
    approvedAt: checklist?.approvedAt,
  });
}

export function toThriftSummary(f: FileSummary): InstanceType<typeof compliance.FileSummary> {
  return new compliance.FileSummary({ ...f, state: enumValue(compliance.FileState, f.state), totalItems: ITEMS.length });
}

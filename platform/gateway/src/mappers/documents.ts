import type {
  ChecklistItem as ChecklistItemDto,
  ComplianceFile as ComplianceFileDto,
  ComplianceFilePage,
  DocumentVersion as DocumentVersionDto,
} from "@brokerflow/api-contracts";
import { compliance } from "@brokerflow/contracts";
import { enumName, optional, toPageInfo } from "./common.js";

function toVersionDto(d: InstanceType<typeof compliance.Document>): DocumentVersionDto {
  return optional({
    id: d.id,
    version: d.version,
    fileName: d.fileName,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    uploadedBy: d.uploadedBy,
    uploadedAt: d.uploadedAt,
    sentForSignatureAt: d.sentForSignatureAt,
    signers: d.signers.map((s) =>
      optional({ id: s.id, role: enumName(compliance.SignerRole, s.role), name: s.name, signedAt: s.signedAt, recordedBy: s.recordedBy }),
    ),
    review:
      d.review &&
      optional({
        decision: enumName(compliance.ReviewDecision, d.review.decision),
        reason: d.review.reason,
        reviewerId: d.review.reviewerId,
        decidedAt: d.review.decidedAt,
      }),
  }) as DocumentVersionDto;
}

export function toComplianceFileDto(file: InstanceType<typeof compliance.ComplianceFile>): ComplianceFileDto {
  return optional({
    transactionId: file.transactionId,
    items: file.items.map(
      (item): ChecklistItemDto => ({
        type: enumName(compliance.ChecklistItemType, item.type),
        signedBy: item.signedBy.map((role) => enumName(compliance.SignerRole, role)),
        status: enumName(compliance.ItemStatus, item.status),
        versions: item.versions.map(toVersionDto),
      }),
    ),
    state: file.state == null ? undefined : enumName(compliance.FileState, file.state),
    generatedBy: file.generatedBy,
    generatedAt: file.generatedAt,
    approvedBy: file.approvedBy,
    approvedAt: file.approvedAt,
  }) as ComplianceFileDto;
}

export function toFilePageDto(page: InstanceType<typeof compliance.FilePage>): ComplianceFilePage {
  return {
    items: page.items.map((f) => ({
      transactionId: f.transactionId,
      address: f.address,
      closingDate: f.closingDate,
      state: enumName(compliance.FileState, f.state),
      readyItems: f.readyItems,
      acceptedItems: f.acceptedItems,
      totalItems: f.totalItems,
    })),
    page: toPageInfo(page.page),
  };
}

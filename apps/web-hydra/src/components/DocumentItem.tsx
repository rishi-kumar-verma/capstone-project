import { CHECKLIST_ITEM_TITLES, DOCUMENT_TYPES, FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { useRef } from "react";
import { api, documentUrl, type ChecklistItem, type DocumentSigner, type DocumentVersion } from "../api";
import { formatDate, PARTY_ROLES, personName } from "../format";
import type { FileChange } from "../useComplianceFile";
import { CheckIcon, ClockIcon } from "./icons";
import { ReviewActions } from "./ReviewActions";
import { StatusChip } from "./StatusChip";
import { Button, noticeClass } from "./ui";

/** What the signed-in user may do to this file as it stands. */
export interface FileActions {
  upload: boolean;
  manage: boolean;
  review: boolean;
}

interface DocumentItemProps {
  transactionId: string;
  item: ChecklistItem;
  /** Statuses mean nothing until the checklist is generated. */
  generated: boolean;
  may: FileActions;
  /** The change that is running, on any item. */
  running?: FileChange;
  problem?: string;
  onChange: (change: FileChange) => Promise<boolean>;
}

/** Checked again by the gateway and by compliance-node, which looks at the file's first bytes. */
function checkFile(file: File): void {
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error(FILE_TOO_LARGE);
  if (!DOCUMENT_TYPES.includes(file.type)) throw new Error(WRONG_FILE_TYPE);
}

/** One item of the checklist: its latest version, its signers and what can be done next. */
export function DocumentItem({ transactionId, item, generated, may, running, problem, onChange }: DocumentItemProps) {
  const title = CHECKLIST_ITEM_TITLES[item.type];
  const [latest, ...earlier] = item.versions;
  const busy = running !== undefined;
  const review = latest?.review;
  const needsSending = item.signedBy.length > 0 && latest !== undefined && !latest.sentForSignatureAt;

  const upload = (file: File, origin: Element | null) =>
    onChange({
      item: item.type,
      doing: `Sending ${file.name}…`,
      origin,
      done: `${title} uploaded`,
      run: async () => {
        checkFile(file);
        return api.uploadDocument(transactionId, item.type, file);
      },
    });

  return (
    <li aria-labelledby={`item-${item.type}`} className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`item-${item.type}`} tabIndex={-1} className="text-[0.9375rem] font-semibold">
              {title}
            </h3>
            {generated && <StatusChip status={item.status} />}
          </div>
          {latest ? <Version transactionId={transactionId} title={title} document={latest} /> : <p className="text-muted">Nothing uploaded yet.</p>}
          {review?.decision === "rejected" && (
            <p className="font-medium text-danger-700">{`Rejected by ${personName(review.reviewerId)}: ${review.reason}`}</p>
          )}
          {item.signedBy.length > 0 && !latest?.sentForSignatureAt && (
            <p className="text-muted">{`Needs signatures from the ${item.signedBy.map((role) => `${role}s`).join(" and ")}.`}</p>
          )}
        </div>
        {/* Hidden when empty: on a phone it would leave a gap of its own. */}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {may.upload && <UploadButton title={title} replaces={latest !== undefined} busy={busy} onFile={(file, button) => void upload(file, button)} />}
          {may.manage && generated && needsSending && (
            <Button
              size="sm"
              aria-label={`Send for signature: ${title}`}
              disabled={busy}
              onClick={() =>
                void onChange({ item: item.type, done: `${title} sent for signature`, run: () => api.sendForSignature(transactionId, latest.id) })
              }
            >
              Send for signature
            </Button>
          )}
        </div>
      </div>

      {latest && latest.signers.length > 0 && (
        <ul aria-label={`Signers of ${title}`} className="mt-2 space-y-1 text-sm">
          {latest.signers.map((signer) => (
            <Signer
              key={signer.id}
              signer={signer}
              title={title}
              busy={busy}
              onRecord={
                may.manage
                  ? () =>
                      void onChange({
                        item: item.type,
                        done: `${signer.name}'s signature recorded`,
                        run: () => api.recordSignature(transactionId, signer.id),
                      })
                  : undefined
              }
            />
          ))}
        </ul>
      )}

      {/* Keyed by the version and its decision: a reason typed for one is not for the next, and a new decision closes the form. */}
      {may.review && generated && latest && (
        <ReviewActions key={`${latest.id}-${review?.decision}-${review?.decidedAt}`} transactionId={transactionId} item={item} document={latest} busy={busy} onChange={onChange} />
      )}

      {running?.item === item.type && <p className="mt-2 text-sm text-muted">{running.doing ?? "Saving…"}</p>}
      {problem && (
        <p role="alert" className={`${noticeClass("danger")} mt-3`}>
          {problem}
        </p>
      )}

      {earlier.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-medium text-brand-800">{`Earlier versions (${earlier.length})`}</summary>
          <ul className="mt-1.5 space-y-1 pl-4">
            {earlier.map((document) => (
              <li key={document.id}>
                <Version transactionId={transactionId} title={title} document={document} showRejection />
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

interface VersionProps {
  transactionId: string;
  title: string;
  document: DocumentVersion;
  showRejection?: boolean;
}

/** "Version 2 · deal.pdf · Casey Coordinator, Jan 6, 2027 Open" */
function Version({ transactionId, title, document, showRejection = false }: VersionProps) {
  const { version, fileName, uploadedBy, uploadedAt, review } = document;
  const parts = [`Version ${version}`, fileName, `${personName(uploadedBy)}, ${formatDate(uploadedAt)}`];
  if (showRejection && review?.decision === "rejected") parts.push(`Rejected: ${review.reason}`);
  return (
    <p className="text-muted [overflow-wrap:anywhere]">
      {parts.join(" · ")}{" "}
      <a
        href={documentUrl(transactionId, document.id)}
        target="_blank"
        rel="noopener"
        aria-label={`Open ${title}, version ${version}`}
        className="ml-1 font-semibold"
      >
        Open
      </a>
    </p>
  );
}

/** Without onRecord, the user can't record signatures. */
function Signer({ signer, title, busy, onRecord }: { signer: DocumentSigner; title: string; busy: boolean; onRecord?: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>{`${signer.name} (${PARTY_ROLES[signer.role]})`}</span>
      <span className={`inline-flex items-center gap-1 ${signer.signedAt ? "text-success-700" : "text-muted"}`}>
        {signer.signedAt ? <CheckIcon size={14} /> : <ClockIcon size={14} />}
        {signer.signedAt ? `Signed ${formatDate(signer.signedAt)}` : "Waiting"}
      </span>
      {!signer.signedAt && onRecord && (
        <Button size="sm" aria-label={`Record signature of ${signer.name} on ${title}`} disabled={busy} onClick={onRecord}>
          Record signature
        </Button>
      )}
    </li>
  );
}

/** A button that opens the file chooser. The input itself stays hidden: it can't be styled or named as well. */
function UploadButton({ title, replaces, busy, onFile }: { title: string; replaces: boolean; busy: boolean; onFile: (file: File, button: Element | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={DOCUMENT_TYPES.join(",")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // so that choosing the same file again counts as a change
          if (file) onFile(file, input.current?.nextElementSibling ?? null);
        }}
      />
      <Button
        size="sm"
        aria-label={replaces ? `Upload new version of ${title}` : `Upload ${title}`}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {replaces ? "Upload new version" : "Upload"}
      </Button>
    </>
  );
}

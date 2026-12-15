import { useState, type FormEvent } from "react";
import type { ListQuery } from "../api";
import { Button, inputClass, labelClass } from "./ui";

/** The list query a page keeps in its URL. */
export function listQuery(params: URLSearchParams): ListQuery {
  return { q: params.get("q") ?? undefined, status: params.get("status") ?? undefined, page: Number(params.get("page")) || 1 };
}

interface ListFiltersProps {
  /** "agents" or "listings": names the form and its fields. */
  name: string;
  statuses: Record<string, string>;
  params: URLSearchParams;
  onApply: (next: URLSearchParams) => void;
}

/** Search and status filters. Key it by the URL, so going back and forward shows the filters in use. */
export function ListFilters({ name, statuses, params, onApply }: ListFiltersProps) {
  const [q, setQ] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams();
    if (q.trim()) next.set("q", q.trim());
    if (status) next.set("status", status);
    onApply(next);
  };
  return (
    <form role="search" aria-label={`Filter ${name}`} onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-64">
        <label htmlFor={`${name}-q`} className={labelClass}>
          Search
        </label>
        <input id={`${name}-q`} type="search" className={inputClass()} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="w-44">
        <label htmlFor={`${name}-status`} className={labelClass}>
          Status
        </label>
        <select id={`${name}-status`} className={inputClass()} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(statuses).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit">Apply</Button>
    </form>
  );
}

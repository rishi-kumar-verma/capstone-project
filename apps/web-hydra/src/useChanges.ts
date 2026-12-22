import { useEffect, useRef, useState } from "react";
import { ApiError, errorMessage } from "./api";

/** Something a user does in a section of a page. T is what the server answers with. */
export interface Change<T> {
  /** The row that shows its progress and its problem; the top of the section without one. */
  item?: string;
  /** "Sending loan.pdf…" */
  doing?: string;
  /** "Loan approval uploaded", or that text made from the answer. */
  done: string | ((answer: T) => string);
  run: () => Promise<T>;
  /** The element to give the focus back to, when it isn't the one that has the focus as the change starts. */
  origin?: Element | null;
}

interface Section<T> {
  /** The id of the section's heading. A row's heading has the id `item-${item}`. */
  headingId: string;
  /** Puts a change's answer on the screen. */
  show: (answer: T) => void;
  /** Loads the section again, and puts it on the screen. */
  refresh: () => Promise<void>;
  /** Called after each change, by the user or found by a conflict. */
  onChanged: () => void;
}

/** Where the focus was when a change started, and which row it belongs to. */
interface FocusMemory {
  started: Element | null;
  origin: Element | null;
  item?: string;
}

/** Runs a section's changes one at a time: an answer can then never replace a newer one. */
export function useChanges<T>({ headingId, show, refresh, onChanged }: Section<T>) {
  const [running, setRunning] = useState<Change<T>>();
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState<{ item?: string; message: string }>();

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
    const heading = (item && document.getElementById(`item-${item}`)) || document.getElementById(headingId);
    heading?.focus();
  }, [finished, headingId]);

  /** Resolves to whether the change was made. */
  async function change(next: Change<T>): Promise<boolean> {
    const started = document.activeElement;
    memory.current = { started, origin: next.origin ?? started, item: next.item };
    setRunning(next);
    setNotice("");
    setProblem(undefined);
    try {
      const answer = await next.run();
      show(answer);
      setNotice(typeof next.done === "function" ? next.done(answer) : next.done);
      onChanged();
      return true;
    } catch (err) {
      setProblem({ item: next.item, message: errorMessage(err) });
      // Somebody else made a change first: show how things stand now, before this one counts as finished.
      if (err instanceof ApiError && err.status === 409) {
        try {
          await refresh();
        } catch {
          // Keep what is on the screen, with the message of the conflict.
        }
        // The other change happened whether or not this section could load it.
        onChanged();
      }
      return false;
    } finally {
      setRunning(undefined);
      setFinished((n) => n + 1);
    }
  }

  return { running, notice, problem, change };
}

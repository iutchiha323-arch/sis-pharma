// Task 4.19.4أ.3. Lets an action run ONCE: a second press while it runs, or after it succeeded, is ignored.
// The check is immediate (not a screen state), so two presses before the screen redraws cannot both run.
export type SubmitPhase = "idle" | "busy" | "done";
export type SubmitResult = "done" | "failed" | "ignored";

export interface SubmitGuard {
  phase(): SubmitPhase;
  /** `action` returns true when the work was done. false or an error frees the button for another try. Never throws. */
  submit(action: () => boolean | Promise<boolean>): Promise<SubmitResult>;
}

export function createSubmitGuard(onPhase?: (phase: SubmitPhase) => void): SubmitGuard {
  let current: SubmitPhase = "idle";
  const move = (next: SubmitPhase) => {
    current = next;
    onPhase?.(next);
  };
  return {
    phase: () => current,
    async submit(action) {
      if (current !== "idle") return "ignored";
      move("busy");
      let ok = false;
      try {
        ok = (await action()) === true;
      } catch {
        ok = false;
      }
      move(ok ? "done" : "idle");
      return ok ? "done" : "failed";
    },
  };
}

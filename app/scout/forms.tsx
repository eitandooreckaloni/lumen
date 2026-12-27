"use client";

import { useActionState } from "react";
import { login, saveReaction, saveStatus } from "./actions";
import s from "./scout.module.css";

const Problem = ({ text }: { text?: string }) => (text ? <p role="alert" className={s.error}>{text}</p> : null);

export function LoginForm() {
  const [state, action, pending] = useActionState(login, {});
  return (
    <form action={action} className={s.stack}>
      <label className={s.label} htmlFor="password">Password</label>
      <input id="password" name="password" type="password" autoComplete="current-password" required className={s.input} />
      <Problem text={state.error} />
      <button disabled={pending} className={s.primary}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}

export function ReactionForm({ company, name }: { company: string; name: string }) {
  const [state, action, pending] = useActionState(saveReaction, {});
  return (
    <form action={action} className={s.stack}>
      <input type="hidden" name="company" value={company} />
      <input name="reason" aria-label={`Why, for ${name}`} placeholder="Why? A few words help the next search" className={s.input} />
      <div className={s.buttons}>
        <button name="value" value="yes" disabled={pending} className={s.primary}>Yes</button>
        <button name="value" value="maybe" disabled={pending} className={s.secondary}>Maybe</button>
        <button name="value" value="no" disabled={pending} className={s.secondary}>No</button>
      </div>
      <Problem text={state.error} />
    </form>
  );
}

export function StatusForm({ company, name, current, statuses }: { company: string; name: string; current?: string; statuses: string[] }) {
  const [state, action, pending] = useActionState(saveStatus, {});
  return (
    <form action={action} className={s.stack}>
      <input type="hidden" name="company" value={company} />
      <div className={s.buttons}>
        {/* The key resets the menu to the saved value after each update. */}
        <select key={current} name="value" aria-label={`Status of ${name}`} defaultValue={current ?? "researching"} className={s.input}>
          {statuses.map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
        </select>
        <button disabled={pending} className={s.secondary}>{pending ? "Saving…" : "Update"}</button>
      </div>
      <input name="note" aria-label={`Note for ${name}`} placeholder="Note: who, what they said, what's next" className={s.input} />
      <Problem text={state.error} />
    </form>
  );
}

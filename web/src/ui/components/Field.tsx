import type { SetupContext } from 'vue';

/** A labelled form control, given as the child, with an optional hint below it. */
export function Field(props: { label: string; hint?: string }, { slots }: SetupContext) {
  return (
    <label class="field">
      <span>{props.label}</span>
      {slots.default?.()}
      {props.hint ? <small>{props.hint}</small> : null}
    </label>
  );
}

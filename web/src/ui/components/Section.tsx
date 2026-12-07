import type { SetupContext } from 'vue';

export function Section(props: { title: string }, { slots }: SetupContext) {
  return (
    <section>
      <h3>{props.title}</h3>
      {slots.default?.()}
    </section>
  );
}

import { t } from '../../i18n';
import { Field } from './Field';

/** The relay for a new address when the bridge allows only some: a note for one, a select for several. */
export function RelayChoice(props: { hosts: string[]; value: string; onChange: (host: string) => void }) {
  if (props.hosts.length === 1) return <p class="hint">{t('setup.relayFixed', { host: props.hosts[0] })}</p>;
  return (
    <Field label={t('setup.relay')} hint={t('setup.relayHint')}>
      <select
        value={props.value}
        onChange={(ev: Event) => {
          props.onChange((ev.target as HTMLSelectElement).value);
        }}
      >
        {props.hosts.map(h => (
          <option value={h}>{h}</option>
        ))}
      </select>
    </Field>
  );
}

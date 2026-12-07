/** Core's `DEFAULT_RELAY_CANDIDATES` in `src/autorelay.rs`, used when a new profile names no relay. */
export const RELAY_CANDIDATES = [
  'chat.adminforge.de',
  'chat.me.ke',
  'chat.nuvon.app',
  'chat.privatehill.org',
  'chat.tinydispatch.org',
  'chat.vim.wtf',
  'chatmail.au',
  'chatmail.cc',
  'chatmail.uk',
  'chtml.ca',
  'deltachat.me',
  'e2e.sus.fr',
  'e2ee.wang',
  'mailchat.pl',
  'nchrcht.la10cy.net',
  'nine.testrun.org',
  'sweetfern.net',
  'tarpit.fun',
];

export class NoRelayReachable extends Error {
  constructor() {
    super('no relay reachable');
  }
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Like core's autorelay: probes the hosts in random order and passes each reachable one to `use`
 * in the order the probes answered, until `use` succeeds. The bridge limits connections per IP,
 * so only `concurrency` probes run at a time.
 */
export async function onFirstWorkingRelay<T>(
  hosts: readonly string[],
  probe: (host: string) => Promise<void>,
  use: (host: string) => Promise<T>,
  { concurrency = 4, random = Math.random } = {},
): Promise<T> {
  const queue = shuffled(hosts, random);
  const reachable: string[] = [];
  let pending = queue.length;
  let done = false;
  let wake = () => {};
  let useError: unknown;
  const worker = async () => {
    for (let host = queue.shift(); host !== undefined && !done; host = queue.shift()) {
      try {
        await probe(host);
        reachable.push(host);
      } catch {
        // Unreachable hosts are skipped like in core.
      } finally {
        pending--;
        wake();
      }
    }
  };
  for (let i = 0; i < concurrency; i++) void worker();
  try {
    for (;;) {
      const host = reachable.shift();
      if (host !== undefined) {
        try {
          return await use(host);
        } catch (e) {
          useError = e;
          continue;
        }
      }
      if (pending === 0) throw useError ?? new NoRelayReachable();
      await new Promise<void>(resolve => {
        wake = resolve;
      });
    }
  } finally {
    done = true;
  }
}

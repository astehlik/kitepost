const PARAM = 'transfer=';

/** The link that opens Postmännche at `base` and takes over the profile; the code stays in the fragment. */
export function transferLink(base: string, code: string): string {
  const url = new URL(base);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal(url.hostname))) throw new Error('not https');
  if (!/(\/|\.[^/]*)$/.test(url.pathname)) url.pathname += '/';
  url.search = '';
  url.hash = PARAM + encodeURIComponent(code);
  return url.href;
}

function isLocal(host: string) {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** The transfer code from a transfer link, a URL fragment or the bare code. */
export function parseTransfer(input: string): string | undefined {
  const text = input.trim();
  const i = text.indexOf(PARAM);
  let code = text;
  if (i >= 0 && /[#&]$/.test(text.slice(0, i) || '#')) {
    try {
      code = decodeURIComponent(text.slice(i + PARAM.length).split('&')[0]);
    } catch {
      return undefined;
    }
  }
  return /^DCBACKUP\d+:/i.test(code) ? code : undefined;
}

/** The URL of the iroh relay a transfer code connects to. */
export function transferRelayUrl(code: string): URL | undefined {
  try {
    const json = JSON.parse(code.slice(code.indexOf('{')));
    return typeof json.relay_url === 'string' ? new URL(json.relay_url) : undefined;
  } catch {
    return undefined;
  }
}

/** The host of the iroh relay a transfer code connects to, with the port like the CSP. */
export const transferRelayHost = (code: string) => transferRelayUrl(code)?.host;

/** The Postmännche instance a link was built for, normalized for comparison. */
export function instanceOf(base: string): string | undefined {
  try {
    const url = new URL(base);
    return url.origin + url.pathname.replace(/\/?$/, '/');
  } catch {
    return undefined;
  }
}

const root = document.getElementById('admin');

// The server renders the page in the request's language.
const MESSAGES = {
  en: {
    wrongToken: 'Wrong admin token',
    failed: 'Request failed ({status})',
    token: 'Admin token',
    title: 'Invites',
    signIn: 'Sign in',
    notePlaceholder: 'For whom? (shown on the invite page)',
    note: 'Note',
    days: 'Valid for days (0 = no expiry)',
    uses: 'Number of accounts',
    create: 'Create invite link',
    created: 'New invite link (shown only once):',
    copyLink: 'Copy link',
    copyMessage: 'Copy message',
    copied: 'Copied ✓',
    copyFailed: 'Selected, copy it with Ctrl+C',
    message: 'Message for the invited person',
    messageLang: 'Language of the message',
    revoke: 'Revoke',
    status: 'Status',
    accounts: 'Accounts',
    valid: 'Valid',
    signOut: 'Sign out',
    never: 'never',
    revoked: 'revoked',
    open: 'open · {n} left',
    expired: 'expired',
    used: 'used',
    delete: 'Delete',
    deleted: 'deleted {date}',
    confirmDelete: 'Delete {addr} and all its messages on the server? This cannot be undone.',
    choose: 'Select…',
    chooseLabel: 'Select invites',
    chooseAll: 'All',
    chooseOpen: 'Open',
    chooseUsed: 'Used',
    chooseRevoked: 'Revoked',
    chooseExpired: 'Expired',
    chooseNone: 'None',
    selected: '{n} selected',
    select: 'Select',
    revokeSelected: 'Revoke selection',
    deleteSelected: 'Delete selection',
    confirmRevokeSelected: 'Revoke {n} invites? They cannot be used afterwards.',
    confirmDeleteSelected:
      'Delete {n} invites and their {m} accounts with all messages on the server? This cannot be undone.',
  },
  de: {
    wrongToken: 'Falsches Admin-Token',
    failed: 'Anfrage fehlgeschlagen ({status})',
    token: 'Admin-Token',
    title: 'Einladungen',
    signIn: 'Anmelden',
    notePlaceholder: 'Für wen? (steht auf der Einladungsseite)',
    note: 'Notiz',
    days: 'Gültig für Tage (0 = unbegrenzt)',
    uses: 'Anzahl Konten',
    create: 'Einladungslink erstellen',
    created: 'Neuer Einladungslink (wird nur einmal angezeigt):',
    copyLink: 'Link kopieren',
    copyMessage: 'Nachricht kopieren',
    copied: 'Kopiert ✓',
    copyFailed: 'Markiert, mit Strg+C kopieren',
    message: 'Nachricht für die eingeladene Person',
    messageLang: 'Sprache der Nachricht',
    revoke: 'Widerrufen',
    status: 'Status',
    accounts: 'Konten',
    valid: 'Gültig',
    signOut: 'Abmelden',
    never: 'nie',
    revoked: 'widerrufen',
    open: 'offen · noch {n}',
    expired: 'abgelaufen',
    used: 'benutzt',
    delete: 'Löschen',
    deleted: 'gelöscht am {date}',
    confirmDelete: '{addr} und alle Nachrichten auf dem Server löschen? Das lässt sich nicht rückgängig machen.',
    choose: 'Auswählen …',
    chooseLabel: 'Einladungen auswählen',
    chooseAll: 'Alle',
    chooseOpen: 'Offene',
    chooseUsed: 'Benutzte',
    chooseRevoked: 'Widerrufene',
    chooseExpired: 'Abgelaufene',
    chooseNone: 'Keine',
    selected: '{n} ausgewählt',
    select: 'Auswählen',
    revokeSelected: 'Auswahl widerrufen',
    deleteSelected: 'Auswahl löschen',
    confirmRevokeSelected: '{n} Einladungen widerrufen? Sie lassen sich danach nicht mehr benutzen.',
    confirmDeleteSelected:
      '{n} Einladungen und ihre {m} Konten mit allen Nachrichten auf dem Server löschen? Das lässt sich nicht rückgängig machen.',
  },
};
const lang = document.documentElement.lang in MESSAGES ? document.documentElement.lang : 'en';
const T = (key, params = {}) =>
  MESSAGES[lang][key].replace(/\{(\w+)\}/g, (m, n) => (n in params ? String(params[n]) : m));
let token = sessionStorage.getItem('invite-admin-token') ?? '';
/** Per language: its name and the invite message with {link} still to fill in. */
const inviteMessages = JSON.parse(root.dataset.messages);

/** Disables `button` while `job` runs and shows a failure in `errorBox`. */
async function whileBusy(button, job, errorBox) {
  if (button.disabled) return;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  if (errorBox) errorBox.hidden = true;
  try {
    await job();
  } catch (e) {
    if (!token) return login(e.message);
    errorBox.textContent = e.message;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

async function copyText(button, text, select) {
  button.label ??= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = T('copied');
  } catch {
    // The clipboard API needs a secure context and permission; fall back to a selection.
    select();
    button.textContent = T('copyFailed');
  }
  clearTimeout(button.reset);
  button.reset = setTimeout(() => {
    button.textContent = button.label;
  }, 2500);
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    sessionStorage.removeItem('invite-admin-token');
    token = '';
    throw new Error(T('wrongToken'));
  }
  if (!res.ok) throw new Error(T('failed', { status: res.status }));
  return res.json();
}

// Long addresses may only wrap before the @.
const addrParts = addr => {
  const i = addr.lastIndexOf('@');
  return i > 0 ? [addr.slice(0, i), h('wbr'), addr.slice(i)] : [addr];
};
const fmt = ts => (ts ? new Date(ts).toLocaleDateString(lang, { dateStyle: 'medium' }) : T('never'));

/** The text to send with the link: install Delta Chat first, then open the link on the phone. */
function messageBox(link, uses) {
  const select = h(
    'select',
    { 'aria-label': T('messageLang') },
    ...Object.entries(inviteMessages).map(([code, m]) => h('option', { value: code, selected: code === lang }, m.name)),
  );
  const text = h('textarea', { rows: '11', 'aria-label': T('message') });
  const fill = () => {
    const m = inviteMessages[select.value];
    const closing = uses > 1 ? m.many.replace('{n}', String(uses)) : m.one;
    text.value = m.text.replace('{link}', `${link}?lang=${select.value}`).replace('{closing}', closing);
  };
  select.addEventListener('change', fill);
  fill();
  return h(
    'div',
    { class: 'message' },
    h('div', { class: 'linkrow' }, h('strong', {}, T('message')), select),
    text,
    h(
      'div',
      { class: 'actions' },
      h('button', { onclick: e => copyText(e.currentTarget, text.value, () => text.select()) }, T('copyMessage')),
    ),
  );
}

/** Shows "Sign out" beside the language select while signed in. */
function showSignOut(signedIn) {
  const tools = document.querySelector('.card-tools');
  tools.querySelector('.sign-out')?.remove();
  if (signedIn) {
    tools.prepend(
      h(
        'button',
        {
          class: 'compact sign-out',
          onclick: () => {
            sessionStorage.removeItem('invite-admin-token');
            token = '';
            login();
          },
        },
        T('signOut'),
      ),
    );
  }
}

function login(error) {
  showSignOut(false);
  const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: T('token') });
  const submit = h('button', { class: 'primary', type: 'submit' }, T('signIn'));
  const children = [
    h('h1', {}, T('title')),
    h(
      'form',
      {
        class: 'signin',
        onsubmit: e => {
          e.preventDefault();
          token = input.value;
          sessionStorage.setItem('invite-admin-token', token);
          void whileBusy(submit, render);
        },
      },
      input,
      h('div', { class: 'actions' }, submit),
    ),
  ];
  if (error) children.push(h('p', { class: 'error' }, error));
  root.replaceChildren(...children);
  input.focus();
}

async function render(created) {
  let list;
  try {
    list = await api('GET', 'api/invites');
  } catch (e) {
    return login(e.message);
  }
  showSignOut(true);
  const note = h('input', { name: 'note', maxlength: '200', placeholder: T('notePlaceholder') });
  const days = h('input', { name: 'days', type: 'number', min: '0', max: '365', value: '7' });
  const uses = h('input', { name: 'uses', type: 'number', min: '1', max: '100', value: '1' });
  const error = h('p', { class: 'error', hidden: true });
  const submit = h('button', { class: 'primary', type: 'submit' }, T('create'));
  const form = h(
    'form',
    {
      class: 'grid',
      onsubmit: e => {
        e.preventDefault();
        void whileBusy(
          submit,
          async () => {
            const inv = await api('POST', 'api/invites', {
              note: note.value,
              expiresDays: Number(days.value),
              uses: Number(uses.value),
            });
            await render({ link: new URL(inv.token, location.href).href, uses: inv.usesLeft });
          },
          error,
        );
      },
    },
    h('label', { class: 'wide' }, h('span', {}, T('note')), note),
    h('label', {}, h('span', {}, T('days')), days),
    h('label', {}, h('span', {}, T('uses')), uses),
    h('div', { class: 'wide actions' }, submit),
  );

  const box = created
    ? h(
        'div',
        { class: 'created' },
        h('strong', {}, T('created')),
        h(
          'div',
          { class: 'linkrow' },
          h('code', { id: 'link' }, created.link),
          h(
            'button',
            {
              onclick: e =>
                copyText(e.currentTarget, created.link, () =>
                  getSelection().selectAllChildren(document.getElementById('link')),
                ),
            },
            T('copyLink'),
          ),
        ),
        messageBox(created.link, created.uses),
      )
    : null;

  const account = r =>
    h(
      'div',
      { class: 'account' },
      r.deleted
        ? h('del', { title: T('deleted', { date: fmt(r.deleted) }) }, ...addrParts(r.addr))
        : h('span', {}, ...addrParts(r.addr)),
      r.deleted
        ? null
        : h(
            'button',
            {
              class: 'compact',
              onclick: e => {
                if (!confirm(T('confirmDelete', { addr: r.addr }))) return;
                void whileBusy(
                  e.currentTarget,
                  async () => {
                    await api('DELETE', `api/accounts/${encodeURIComponent(r.addr)}`);
                    await render();
                  },
                  error,
                );
              },
            },
            T('delete'),
          ),
    );

  const state = inv => (inv.revoked ? 'revoked' : inv.active ? 'open' : inv.usesLeft ? 'expired' : 'used');
  const selected = new Set();
  const boxes = new Map();
  const count = h('span', { class: 'muted' });
  const choose = h(
    'select',
    { 'aria-label': T('chooseLabel') },
    ...['', 'all', 'open', 'used', 'revoked', 'expired', 'none'].map(v =>
      h('option', { value: v }, T(v ? `choose${v[0].toUpperCase()}${v.slice(1)}` : 'choose')),
    ),
  );
  const chosen = () => list.filter(inv => selected.has(inv.id));
  const revokeSelected = h(
    'button',
    {
      class: 'compact',
      onclick: e => {
        const open = chosen().filter(inv => inv.active);
        if (!confirm(T('confirmRevokeSelected', { n: open.length }))) return;
        void whileBusy(
          e.currentTarget,
          async () => {
            await api('POST', 'api/invites/revoke', { ids: open.map(inv => inv.id) });
            await render();
          },
          error,
        );
      },
    },
    T('revokeSelected'),
  );
  const deleteSelected = h(
    'button',
    {
      class: 'compact danger',
      onclick: e => {
        const invs = chosen();
        const accounts = invs.reduce((n, inv) => n + inv.redeemed.filter(r => !r.deleted).length, 0);
        if (!confirm(T('confirmDeleteSelected', { n: invs.length, m: accounts }))) return;
        void whileBusy(
          e.currentTarget,
          async () => {
            await api('POST', 'api/invites/delete', { ids: invs.map(inv => inv.id) });
            await render();
          },
          error,
        );
      },
    },
    T('deleteSelected'),
  );
  const update = () => {
    count.textContent = T('selected', { n: selected.size });
    revokeSelected.disabled = !chosen().some(inv => inv.active);
    deleteSelected.disabled = !selected.size;
  };
  const toggle = (id, on) => {
    boxes.get(id).checked = on;
    if (on) selected.add(id);
    else selected.delete(id);
  };
  choose.addEventListener('change', () => {
    for (const inv of list) toggle(inv.id, choose.value === 'all' || state(inv) === choose.value);
    update();
  });
  for (const inv of list) {
    boxes.set(
      inv.id,
      h('input', {
        type: 'checkbox',
        'aria-label': `${T('select')}: ${inv.note || inv.id}`,
        onchange: e => {
          toggle(inv.id, e.currentTarget.checked);
          choose.value = '';
          update();
        },
      }),
    );
  }
  update();
  const bulk = h(
    'div',
    { class: 'bulk' },
    choose,
    count,
    h('span', { class: 'bulk-actions' }, revokeSelected, deleteSelected),
  );

  const rows = list.map(inv =>
    h(
      'tr',
      {},
      h('td', { class: 'pick' }, boxes.get(inv.id)),
      h('td', {}, inv.note || h('span', { class: 'muted' }, '—')),
      h('td', { class: 'status' }, T(state(inv), { n: inv.usesLeft })),
      h('td', { class: 'accounts' }, ...inv.redeemed.map(account)),
      h('td', { class: 'muted dates' }, h('span', {}, `${fmt(inv.created)} –`), ' ', h('span', {}, fmt(inv.expires))),
      h(
        'td',
        { class: 'action' },
        inv.active
          ? h(
              'button',
              {
                class: 'compact',
                onclick: e =>
                  whileBusy(
                    e.currentTarget,
                    async () => {
                      await api('DELETE', `api/invites/${inv.id}`);
                      await render();
                    },
                    error,
                  ),
              },
              T('revoke'),
            )
          : null,
      ),
    ),
  );

  root.replaceChildren(
    h('h1', {}, T('title')),
    form,
    error,
    ...(box ? [box] : []),
    bulk,
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h('tr', {}, ...['', T('note'), T('status'), T('accounts'), T('valid'), ''].map(t => h('th', {}, t))),
      ),
      h('tbody', {}, ...rows),
    ),
  );
}

if (token) void render();
else login();

// Same choice as the landing page and the web app: ?lang=, then the shared cookie, then Accept-Language.

const COOKIE = 'postmaennche_lang';

const en = {
  langName: 'English',
  language: 'Language',
  invalidTitle: 'Invite not valid',
  invalidHeading: 'This invite is no longer valid',
  invalidText: 'It may have been used already or expired. Ask the person who sent it for a new one.',
  inviteTitle: 'Invitation to {site}',
  inviteHeading: "You're invited to {site}",
  inviteText:
    'Accept to get your own chat address, no phone number needed. Use it with the Delta Chat app on your phone or computer, or right here in the browser.',
  inviteButton: 'Create my address',
  inviteClosingOne: "The link works only once, so please don't pass it on.",
  inviteClosingMany: 'Up to {n} people can get an address with this link.',
  inviteOnce: 'The link works only once. Nothing is created until you press the button.',
  inviteNothingYet: 'Nothing is created until you press the button.',
  inviteInstallHint: 'Delta Chat not on this phone yet? Then <a {link}>install it</a> first and open this link again.',
  inviteIntro: "I'm inviting you to Delta Chat, a free and secure chat app.",
  inviteIntroSite: "I'm inviting you to {site}, where we chat with Delta Chat, a free and secure chat app.",
  inviteMessage:
    '{intro} This link gets you your own address for it, no phone number needed.\n\nOn your phone:\n1. Install Delta Chat: {install}\n2. Then open this link, tap “{create}” and then “{open}”:\n{link}\n\nOn a computer you can also open the link in the browser and chat right there.\n\n{closing}',
  readyTitle: 'Your address is ready',
  readyAddress: 'Your address: <strong>{addr}</strong>',
  readyWebHeading: 'Use Delta Chat in the browser',
  readyWebText:
    'You chat right in the browser. Afterwards it shows you how to set up Delta Chat on your phone with the same address.',
  readyWebButton: 'Open in the browser',
  readyWarn: "The link of this page contains your password, so don't share it.",
  readyPhoneOnlyHeading: 'Only use Delta Chat on the phone',
  readyThisPhoneHeading: 'Use Delta Chat on this phone',
  readyThisInstallHint: 'Delta Chat not installed yet? <a {link}>Install it</a> and come back to this page.',
  readyThisPhoneCard: 'Delta Chat opens and sets up your new address.',
  readyInstalledHint: 'Already installed? Then go on with <em>Installed</em>.',
  readyChoose: 'How do you want to chat?',
  readyWebCard: 'Chat in this browser. You can add Delta Chat on your phone afterwards.',
  readyPhoneCard: 'Install the app and log in with your new address.',
  saveCard: 'Keep the link and set up your first device later.',
  stepOf: 'Step {n} of {total}: {title}',
  back: 'Back',
  installed: 'Installed',
  readyThisAppHeading: 'Set up your address in Delta Chat',
  readyThisAppText: 'Tap the button: Delta Chat opens and sets up your address.',
  readyInstallHeading: 'Install Delta Chat on your phone',
  readyInstallText: "Scan this code with your phone's camera to open the download page.",
  readyInstallQrAlt: 'QR code for the download page',
  readyInstallButton: 'Download page',
  readyAppHeading: 'Log in on your phone',
  readyAppText:
    'Open Delta Chat on your phone, tap <em>I already have a profile</em> → <em>Add as second device</em> and scan this code. The code contains your password, so show it to no one.',
  readyQrAlt: 'Login QR code',
  readyAppOnce:
    'For your first device only: set up further devices from this one later, otherwise they cannot read your messages.',
  saveHeading: 'Save for later',
  saveText:
    'With this link you can set up your first device later: for up to 30 days, until a device has logged in. Keep it like a password.',
  saveQrAlt: 'QR code of the setup link',
  saveLinkLabel: 'Setup link',
  saveTextMobile: 'Save it with <em>Share</em> in your notes or your password manager, for example.',
  saveShare: 'Share',
  saveCopy: 'Copy',
  saveCopied: 'Copied',
  savePrint: 'Print',
  setupLoading: 'Opening the setup link …',
  setupFailed: 'This link is incomplete. Open it exactly as it was saved, including the part after “#”.',
  setupUsedHeading: 'This address is already set up',
  setupUsedText:
    'A device already uses <strong>{addr}</strong>. Set up further devices from there, not with this link: from the browser with <em>Settings</em> → <em>Set up phone</em>, from Delta Chat with a backup (<em>Settings</em> → <em>Chats and media</em> → <em>Export backup</em>) that you open in the browser under <em>I already use Delta Chat</em> → <em>Import backup</em>.',
  setupGoneHeading: 'This setup link is no longer valid',
  setupGoneText: 'Setup links work for 30 days at most. Ask the person who invited you for a new invite.',
  readyAppButton: 'Open in Delta Chat',
  readyPhoneOnlyLater:
    "To use Delta Chat in the browser later as well, export a backup in Delta Chat under <em>Settings</em> → <em>Chats and media</em> → <em>Export backup</em> and choose <em>I already use Delta Chat</em> → <em>Import backup</em> in the browser. Do not log in there with your address and password: then the browser and the phone could not read each other's messages.",
  handoffTitle: 'Your profile for Delta Chat',
  handoffText:
    'Set up Delta Chat on this phone with <strong>{addr}</strong>. It gets the same keys and chats as in the browser.',
  handoffSaveHeading: 'Save your profile',
  handoffLoading: 'Decrypting…',
  handoffSave: 'Save profile file',
  handoffSaveHint: 'If nothing is saved, open this page in your regular browser instead of a QR scanner app.',
  handoffRestoreHeading: 'Restore it in Delta Chat',
  handoffRestoreText:
    'Open Delta Chat, tap <em>I already have a profile</em> → <em>Restore from backup</em> and choose the saved file, usually in <em>Downloads</em>.',
  handoffWarn: 'Anyone with the file can read your messages. Delete it once Delta Chat has restored it.',
  handoffGoneHeading: 'This code has expired',
  handoffGone:
    'It can be used only once and only for 15 minutes. Show a new code in the browser under <em>Settings</em> → <em>Set up phone</em>.',
  handoffFailed: 'The profile could not be decrypted. Scan the code again or show a new one in the browser.',
  errorTitle: 'Error',
  errorHeading: 'Something went wrong',
  errorText: 'Please try again later.',
  notFound: 'Not found',
  adminTitle: 'Invites',
};

const de = {
  langName: 'Deutsch',
  language: 'Sprache',
  invalidTitle: 'Einladung ungültig',
  invalidHeading: 'Diese Einladung ist nicht mehr gültig',
  invalidText:
    'Vielleicht wurde sie schon benutzt oder ist abgelaufen. Bitte die Person, die sie dir geschickt hat, um eine neue.',
  inviteTitle: 'Einladung zu {site}',
  inviteHeading: 'Du bist zu {site} eingeladen',
  inviteText:
    'Nimm die Einladung an, um deine eigene Chat-Adresse zu bekommen, ganz ohne Telefonnummer. Du kannst sie mit der Delta-Chat-App auf Handy oder Computer nutzen oder direkt hier im Browser.',
  inviteButton: 'Meine Adresse erstellen',
  inviteClosingOne: 'Der Link funktioniert nur einmal, gib ihn also bitte nicht weiter.',
  inviteClosingMany: 'Mit diesem Link können sich bis zu {n} Personen eine Adresse erstellen.',
  inviteOnce: 'Der Link funktioniert nur einmal. Es wird erst etwas angelegt, wenn du auf den Knopf drückst.',
  inviteNothingYet: 'Es wird erst etwas angelegt, wenn du auf den Knopf drückst.',
  inviteInstallHint:
    'Fehlt Delta Chat noch auf diesem Handy? Dann <a {link}>installiere es</a> zuerst und öffne diesen Link danach noch einmal.',
  inviteIntro: 'Ich lade dich zu Delta Chat ein, einer kostenlosen, sicheren Chat-App.',
  inviteIntroSite:
    'Ich lade dich zu {site} ein. Dort schreiben wir mit Delta Chat, einer kostenlosen, sicheren Chat-App.',
  inviteMessage:
    '{intro} Über diesen Link bekommst du deine eigene Adresse dafür, ganz ohne Telefonnummer.\n\nAuf dem Handy:\n1. Installiere Delta Chat: {install}\n2. Öffne dann diesen Link, tippe auf „{create}“ und danach auf „{open}“:\n{link}\n\nAm Computer kannst du den Link auch im Browser öffnen und direkt dort chatten.\n\n{closing}',
  readyTitle: 'Deine Adresse ist fertig',
  readyAddress: 'Deine Adresse: <strong>{addr}</strong>',
  readyWebHeading: 'Delta Chat im Browser nutzen',
  readyWebText:
    'Du chattest direkt im Browser. Danach zeigt er dir, wie du auch Delta Chat auf dem Handy mit derselben Adresse einrichtest.',
  readyWebButton: 'Im Browser öffnen',
  readyWarn: 'Der Link dieser Seite enthält dein Passwort, teile ihn also nicht.',
  readyPhoneOnlyHeading: 'Delta Chat nur auf dem Handy nutzen',
  readyThisPhoneHeading: 'Delta Chat auf diesem Handy nutzen',
  readyThisInstallHint:
    'Delta Chat noch nicht installiert? <a {link}>Installiere es</a> und komm danach auf diese Seite zurück.',
  readyThisPhoneCard: 'Delta Chat öffnet sich und richtet deine neue Adresse ein.',
  readyInstalledHint: 'Schon installiert? Dann weiter mit <em>Installiert</em>.',
  readyChoose: 'Wie möchtest du chatten?',
  readyWebCard: 'Chatte in diesem Browser. Delta Chat auf dem Handy kannst du danach dazunehmen.',
  readyPhoneCard: 'Installiere die App und melde dich mit deiner neuen Adresse an.',
  saveCard: 'Bewahre den Link auf und richte dein erstes Gerät später ein.',
  stepOf: 'Schritt {n} von {total}: {title}',
  back: 'Zurück',
  installed: 'Installiert',
  readyThisAppHeading: 'Adresse in Delta Chat einrichten',
  readyThisAppText: 'Tippe auf den Knopf: Delta Chat öffnet sich und richtet deine Adresse ein.',
  readyInstallHeading: 'Delta Chat auf dem Handy installieren',
  readyInstallText: 'Scanne diesen Code mit der Kamera deines Handys, um die Download-Seite zu öffnen.',
  readyInstallQrAlt: 'QR-Code für die Download-Seite',
  readyInstallButton: 'Download-Seite',
  readyAppHeading: 'Auf dem Handy anmelden',
  readyAppText:
    'Öffne Delta Chat auf dem Handy, tippe auf <em>Ich habe bereits ein Profil</em> → <em>Als Zweitgerät hinzufügen</em> und scanne diesen Code. Der Code enthält dein Passwort, zeige ihn also niemandem.',
  readyQrAlt: 'QR-Code zum Anmelden',
  readyAppOnce:
    'Nur für dein erstes Gerät: Weitere Geräte richtest du später von diesem aus ein, sonst können sie deine Nachrichten nicht lesen.',
  saveHeading: 'Für später speichern',
  saveText:
    'Mit diesem Link richtest du dein erstes Gerät später ein: höchstens 30 Tage lang und nur, bis sich ein Gerät angemeldet hat. Bewahre ihn auf wie ein Passwort.',
  saveQrAlt: 'QR-Code des Einrichtungslinks',
  saveLinkLabel: 'Einrichtungslink',
  saveTextMobile: 'Speichere ihn zum Beispiel über <em>Teilen</em> in deinen Notizen oder deinem Passwort-Manager.',
  saveShare: 'Teilen',
  saveCopy: 'Kopieren',
  saveCopied: 'Kopiert',
  savePrint: 'Drucken',
  setupLoading: 'Einrichtungslink wird geöffnet …',
  setupFailed:
    'Dieser Link ist unvollständig. Öffne ihn genau so, wie er gespeichert wurde, auch mit dem Teil nach „#“.',
  setupUsedHeading: 'Diese Adresse ist schon eingerichtet',
  setupUsedText:
    'Ein Gerät nutzt <strong>{addr}</strong> schon. Weitere Geräte richtest du von dort aus ein, nicht mit diesem Link: aus dem Browser mit <em>Einstellungen</em> → <em>Handy einrichten</em>, aus Delta Chat mit einem Backup (<em>Einstellungen</em> → <em>Chats und Medien</em> → <em>Backup exportieren</em>), das du im Browser unter <em>Ich nutze Delta Chat schon</em> → <em>Backup importieren</em> öffnest.',
  setupGoneHeading: 'Dieser Einrichtungslink gilt nicht mehr',
  setupGoneText:
    'Einrichtungslinks gelten höchstens 30 Tage. Bitte die Person, die dich eingeladen hat, um eine neue Einladung.',
  readyAppButton: 'In Delta Chat öffnen',
  readyPhoneOnlyLater:
    'Um später auch Delta Chat im Browser zu nutzen, exportiere in Delta Chat unter <em>Einstellungen</em> → <em>Chats und Medien</em> → <em>Backup exportieren</em> ein Backup und wähle im Browser <em>Ich nutze Delta Chat schon</em> → <em>Backup importieren</em>. Melde dich dort nicht mit Adresse und Passwort an: Sonst könnten Browser und Handy die Nachrichten des anderen nicht lesen.',
  handoffTitle: 'Dein Profil für Delta Chat',
  handoffText:
    'Richte Delta Chat auf diesem Handy mit <strong>{addr}</strong> ein. Es bekommt dieselben Schlüssel und Chats wie im Browser.',
  handoffSaveHeading: 'Profil speichern',
  handoffLoading: 'Wird entschlüsselt …',
  handoffSave: 'Profildatei speichern',
  handoffSaveHint:
    'Wird nichts gespeichert, öffne diese Seite in deinem normalen Browser statt in einer QR-Scanner-App.',
  handoffRestoreHeading: 'In Delta Chat wiederherstellen',
  handoffRestoreText:
    'Öffne Delta Chat, tippe auf <em>Ich habe bereits ein Profil</em> → <em>Aus Backup wiederherstellen</em> und wähle die gespeicherte Datei, meist unter <em>Downloads</em>.',
  handoffWarn:
    'Mit der Datei kann jeder deine Nachrichten lesen. Lösche sie, sobald Delta Chat sie wiederhergestellt hat.',
  handoffGoneHeading: 'Dieser Code ist abgelaufen',
  handoffGone:
    'Er funktioniert nur einmal und nur 15 Minuten lang. Zeige im Browser unter <em>Einstellungen</em> → <em>Handy einrichten</em> einen neuen Code an.',
  handoffFailed:
    'Das Profil ließ sich nicht entschlüsseln. Scanne den Code noch einmal oder zeige im Browser einen neuen an.',
  errorTitle: 'Fehler',
  errorHeading: 'Da ist etwas schiefgegangen',
  errorText: 'Bitte versuche es später noch einmal.',
  notFound: 'Nicht gefunden',
  adminTitle: 'Einladungen',
};

export const LANGUAGES = { en, de };

/** Returns the language for a request and, if it was chosen via ?lang=, the cookie to store it. */
export function requestLanguage(req, url) {
  const arg = url.searchParams.get('lang');
  if (Object.hasOwn(LANGUAGES, arg ?? '')) {
    return { lang: arg, setCookie: `${COOKIE}=${arg}; Path=/; Max-Age=31536000; SameSite=Lax` };
  }
  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\w+)`).exec(req.headers.cookie ?? '')?.[1];
  if (Object.hasOwn(LANGUAGES, cookie ?? '')) return { lang: cookie };
  for (const part of (req.headers['accept-language'] ?? '').split(',')) {
    const base = part.trim().split(/[-;]/)[0].toLowerCase();
    if (Object.hasOwn(LANGUAGES, base)) return { lang: base };
  }
  return { lang: 'en' };
}

/** Translator for `lang`; values in `params` must already be HTML-escaped. */
export function translator(lang) {
  const messages = LANGUAGES[lang] ?? en;
  return (key, params = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
}

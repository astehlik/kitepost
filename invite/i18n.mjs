// Same choice as the landing page and the web app: ?lang=, then the shared cookie, then Accept-Language.

const COOKIE = 'kitepost_lang';

const en = {
  langName: 'English',
  language: 'Language',
  invalidTitle: 'Invite not valid',
  invalidHeading: 'This invite is no longer valid',
  invalidText: 'It may have been used already or expired. Ask the person who sent it for a new one.',
  inviteTitle: 'Invitation to {site}',
  inviteHeading: "You're invited to {site}",
  inviteText: 'Accept to get a new chat address on <strong>{domain}</strong>. Use it with the Delta Chat app on your phone or computer, or right here in the browser.',
  inviteButton: 'Create my address',
  inviteOnce: 'The link works only once. Nothing is created until you press the button.',
  inviteInstallFirst: 'To use Delta Chat on this phone, install it first and then open this link again.',
  inviteMessage: "I'm inviting you to {site}, a chat service for Delta Chat.\n\nOn your phone:\n1. Install Delta Chat: {install}\n2. Then open this link and tap “{create}”, then “{open}”: {link}\n\nOn a computer you can also open the link in the browser and chat right there.",
  readyTitle: 'Your address is ready',
  readyAddress: 'Your address: <strong>{addr}</strong>',
  readyWebHeading: 'Use Kitepost in the browser',
  readyWebText: 'Continue in the browser. Kitepost creates your keys there and then shows a code that sets up Delta Chat on your phone with the same profile.',
  readyWebButton: 'Continue in the browser',
  readyWarn: "The link of this page contains your password, so don't share it.",
  readyPhoneOnlyHeading: 'Only use Delta Chat on the phone',
  readyThisPhoneHeading: 'Use Delta Chat on this phone',
  readyThisInstallText: 'Skip this if Delta Chat is already installed. After installing, come back to this page.',
  readyThisAppHeading: 'Set up your address in Delta Chat',
  readyThisAppText: 'Tap the button: Delta Chat opens and sets up your address.',
  readyInstallHeading: 'Install Delta Chat on your phone',
  readyInstallText: "Scan this code with your phone's camera to open the download page.",
  readyInstallQrAlt: 'QR code for the download page',
  readyInstallButton: 'Download page',
  readyAppHeading: 'Log in on your phone',
  readyAppText: 'Open Delta Chat, tap <em>I already have a profile</em> → <em>Add as second device</em> and scan this code. If you are reading this on your phone, tap the button instead. The code contains your password, so don\'t share it.',
  readyQrAlt: 'Login QR code',
  readyAppOnce: 'For one device only: further devices take the profile from this one, otherwise they get their own key.',
  saveHeading: 'Save for later',
  saveText: 'This page stays available under its link until a device has logged in, for 30 days at most. Keep the link to set up your first device later, and treat it like a password.',
  saveQrAlt: 'QR code of the setup link',
  saveLinkLabel: 'Setup link',
  saveCopy: 'Copy',
  saveCopied: 'Copied',
  savePrint: 'Print',
  setupLoading: 'Opening the setup link …',
  setupFailed: 'This link is incomplete. Open it exactly as it was saved, including the part after “#”.',
  setupUsedHeading: 'This address is already set up',
  setupUsedText: 'A device has logged in with <strong>{addr}</strong>. Further devices take the profile over from it instead of logging in again, otherwise they would get their own key: from Kitepost with <em>Settings</em> → <em>Set up phone</em>, from Delta Chat with a backup under <em>Settings</em> → <em>Chats and media</em> → <em>Export backup</em>, which Kitepost imports under <em>I already use Delta Chat</em> → <em>Import backup file</em>.',
  setupGoneHeading: 'This setup link is no longer valid',
  setupGoneText: 'Setup links work for 30 days at most. Ask the person who invited you for a new invite.',
  readyAppButton: 'Open in Delta Chat',
  readyPhoneOnlyLater: 'To use Kitepost later as well, export a backup in Delta Chat under <em>Settings</em> → <em>Chats and media</em> → <em>Export backup</em> and choose <em>I already use Delta Chat</em> → <em>Import backup file</em> in Kitepost. Logging in to Kitepost with this code instead would give it a different key.',
  handoffTitle: 'Your profile for Delta Chat',
  handoffText: 'Set up Delta Chat on this phone with <strong>{addr}</strong>. It gets the same keys and chats as Kitepost in the browser.',
  handoffSaveHeading: 'Save your profile',
  handoffLoading: 'Decrypting…',
  handoffSave: 'Save profile file',
  handoffSaveHint: 'If nothing is saved, open this page in your regular browser instead of a QR scanner app.',
  handoffRestoreHeading: 'Restore it in Delta Chat',
  handoffRestoreText: 'Open Delta Chat, tap <em>I already have a profile</em> → <em>Restore from backup</em> and choose the saved file, usually in <em>Downloads</em>.',
  handoffWarn: 'The file contains your private key. Delete it once Delta Chat has restored it.',
  handoffGoneHeading: 'This code has expired',
  handoffGone: 'It can be used only once and only for 15 minutes. Show a new code in Kitepost under <em>Settings</em> → <em>Set up phone</em>.',
  handoffFailed: 'The profile could not be decrypted. Scan the code again or show a new one in Kitepost.',
  installTitle: 'Install Delta Chat',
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
  invalidText: 'Vielleicht wurde sie schon benutzt oder ist abgelaufen. Bitte die Person, die sie dir geschickt hat, um eine neue.',
  inviteTitle: 'Einladung zu {site}',
  inviteHeading: 'Du bist zu {site} eingeladen',
  inviteText: 'Nimm die Einladung an, um eine neue Chat-Adresse auf <strong>{domain}</strong> zu bekommen. Du kannst sie mit der Delta-Chat-App auf Handy oder Computer nutzen oder direkt hier im Browser.',
  inviteButton: 'Meine Adresse erstellen',
  inviteOnce: 'Der Link funktioniert nur einmal. Es wird erst etwas angelegt, wenn du auf den Knopf drückst.',
  inviteInstallFirst: 'Um Delta Chat auf diesem Handy zu nutzen, installiere es zuerst und öffne dann diesen Link noch einmal.',
  inviteMessage: 'Ich lade dich zu {site} ein, einem Chat-Dienst für Delta Chat.\n\nAuf dem Handy:\n1. Installiere Delta Chat: {install}\n2. Öffne danach diesen Link und tippe auf „{create}“ und dann auf „{open}“: {link}\n\nAm Computer kannst du den Link auch im Browser öffnen und direkt dort chatten.',
  readyTitle: 'Deine Adresse ist fertig',
  readyAddress: 'Deine Adresse: <strong>{addr}</strong>',
  readyWebHeading: 'Kitepost im Browser nutzen',
  readyWebText: 'Mach im Browser weiter. Kitepost erzeugt dort deine Schlüssel und zeigt dann einen Code, mit dem du Delta Chat auf dem Handy mit demselben Profil einrichtest.',
  readyWebButton: 'Im Browser weitermachen',
  readyWarn: 'Der Link dieser Seite enthält dein Passwort, teile ihn also nicht.',
  readyPhoneOnlyHeading: 'Delta Chat nur auf dem Handy nutzen',
  readyThisPhoneHeading: 'Delta Chat auf diesem Handy nutzen',
  readyThisInstallText: 'Überspring das, wenn Delta Chat schon installiert ist. Komm nach der Installation auf diese Seite zurück.',
  readyThisAppHeading: 'Adresse in Delta Chat einrichten',
  readyThisAppText: 'Tippe auf den Knopf: Delta Chat öffnet sich und richtet deine Adresse ein.',
  readyInstallHeading: 'Delta Chat auf dem Handy installieren',
  readyInstallText: 'Scanne diesen Code mit der Kamera deines Handys, um die Download-Seite zu öffnen.',
  readyInstallQrAlt: 'QR-Code für die Download-Seite',
  readyInstallButton: 'Download-Seite',
  readyAppHeading: 'Auf dem Handy anmelden',
  readyAppText: 'Öffne Delta Chat, tippe auf <em>Ich habe bereits ein Profil</em> → <em>Als Zweitgerät hinzufügen</em> und scanne diesen Code. Liest du das gerade auf dem Handy, tippe stattdessen auf den Knopf. Der Code enthält dein Passwort, teile ihn also nicht.',
  readyQrAlt: 'QR-Code zum Anmelden',
  readyAppOnce: 'Nur für ein Gerät: Weitere Geräte übernehmen das Profil von diesem, sonst bekommen sie einen eigenen Schlüssel.',
  saveHeading: 'Für später speichern',
  saveText: 'Diese Seite bleibt unter ihrem Link erreichbar, bis sich ein Gerät angemeldet hat, höchstens 30 Tage. Bewahre den Link auf, um dein erstes Gerät später einzurichten, und behandle ihn wie ein Passwort.',
  saveQrAlt: 'QR-Code des Einrichtungslinks',
  saveLinkLabel: 'Einrichtungslink',
  saveCopy: 'Kopieren',
  saveCopied: 'Kopiert',
  savePrint: 'Drucken',
  setupLoading: 'Einrichtungslink wird geöffnet …',
  setupFailed: 'Dieser Link ist unvollständig. Öffne ihn genau so, wie er gespeichert wurde, auch mit dem Teil nach „#“.',
  setupUsedHeading: 'Diese Adresse ist schon eingerichtet',
  setupUsedText: 'Ein Gerät hat sich mit <strong>{addr}</strong> angemeldet. Weitere Geräte übernehmen das Profil von dort, statt sich neu anzumelden, sonst bekämen sie einen eigenen Schlüssel: aus Kitepost mit <em>Einstellungen</em> → <em>Handy einrichten</em>, aus Delta Chat mit einem Backup unter <em>Einstellungen</em> → <em>Chats und Medien</em> → <em>Backup exportieren</em>, das Kitepost unter <em>Ich nutze Delta Chat schon</em> → <em>Backup-Datei importieren</em> übernimmt.',
  setupGoneHeading: 'Dieser Einrichtungslink gilt nicht mehr',
  setupGoneText: 'Einrichtungslinks gelten höchstens 30 Tage. Bitte die Person, die dich eingeladen hat, um eine neue Einladung.',
  readyAppButton: 'In Delta Chat öffnen',
  readyPhoneOnlyLater: 'Um später auch Kitepost zu nutzen, exportiere in Delta Chat unter <em>Einstellungen</em> → <em>Chats und Medien</em> → <em>Backup exportieren</em> ein Backup und wähle in Kitepost <em>Ich nutze Delta Chat schon</em> → <em>Backup-Datei importieren</em>. Mit diesem Code bei Kitepost anzumelden, gäbe ihm einen anderen Schlüssel.',
  handoffTitle: 'Dein Profil für Delta Chat',
  handoffText: 'Richte Delta Chat auf diesem Handy mit <strong>{addr}</strong> ein. Es bekommt dieselben Schlüssel und Chats wie Kitepost im Browser.',
  handoffSaveHeading: 'Profil speichern',
  handoffLoading: 'Wird entschlüsselt …',
  handoffSave: 'Profildatei speichern',
  handoffSaveHint: 'Wird nichts gespeichert, öffne diese Seite in deinem normalen Browser statt in einer QR-Scanner-App.',
  handoffRestoreHeading: 'In Delta Chat wiederherstellen',
  handoffRestoreText: 'Öffne Delta Chat, tippe auf <em>Ich habe bereits ein Profil</em> → <em>Aus Backup wiederherstellen</em> und wähle die gespeicherte Datei, meist unter <em>Downloads</em>.',
  handoffWarn: 'Die Datei enthält deinen privaten Schlüssel. Lösche sie, sobald Delta Chat sie wiederhergestellt hat.',
  handoffGoneHeading: 'Dieser Code ist abgelaufen',
  handoffGone: 'Er funktioniert nur einmal und nur 15 Minuten lang. Zeige in Kitepost unter <em>Einstellungen</em> → <em>Handy einrichten</em> einen neuen Code an.',
  handoffFailed: 'Das Profil ließ sich nicht entschlüsseln. Scanne den Code noch einmal oder zeige in Kitepost einen neuen an.',
  installTitle: 'Delta Chat installieren',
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
  return (key, params = {}) => messages[key].replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
}

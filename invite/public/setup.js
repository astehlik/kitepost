// Decrypts the login code with the key from the URL fragment, which never reaches the server.
const box = document.getElementById('setup');
const fromBase64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

try {
  const sealed = fromBase64(box.dataset.sealed);
  const key = await crypto.subtle.importKey('raw', fromBase64(location.hash.slice(1)), 'AES-GCM', false, ['decrypt']);
  const text = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, key, sealed.slice(12)));
  // Links created before the QR codes were sealed with the login code hold only the code.
  const { login, loginQr, linkQr } = text.startsWith('dclogin:') ? { login: text } : JSON.parse(text);
  for (const a of box.querySelectorAll('[data-web]')) a.href = `${box.dataset.appUrl}#login=${encodeURIComponent(login)}`;
  for (const a of box.querySelectorAll('[data-app]')) a.href = login;
  for (const [img, src] of [[box.querySelector('[data-login-qr]'), loginQr], [box.querySelector('[data-link-qr]'), linkQr]]) {
    if (src) img?.setAttribute('src', src);
    else img?.remove();
  }
  box.querySelector('.save input').value = location.href;
  box.querySelector('.status').hidden = true;
  box.querySelector('.ready').hidden = false;
} catch {
  box.querySelector('.status').textContent = box.dataset.failed;
}

const save = box.querySelector('.save');
const copy = save.querySelector('[data-copy]');
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(save.querySelector('input').value);
    copy.textContent = copy.dataset.copied;
  } catch {
    save.querySelector('input').select();
  }
});
save.querySelector('[data-print]').addEventListener('click', () => window.print());

// Reloads the page in the chosen language; the server keeps the choice in a cookie.
for (const select of document.querySelectorAll('.lang-switch select')) {
  select.addEventListener('change', () => select.form.submit());
}

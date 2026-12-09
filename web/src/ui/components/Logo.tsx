/** The mark: a speech bubble wearing the Betzel, the red cap of the Schwälmer Tracht. Coloured by the stylesheet, so it follows the theme. */
export function Logo({ class: cls }: { class?: string }) {
  return (
    <svg class={cls ? `logo ${cls}` : 'logo'} viewBox="0 0 64 64" aria-hidden="true">
      <path class="logo-ribbons" d="M39 15Q47 13 51 7.5M40 17Q49 17 55 13" />
      <path class="logo-cap" d="M22.5 19A9.5 11 0 0 1 41.5 19Z" />
      <path class="logo-seam" d="M25.5 14Q32 11.5 38.5 14" />
      <path
        class="logo-body"
        d="M8 32a12 12 0 0 1 12-12h24a12 12 0 0 1 12 12v10a12 12 0 0 1-12 12H24l-11 8 2-9.5A12 12 0 0 1 8 42z"
      />
      <circle class="logo-face" cx="23.5" cy="30.5" r="3.6" />
      <circle class="logo-face" cx="40.5" cy="30.5" r="3.6" />
      <path class="logo-face logo-mouth" d="M24.5 39.5H39.5L32 45.5Z" />
    </svg>
  );
}

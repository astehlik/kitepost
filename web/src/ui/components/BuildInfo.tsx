import { defineComponent, onMounted, ref } from 'vue';
import { t } from '../../i18n';

interface Build {
  commit: string;
  modified: boolean;
  repository?: string;
  digest: string;
  files: Record<string, string>;
}

/** The commit and digest of the running build from build.json, to compare with the release notes. */
export const BuildInfo = defineComponent({
  setup() {
    const build = ref<Build>();
    const current = ref(true);
    const failed = ref(false);
    onMounted(async () => {
      try {
        const res = await fetch('build.json', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        build.value = (await res.json()) as Build;
        // build.json describes the server's newest build, which this page may not run yet.
        const self = new URL(import.meta.url).href.slice(new URL('.', document.baseURI).href.length);
        current.value = self in build.value.files;
      } catch {
        failed.value = true;
      }
    });
    return () => {
      if (failed.value) return <p>{t('build.unavailable')}</p>;
      const b = build.value;
      if (!b) return null;
      if (!current.value) return <p class="warning callout">{t('build.outdated')}</p>;
      return (
        <div class="build-info">
          <strong>{t('build.commit')}</strong>
          <code>
            {b.commit || t('build.unknown')}
            {b.modified ? ` ${t('build.modified')}` : ''}
          </code>
          <strong>{t('build.digest')}</strong>
          <code>{b.digest}</code>
          <small>{t('build.hint')}</small>
          {b.repository ? (
            <a href={`${b.repository}/releases`} target="_blank" rel="noopener noreferrer">
              {t('build.releases')}
            </a>
          ) : null}
        </div>
      );
    };
  },
});

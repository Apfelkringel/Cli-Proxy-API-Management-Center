import styles from '../PluginResourcePage.module.scss';

/** The frame a plugin's own page runs in. */
export function PluginFrame({ src, title }: { src: string; title: string }) {
  return (
    <iframe
      className={styles.frame}
      src={src}
      title={title}
      referrerPolicy="no-referrer"
      // Without allow-same-origin the plugin page cannot reach the panel's storage,
      // DOM or management key, even when both are served by the same host.
      sandbox="allow-scripts allow-forms"
      allow="clipboard-write"
    />
  );
}

import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import ThemedImage from '@theme/ThemedImage';
import useBaseUrl from '@docusaurus/useBaseUrl';
import type {ReactElement} from 'react';
import styles from './index.module.css';

const entryPoints = [
  {
    eyebrow: 'See it',
    title: 'Tour of the app',
    description: 'Every page with screenshots: Now, Activity, Insights and Car.',
    to: '/docs/overview/features/',
  },
  {
    eyebrow: 'Run it',
    title: 'Install R:The Drive',
    description: 'On your own Docker host, a Synology, or the cloud free tiers.',
    to: '/docs/getting-started/',
  },
  {
    eyebrow: 'Connect it',
    title: 'API and connections',
    description: 'Your Rivian account, Claude, read-only API keys, weather, maps and backups.',
    to: '/docs/connections/',
  },
];

const quickLinks = [
  ['Update and back up', '/docs/operations/'],
  ['Privacy', '/docs/privacy/'],
  ['Security', '/docs/security/'],
  ['Integration API', '/docs/reference/api-access/'],
  ['Development', '/docs/development/'],
];

export default function Home(): ReactElement {
  const darkLogo = useBaseUrl('/logo-lockup-dark.png');
  const lightLogo = useBaseUrl('/logo-lockup-light.png');
  const darkOverview = useBaseUrl('/now-desktop-dark.webp');
  const lightOverview = useBaseUrl('/now-desktop-light.webp');

  return (
    <Layout
      title="Welcome"
      description="The complete guide to installing, operating, understanding, and contributing to R:The Drive."
    >
      <main>
        <section className={styles.hero}>
          <div className={styles.heroGlow} aria-hidden="true" />
          <div className={styles.heroCopy}>
            <ThemedImage className={styles.logo} sources={{light: lightLogo, dark: darkLogo}} alt="R:The Drive" />
            <p className={styles.eyebrow}>Your Rivian. Your history. Your server.</p>
            <h1>R:The Drive</h1>
            <p className={styles.lede}>
              A private, self-hosted app that shows how your Rivian drives, charges and rests.
            </p>
            <div className={styles.actions}>
              <Link className="button button--primary button--lg" to="/docs/getting-started/">
                Get started
              </Link>
              <Link className="button button--secondary button--lg" to="/docs/overview/features/">
                Take the tour
              </Link>
            </div>
          </div>
          <div className={styles.heroVisual}>
            <ThemedImage
              sources={{light: lightOverview, dark: darkOverview}}
              alt="The Now page: battery, range, doors, tires, latest drive and charge, with sample data"
            />
          </div>
        </section>

        <section className={styles.pathSection} aria-labelledby="choose-path">
          <div className={styles.sectionHeading}>
            <p className={styles.eyebrow}>Where to go</p>
            <h2 id="choose-path">What do you want to do?</h2>
          </div>
          <div className={styles.cardGrid}>
            {entryPoints.map((entry) => (
              <Link className={styles.pathCard} to={entry.to} key={entry.title}>
                <span className={styles.cardEyebrow}>{entry.eyebrow}</span>
                <h3>{entry.title}</h3>
                <p>{entry.description}</p>
                <span className={styles.cardLink}>Open guide <span aria-hidden="true">→</span></span>
              </Link>
            ))}
          </div>
        </section>

        <section className={styles.quickSection} aria-labelledby="quick-reference">
          <div>
            <p className={styles.eyebrow}>Quick reference</p>
            <h2 id="quick-reference">For AI agents, and everything else</h2>
            <p>
              Every page is also plain Markdown. Point an agent at{' '}
              <a href={useBaseUrl('/llms.txt')}>llms.txt</a>, which lists them all.
            </p>
          </div>
          <nav className={styles.quickLinks} aria-label="Popular documentation">
            {quickLinks.map(([label, to]) => (
              <Link key={to} to={to}>
                {label}<span aria-hidden="true">→</span>
              </Link>
            ))}
          </nav>
        </section>
      </main>
    </Layout>
  );
}

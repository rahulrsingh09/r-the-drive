import Footer from '@theme-original/DocItem/Footer';
import {useDoc} from '@docusaurus/plugin-content-docs/client';
import type {ReactElement} from 'react';

export default function DocItemFooter(): ReactElement {
  const {metadata} = useDoc();
  return (
    <>
      <Footer />
      <p className="rm-markdown-link">
        {/* A plain link: the Markdown copy is a file, not a site route. */}
        <a href={`${metadata.permalink.replace(/\/$/, '')}.md`}>View this page as Markdown</a>
      </p>
    </>
  );
}

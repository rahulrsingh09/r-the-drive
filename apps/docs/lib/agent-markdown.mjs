import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {includeComposeFile} from './remark-compose-include.mjs';
import {rewriteRepositoryLink} from './repository-links.mjs';

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(siteDir, '../..');
const docsRoot = path.join(repoRoot, 'docs');
const rawRoot = 'https://raw.githubusercontent.com/rahulrsingh09/r-the-drive/mainline';

const sections = [
  ['Start here', /^(index|connections|using-panda|operations|reference|development)\.md$/],
  ['Guides', /^guides\//],
  ['Reference', /^(api-access|environment-variables|metrics-reference|dashboard-data-map|privacy|security|roadmap)\.md$/],
  ['Runbooks', /^runbooks\//],
  ['Architecture and contributing', /./],
];

/** `/base/docs/connections/` is also served as `/base/docs/connections.md`. */
export const markdownPath = (permalink) => `${permalink.replace(/\/$/, '')}.md`;

const flatten = (routes) => routes.flatMap((route) => [route, ...flatten(route.routes ?? [])]);

function splitFrontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n+/.exec(text);
  const field = (name) => new RegExp(`^${name}: *(.+)$`, 'm').exec(match?.[1] ?? '')?.[1].replace(/^(['"])(.*)\1$/, '$2');
  return {body: match ? text.slice(match[0].length) : text, title: field('title'), description: field('description')};
}

/** Makes one document readable on its own: links become absolute and Compose includes are expanded. */
export function toAgentMarkdown(sourceFile, text, urlByFile) {
  const link = (whole, open, target, close) => {
    if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(target)) return whole;
    const [file, fragment = ''] = target.split(/(?=#)/);
    const location = path.resolve(path.dirname(sourceFile), decodeURIComponent(file));
    if (urlByFile.has(location)) return `${open}${urlByFile.get(location)}${fragment}${close}`;
    if (whole.startsWith('!')) return `${open}${rawRoot}/${path.relative(repoRoot, location).split(path.sep).join('/')}${close}`;
    return `${open}${rewriteRepositoryLink({sourceFilePath: sourceFile, url: target})}${close}`;
  };
  return splitFrontMatter(text).body
    .split(/(^```[\s\S]*?^```$)/m)
    .map((part) => {
      const include = /^```compose-include\n([\s\S]*?)\n```$/.exec(part);
      if (include) return `\`\`\`yaml\n${includeComposeFile(include[1].trim())}\n\`\`\``;
      return part.startsWith('```') ? part : part.replace(/(!?\[(?:[^\]\\]|\\.)*\]\()([^)\s]+)(\))/g, link);
    })
    .join('');
}

/** Docusaurus plugin: writes a Markdown copy of every page and an llms.txt index. */
export function agentMarkdown() {
  return {
    name: 'agent-markdown',
    async postBuild({outDir, siteConfig, routes}) {
      const pages = flatten(routes)
        .filter(({metadata}) => metadata?.sourceFilePath?.endsWith('.md'))
        .map(({path: permalink, metadata}) => ({permalink, file: path.resolve(siteDir, metadata.sourceFilePath)}))
        .sort((a, b) => a.file.localeCompare(b.file));
      if (pages.length === 0) throw new Error('No documentation pages found for the Markdown copies');
      const urlByFile = new Map(pages.map(({permalink, file}) => [file, siteConfig.url + markdownPath(permalink)]));
      const groups = new Map(sections.map(([name]) => [name, []]));
      for (const {permalink, file} of pages) {
        const text = fs.readFileSync(file, 'utf8');
        const {title, description, body} = splitFrontMatter(text);
        const output = path.join(outDir, markdownPath(permalink).slice(siteConfig.baseUrl.length));
        fs.mkdirSync(path.dirname(output), {recursive: true});
        fs.writeFileSync(output, toAgentMarkdown(file, text, urlByFile));
        const name = title ?? /^# (.+)$/m.exec(body)?.[1] ?? path.basename(file, '.md');
        const relative = path.relative(docsRoot, file).split(path.sep).join('/');
        const [section] = sections.find(([, pattern]) => pattern.test(relative));
        groups.get(section).push(`- [${name}](${urlByFile.get(file)})${description ? `: ${description}` : ''}`);
      }
      const index = [
        `# ${siteConfig.title}`,
        '> A private, self-hosted, read-only telemetry app for Rivian owners. Rust API, React web app, TimescaleDB.',
        'Every page below is plain Markdown. To change the code, read [AGENTS.md](' + `${rawRoot}/AGENTS.md) first.`,
        ...[...groups].filter(([, items]) => items.length).map(([name, items]) => `## ${name}\n\n${items.join('\n')}`),
      ];
      fs.writeFileSync(path.join(outDir, 'llms.txt'), `${index.join('\n\n')}\n`);
    },
  };
}

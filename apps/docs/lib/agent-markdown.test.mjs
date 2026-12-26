import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {markdownPath, toAgentMarkdown} from './agent-markdown.mjs';

const docs = fileURLToPath(new URL('../../../docs/', import.meta.url));
const source = path.join(docs, 'guides/features.md');
const urls = new Map([[path.join(docs, 'connections.md'), 'https://site.test/docs/connections.md']]);

test('page addresses map to Markdown addresses', () => {
  assert.equal(markdownPath('/base/docs/connections/'), '/base/docs/connections.md');
  assert.equal(markdownPath('/base/docs/'), '/base/docs.md');
});

test('front matter goes, links become absolute and code stays untouched', () => {
  const text = '---\ntitle: T\n---\n\n[a](../connections.md#x) [b](../../LICENSE) [c](#here) ![d](../assets/screens/now-mobile-light.webp)\n\n```text\n[a](../connections.md)\n```\n';
  const output = toAgentMarkdown(source, text, urls);
  assert.equal(output, '[a](https://site.test/docs/connections.md#x) [b](https://github.com/rahulrsingh09/r-the-drive/blob/mainline/LICENSE) [c](#here) ![d](https://raw.githubusercontent.com/rahulrsingh09/r-the-drive/mainline/docs/assets/screens/now-mobile-light.webp)\n\n```text\n[a](../connections.md)\n```\n');
  assert.throws(() => toAgentMarkdown(source, '[x](./missing.md)', urls), /Broken documentation link/);
});

test('Compose includes are expanded', () => {
  assert.match(toAgentMarkdown(source, '```compose-include\ncompose/docker-compose.yml\n```\n', urls), /^```yaml\n[\s\S]*services:/);
});

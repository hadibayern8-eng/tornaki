#!/usr/bin/env node
// Checks the relative links of every tracked Markdown file: the file or folder must be tracked by Git with
// the same letter case, and a #fragment on a Markdown file must name one of its headings. Web addresses are
// not requested. The evidence indexes are checked by apps/mobile/test/evidence-index.test.ts.
//
// Usage: node scripts/ci/check-doc-links.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

const withoutFences = (text) => text.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\2[^\n]*$/gm, '');

/** The anchors GitHub gives a document's headings, repeated headings numbered, and explicit HTML ids. */
export function anchorsOf(text) {
  const anchors = new Set();
  const seen = new Map();
  for (const [, title] of withoutFences(text).matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*\r?$/gm)) {
    const slug = title
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replaceAll(' ', '-');
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
  }
  for (const [, id] of text.matchAll(/<[a-z][^>]*\s(?:id|name)="([^"]+)"/gi)) anchors.add(id);
  return anchors;
}

/** The targets of inline links and images, and of reference definitions, outside code. */
export function linksOf(text) {
  const prose = withoutFences(text).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, '');
  const inline = prose.matchAll(
    /\]\(\s*(?:<([^>\n]*)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))(?:\s+"[^"]*")?\s*\)/g,
  );
  const references = prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*(?:<([^>\n]*)>|(\S+))/gm);
  return [...inline, ...references].map(([, angled, plain]) => angled ?? plain).filter((link) => link !== '');
}

/** `files` is every tracked path; `read` gives a file's text. Returns one line for each broken link. */
export function brokenLinks(files, read) {
  const known = new Set(['.']);
  for (const file of files) {
    for (let at = file; at !== '.' && !known.has(at); at = posix.dirname(at)) known.add(at);
  }
  const anchors = new Map();
  const problems = [];
  for (const file of files.filter((name) => name.endsWith('.md'))) {
    for (const link of linksOf(read(file))) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue;
      const [path, fragment] = link.split('#', 2).map((part) => {
        try {
          return decodeURIComponent(part);
        } catch {
          return part;
        }
      });
      const target = path === '' ? file : posix.join(posix.dirname(file), path).replace(/(.)\/$/, '$1');
      if (!known.has(target)) {
        problems.push(`${file}: ${link} (no such file)`);
      } else if (fragment && target.endsWith('.md')) {
        if (!anchors.has(target)) anchors.set(target, anchorsOf(read(target)));
        if (!anchors.get(target).has(fragment)) problems.push(`${file}: ${link} (no such heading)`);
      }
    }
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
  const problems = brokenLinks(files, (file) => readFileSync(file, 'utf8'));
  if (problems.length > 0) {
    console.error(`Broken documentation links (${problems.length}):\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  const documents = files.filter((file) => file.endsWith('.md'));
  console.log(`Documentation links: every relative link of ${documents.length} documents resolves.`);
}

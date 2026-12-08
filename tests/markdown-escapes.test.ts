// Regression (2026-12-08): a date range "start \- end" inside a JS template
// literal loses its backslash (`\-` is just "-" in JS), Telegram MarkdownV2
// then rejects the whole message ("Character '-' is reserved") and the admin
// got no booking notification. In MarkdownV2 templates the escape must be
// written as `\\-` in source.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe('MarkdownV2 escapes in source', () => {
  it('no single-backslash escapes of MarkdownV2 reserved characters in files that send MarkdownV2', () => {
    const offenders: string[] = [];
    for (const f of files('src')) {
      const src = readFileSync(f, 'utf8');
      if (!src.includes('MarkdownV2')) continue;
      src.split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return; // comments
        // `\X` where X is a MarkdownV2 reserved char and the backslash is not
        // itself escaped: in a JS string this silently drops the backslash.
        // Regex literals (used by the escape helpers) are skipped.
        if (/replace\(\//.test(line)) return;
        if (/(^|[^\\])\\[-_*[\]()~>#+=|{}.!]/.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

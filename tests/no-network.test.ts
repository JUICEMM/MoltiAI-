import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Guard: `npm test` must stay local. It must not point at the production smoke script.
describe('test script hygiene', () => {
  it('npm test does not run the production smoke script', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.test).not.toMatch(/test-production|smoke/);
  });
});

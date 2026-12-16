import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { listSkills } from '../src/skills.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

it('keeps grill-me available as a built-in skill when the user has not installed it', async () => {
  const userSkills = mkdtempSync(path.join(tmpdir(), 'od-no-user-skills-'));
  const skills = await listSkills([userSkills, path.join(repoRoot, 'skills')]);
  const skill = skills.find((entry) => entry.id === 'grill-me');

  expect(skill?.source).toBe('built-in');
  expect(skill?.mode).toBe('utility');
  expect(skill?.body).toContain('<question-form id="grill-me"');
  expect(skill?.body).toContain('"allowCustom": true');
  expect(skill?.body).toContain('Stop after emitting the form');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { avatarLetter } from '../src/ui/lib/avatar-letter.ts';

test('takes the first letter, emoji or flag of the name', () => {
  assert.equal(avatarLetter(' émile'), 'É');
  assert.equal(avatarLetter('🇩🇪 Team'), '🇩🇪');
  assert.equal(avatarLetter('👩‍💻 Dev'), '👩‍💻');
  assert.equal(avatarLetter('👍🏽'), '👍🏽');
  assert.equal(avatarLetter(''), '?');
});

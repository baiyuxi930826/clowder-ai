import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtinAccountFamilyForClient, protocolForClient } from '../dist/types/client-routing.js';

test('grok is a first-party CLI client without ambient builtin account credentials', () => {
  assert.equal(builtinAccountFamilyForClient('grok'), null);
  assert.equal(protocolForClient('grok'), null);
});

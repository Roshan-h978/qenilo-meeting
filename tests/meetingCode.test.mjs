import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMeetingCode } from '../src/lib/meetingCode.js';

test('accepts typed codes and shared invite links', () => {
  for (const input of ['abcd efgh ijkl', 'abcd-efgh-ijkl', 'ABCDEFGHIJKL',
    'https://qenilo.vercel.app/join/abcd-efgh-ijkl',
    'https://qenilo.vercel.app/#/meeting/abcdefghijkl']) {
    assert.equal(parseMeetingCode(input), 'ABCDEFGHIJKL');
  }
});

test('rejects incomplete or oversized codes and links', () => {
  for (const input of [null, '', 'abc', 'abcdefghijklm', 'https://example.com/join/abcdefghijklm']) {
    assert.equal(parseMeetingCode(input), '');
  }
});

const {deepEqual} = require('node:assert').strict;
const {equal} = require('node:assert').strict;
const test = require('node:test');

const printableOutput = require('./../../commands/printable_output');

const tests = [
  {
    args: {},
    description: 'No output is no output',
    expected: {printable: undefined},
  },
  {
    args: {output: 1},
    description: 'A number is not changed',
    expected: {printable: 1},
  },
  {
    args: {output: 'ali\u001b[2Jas'},
    description: 'Control characters are removed from text',
    expected: {printable: 'ali[2Jas'},
  },
  {
    args: {output: '\u001b[1mbold\u001b[22m'},
    description: 'Colors are removed from text',
    expected: {printable: '[1mbold[22m'},
  },
  {
    args: {is_keeping_colors: true, output: ['\u001b[1mbold\u001b[22m\r']},
    description: 'Colors are kept in text when keeping colors',
    expected: {printable: ['\u001b[1mbold\u001b[22m']},
  },
  {
    args: {output: [['alias'], ['a\rb', 2, null]]},
    description: 'Control characters are removed from rows of text',
    expected: {printable: [['alias'], ['ab', 2, null]]},
  },
  {
    args: {output: {'ke\ry': {alias: 'a\u0007b', is_private: true}}},
    description: 'Control characters are removed from keys and nested values',
    expected: {printable: {key: {alias: 'ab', is_private: true}}},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    const {printable} = printableOutput(args);

    deepEqual(printable, expected.printable, 'Got expected printable output');

    return;
  });
});

test('Control characters are removed from an error within output', () => {
  const failure = new Error('fail\u001b[2Jure\rover');

  failure.details = 'de\u0007tails';

  const {printable} = printableOutput({output: [503, 'Err', {err: failure}]});

  const [, , {err}] = printable;

  equal(err instanceof Error, true, 'Got an error object back');
  equal(err.details, 'details', 'Got printable error details');
  equal(err.message, 'fail[2Jureover', 'Got printable error message');
  equal(err.stack.includes('\u001b'), false, 'Got printable error stack');
  equal(err.stack.includes('test_printable_output'), true, 'Got the stack');

  return;
});

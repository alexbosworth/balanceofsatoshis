const {deepEqual} = require('node:assert').strict;
const {equal} = require('node:assert').strict;
const test = require('node:test');

const printable = require('./../../commands/printable_output');
const {returnJson} = require('./../../responses');

const parsed = json => json === undefined ? json : JSON.parse(json);

const tests = [
  {
    description: 'Error returns an error',
    error: 'error',
  },
  {
    args: [],
    description: 'Output returns output',
    expected: '[]',
  },
  {
    args: 'a\u001bb\u007fc\u0085d\u202ee\u2066f🤖',
    description: 'Control characters are escaped in output',
    expected: '"a\\u001bb\\u007fc\\u0085d\\u202ee\\u2066f🤖"',
  },
  {
    description: 'A result with no value returns no output',
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, (t, end) => {
    if (!!error) {
      let err;

      return returnJson({
        logger: {error: n => err = n},
        reject: () => {
          equal(err, error, 'Error as expected');

          return end();
        },
      })(error);
    }

    let output;

    return returnJson({
      logger: {info: n => output = n},
      resolve: () => {
        equal(output, expected, 'Got expected output');
        deepEqual(parsed(output), args, 'Output values are not changed');
        equal(printable({output}).printable, output, 'Output is printable');

        return end();
      },
    })(null, args);
  });
});

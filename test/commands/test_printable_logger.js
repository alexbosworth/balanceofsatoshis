const {deepEqual} = require('node:assert').strict;
const {equal} = require('node:assert').strict;
const test = require('node:test');

const printableLogger = require('./../../commands/printable_logger');

const levels = {error: 0, info: 2};
const transports = [{level: 'info'}];

// Make a stand-in logger that notes what it is asked to log
const makeLogger = ({logged}) => {
  return {
    levels,
    transports,
    debug: (...output) => logged.push({output, level: 'debug'}),
    error: (...output) => logged.push({output, level: 'error'}),
    info: (...output) => logged.push({output, level: 'info'}),
    warn: (...output) => logged.push({output, level: 'warn'}),
  };
};

const tests = ['debug', 'error', 'info', 'warn'].map(level => ({
  args: {level, output: [{alias: '\u001b[1mali\u001b[2Jas\u001b[22m'}]},
  description: `Control characters are removed when logging at ${level}`,
  expected: {
    logged: [{level, output: [{alias: '\u001b[1mali[2Jas\u001b[22m'}]}],
  },
}));

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    const logged = [];

    const {logger} = printableLogger({logger: makeLogger({logged})});

    const result = logger[args.level](...args.output);

    deepEqual(logged, expected.logged, 'Got expected logged output');
    equal(!!result, true, 'Logging returns what the logger returns');
    equal(logger.levels, levels, 'The logger levels are passed along');
    equal(logger.transports, transports, 'The transports are passed along');

    return;
  });
});

const asyncTimesSeries = require('async/timesSeries');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../telegram/poll_for_updates');

const delayMs = 1000 * 30;
const nextTick = () => new Promise(resolve => setImmediate(resolve));

// A bot where polling fails a number of times before the bot is stopped
const makeArgs = overrides => {
  const logged = [];
  const starts = [];

  const args = {
    logged,
    starts,
    bot: {
      start: async () => {
        starts.push(true);

        if (starts.length <= args.failures) {
          throw new Error('Conflict');
        }

        return;
      },
    },
    failures: 0,
    logger: {error: n => logged.push(n.telegram_polling_failure.message)},
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {logged: [], starts: 1};

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const errors = [
  {
    args: makeArgs({bot: undefined}),
    description: 'A bot is required',
    error: [400, 'ExpectedTelegramBotToPollForUpdates'],
  },
  {
    args: makeArgs({logger: undefined}),
    description: 'A logger is required',
    error: [400, 'ExpectedLoggerToPollForUpdates'],
  },
];

const tests = [
  {
    args: makeArgs({}),
    description: 'Polling ends when the bot is stopped',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({failures: 2}),
    description: 'Polling that fails is logged and started again',
    expected: makeExpected({logged: ['Conflict', 'Conflict'], starts: 3}),
  },
];

errors.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(method(args), error, 'Got expected error');

    return;
  });
});

tests.forEach(({args, description, expected}) => {
  return test(description, async t => {
    t.mock.timers.enable({apis: ['setTimeout']});

    const polling = method(args);

    // Polling is started again after a delay each time that it fails
    await asyncTimesSeries(args.failures, async () => {
      await nextTick();

      return t.mock.timers.tick(delayMs);
    });

    await polling;

    const {logged} = args;

    deepEqual({logged, starts: args.starts.length}, expected, 'Got result');

    return;
  });
});

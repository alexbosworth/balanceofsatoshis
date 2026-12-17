const {deepEqual} = require('node:assert').strict;
const EventEmitter = require('node:events');
const test = require('node:test');

const {getInfoResponse} = require('./../fixtures');
const interaction = require('./../../telegram/interaction');
const method = require('./../../telegram/start_telegram_bot');

const handlers = {};
const logged = [];
const online = [];
const rejection = 'unhandledRejection';
const runs = 2;
const starts = [];

// A bot that keeps the command handlers, and where polling ends right away
const makeBot = ({connected}) => ({
  api: {sendMessage: async () => connected(), setMyCommands: async () => {}},
  catch: () => {},
  command: (name, handler) => handlers[name] = handler,
  on: () => ({filter: () => {}}),
  start: async () => starts.push(true),
  use: () => {},
});

// LND where only getInfo answers: streams stay open and say nothing
const makeLnd = ({}) => {
  const service = new Proxy({}, {
    get: (target, name) => ({}, cbk) => {
      if (name === 'getInfo') {
        return cbk(null, getInfoResponse);
      }

      const stream = new EventEmitter();

      stream.cancel = () => {};

      return stream;
    },
  });

  return new Proxy({}, {get: () => service});
};

const makeArgs = overrides => {
  const args = {
    ask: () => {},
    bot: makeBot({connected: () => {}}),
    id: 1,
    key: 'key',
    lnds: [makeLnd({})],
    logger: {error: n => logged.push(n), info: () => {}},
    nodes: [],
    payments_limit: 0,
    request: () => {},
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// The context of a command, where Telegram can refuse to send the reply
const makeCtx = overrides => {
  const replies = [];

  const ctx = {
    replies,
    from: {id: 1},
    message: {from: {id: 1}},
    reply: async n => {
      if (ctx.is_refused) {
        throw new Error('Refused');
      }

      return replies.push(n);
    },
  };

  Object.keys(overrides).forEach(k => ctx[k] = overrides[k]);

  return ctx;
};

const makeExpected = overrides => {
  const expected = {logged: [], replies: 1};

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

// A reply that Telegram refuses is logged and does not get thrown. The
// connect and start commands ignore a refused reply themselves
const refused = makeExpected({logged: ['Refused'], replies: 0});

const errors = [
  {
    args: makeArgs({ask: undefined}),
    description: 'An ask function is required',
    error: [400, 'ExpectedAskFunctionToStartTelegramBot'],
  },
  {
    args: makeArgs({lnds: []}),
    description: 'LNDs are required',
    error: [400, 'ExpectedLndsToStartTelegramBot'],
  },
  {
    args: makeArgs({key: undefined}),
    description: 'An API key is required',
    error: [400, 'ExpectedApiKeyToStartTelegramBot'],
  },
  {
    args: makeArgs({key: '1:key'}),
    description: 'The connect code is not the bot id',
    error: [400, 'ExpectedConnectCodeFromConnectCommandNotBotId'],
  },
  {
    args: makeArgs({logger: undefined}),
    description: 'A logger is required',
    error: [400, 'ExpectedLoggerToStartTelegramBot'],
  },
  {
    args: makeArgs({nodes: undefined}),
    description: 'Saved nodes are required',
    error: [400, 'ExpectedArrayOfSavedNodesToStartTelegramBot'],
  },
  {
    args: makeArgs({payments_limit: 'limit'}),
    description: 'A payments limit is required',
    error: [400, 'ExpectedPaymentsLimitTokensNumberToStartBot'],
  },
  {
    args: makeArgs({request: undefined}),
    description: 'A request function is required',
    error: [400, 'ExpectedRequestMethodToStartTelegramBot'],
  },
];

const tests = [
  {
    command: 'connect',
    ctx: makeCtx({}),
    description: 'The connect command replies',
    expected: makeExpected({}),
  },
  {
    command: 'connect',
    ctx: makeCtx({is_refused: true}),
    description: 'A refused reply to the connect command does not throw',
    expected: makeExpected({replies: 0}),
  },
  {
    command: 'help',
    ctx: makeCtx({is_refused: true}),
    description: 'A refused reply to the help command is logged',
    expected: refused,
  },
  {
    command: 'pay',
    ctx: makeCtx({}),
    description: 'The pay command replies when there is no budget',
    expected: makeExpected({}),
  },
  {
    command: 'pay',
    ctx: makeCtx({is_refused: true}),
    description: 'A refused reply to the pay command is logged',
    expected: refused,
  },
  {
    command: 'pay',
    ctx: makeCtx({message: {from: {id: 2}}}),
    description: 'The pay command does not reply to another user',
    expected: makeExpected({replies: 0}),
  },
  {
    command: 'pay',
    ctx: makeCtx({message: undefined}),
    description: 'The pay command does not reply to a channel post',
    expected: makeExpected({replies: 0}),
  },
  {
    command: 'start',
    ctx: makeCtx({}),
    description: 'The start command replies',
    expected: makeExpected({}),
  },
  {
    command: 'start',
    ctx: makeCtx({is_refused: true}),
    description: 'A refused reply to the start command does not throw',
    expected: makeExpected({replies: 0}),
  },
];

errors.forEach(({args, description, error}) => {
  return test(description, async () => {
    // An error ends the run of the bot, and is returned as its failure
    const {failure} = await method(args);

    deepEqual(failure, error, 'Got expected failure');

    return;
  });
});

test('The bot is set up once when it is started again', async () => {
  const listeners = process.listeners(rejection);

  // The bot is started twice, both runs stay listening to the fake LND
  await new Promise(resolve => {
    const bot = makeBot({
      connected: () => online.push(true) === runs ? resolve() : null,
    });

    method(makeArgs({bot}));

    return method(makeArgs({bot}));
  });

  const added = process.listeners(rejection).filter(n => {
    return !listeners.includes(n);
  });

  // A rejection that nothing handles is logged
  added.forEach(listener => listener(new Error('Unhandled')));

  // The test run is left with its own handling of rejections
  added.forEach(listener => process.removeListener(rejection, listener));

  const unhandled = logged.splice(Number()).map(n => {
    return n.unhandled_rejection.message;
  });

  deepEqual(unhandled, ['Unhandled'], 'A rejection listener is added once');
  deepEqual(starts.length, 1, 'Polling for updates is started once');

  return;
});

tests.forEach(({command, ctx, description, expected}) => {
  return test(description, async () => {
    await handlers[command](ctx);

    const errors = logged.splice(Number()).map(n => n.err.message);

    deepEqual({logged: errors, replies: ctx.replies.length}, expected, 'Got');

    return;
  });
});

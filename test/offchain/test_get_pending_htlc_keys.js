const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {listChannelsResponse} = require('./../fixtures');
const method = require('./../../offchain/get_pending_htlc_keys');

// An HTLC pending on a channel
const makeHtlc = ({incoming, index}) => ({
  amount: '1000',
  expiration_height: 900100,
  forwarding_channel: '0',
  forwarding_htlc_index: '0',
  hash_lock: Buffer.alloc(32),
  htlc_index: index,
  incoming,
});

const makeLnd = ({err, htlcs}) => {
  return {
    default: {
      listChannels: ({}, cbk) => {
        if (!!err) {
          return cbk(err);
        }

        return cbk(null, {
          channels: [{
            ...listChannelsResponse.channels[0],
            pending_htlcs: htlcs || [],
          }],
        });
      },
    },
  };
};

const makeArgs = overrides => {
  const args = {
    lnd: makeLnd({
      htlcs: [
        makeHtlc({incoming: true, index: '1'}),
        makeHtlc({incoming: false, index: '2'}),
      ],
    }),
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedLndToGetPendingHtlcKeys'],
  },
  {
    args: makeArgs({lnd: makeLnd({err: 'err'})}),
    description: 'A failure to get channels is returned',
    error: [503, 'UnexpectedGetChannelsError', {err: 'err'}],
  },
  {
    args: makeArgs({}),
    description: 'Incoming HTLCs are keyed by channel and payment index',
    expected: {keys: ['0x0x1/1']},
  },
  {
    args: makeArgs({lnd: makeLnd({})}),
    description: 'No pending HTLCs have no keys',
    expected: {keys: []},
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(method(args), error, 'Got expected error');
    } else {
      deepEqual(await method(args), expected, 'Got expected keys');
    }

    return;
  });
});

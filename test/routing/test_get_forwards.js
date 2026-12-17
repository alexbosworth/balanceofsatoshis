const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {chanInfoResponse} = require('./../fixtures');
const {getNodeInfoResponse} = require('./../fixtures');
const method = require('./../../routing/get_forwards');

const peer = Buffer.alloc(33, 2).toString('hex');
const unknown = Buffer.alloc(33, 3).toString('hex');

// A node that forwarded out over channel 1, a public channel with the peer
const makeLnd = ({err}) => {
  return {
    default: {
      closedChannels: ({}, cbk) => cbk(null, {channels: []}),
      forwardingHistory: ({index_offset}, cbk) => cbk(null, {
        // The forward is on the first page, the next page is empty
        forwarding_events: !!index_offset ? [] : [{
          amt_in: '3',
          amt_in_msat: '3000',
          amt_out: '2',
          amt_out_msat: '2000',
          chan_id_in: '3',
          chan_id_out: '1',
          fee: '1',
          fee_msat: '1000',
          timestamp: '1704283200',
          timestamp_ns: '1704283200000000000',
        }],
        last_offset_index: '1',
      }),
      getChanInfo: ({}, cbk) => cbk(null, chanInfoResponse),
      getNodeInfo: (args, cbk) => {
        // Only the peer is in the graph
        if (args.pub_key !== peer) {
          return cbk(err || {details: 'unable to find node'});
        }

        return cbk(null, getNodeInfoResponse);
      },
      listChannels: ({}, cbk) => cbk(null, {channels: []}),
    },
  };
};

const makeArgs = overrides => {
  const args = {
    after: '2024-01-01T00:00:00.000Z',
    before: '2024-01-07T00:00:00.000Z',
    lnd: makeLnd({}),
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({after: undefined}),
    description: 'An after date is required',
    error: [400, 'ExpectedAfterDateToGetForwardsForNode'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedAuthenticatedLndToGetForwardsForNode'],
  },
  {
    args: makeArgs({via: peer}),
    description: 'Via nodes are an array',
    error: [400, 'ExpectedArrayOfPublicKeysForForwardsViaNodes'],
  },
  {
    args: makeArgs({via: ['peer']}),
    description: 'Via nodes are public keys',
    error: [400, 'ExpectedPublicKeyForViaFilterOfForwardsForNode'],
  },
  {
    args: makeArgs({lnd: makeLnd({err: 'err'}), via: [peer, unknown]}),
    description: 'A failure to look up a via node is returned',
    error: [503, 'FailedToRetrieveNodeDetails', {err: 'err'}],
  },
  {
    args: makeArgs({}),
    description: 'All forwards are returned',
    expected: 1,
  },
  {
    args: makeArgs({via: [peer]}),
    description: 'Forwards over a public channel of a via node are returned',
    expected: 1,
  },
  {
    args: makeArgs({via: [unknown]}),
    description: 'A via node that is not in the graph has no forwards',
    expected: 0,
  },
  {
    args: makeArgs({via: [peer, unknown]}),
    description: 'An unknown via node does not hide the forwards of another',
    expected: 1,
  },
  {
    args: makeArgs({via: [unknown, peer]}),
    description: 'An unknown first via node does not hide forwards either',
    expected: 1,
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(method(args), error, 'Got expected error');
    } else {
      const {forwards} = await method(args);

      deepEqual(forwards.length, expected, 'Got expected forwards');
    }

    return;
  });
});

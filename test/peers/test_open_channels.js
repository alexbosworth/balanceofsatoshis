const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {getInfoResponse} = require('./../fixtures');
const {listPeersResponse} = require('./../fixtures');
const method = require('./../../peers/open_channels');
const {versionInfoResponse} = require('./../fixtures');

const anchors = {23: {is_known: true, is_required: false, name: 'anchors'}};
const id = Buffer.alloc(33, 3).toString('hex');
const closeError = [400, 'UpfrontShutdownFeatureNotFound', {noShutdown: [id]}];
const openError = [503, 'UnexpectedErrorOpeningChannels', {err: 'err'}];
const shutdown = {5: {is_known: true, is_required: false, name: 'shutdown'}};

// An LND with an unrelated peer and a peer with features, where opens fail
const makeLnd = features => {
  const [peer] = listPeersResponse.peers;

  const peers = [peer, {...peer, features, pub_key: id}];

  return {
    default: {
      fundingStateStep: ({}, cbk) => cbk(),
      getInfo: ({}, cbk) => cbk(null, getInfoResponse),
      getNodeInfo: ({}, cbk) => cbk({details: 'unable to find node'}),
      listPeers: ({}, cbk) => cbk(null, {peers}),
      openChannel: ({}) => ({
        on: (event, cbk) => event === 'error' && cbk('err'),
      }),
    },
    version: {getVersion: ({}, cbk) => cbk(null, versionInfoResponse)},
  };
};

const makeArgs = overrides => ({
  ask: () => {},
  capacities: [],
  commitments: [],
  cooperative_close_addresses: ['address'],
  gives: [],
  lnd: makeLnd(anchors),
  logger: {info: () => {}},
  opening_nodes: [],
  public_keys: [id],
  request: () => {},
  set_fee_rates: [],
  types: [],
  ...overrides,
});

const tests = [
  {
    args: makeArgs({}),
    description: 'A close address requires upfront shutdown support',
    error: closeError,
  },
  {
    args: makeArgs({lnd: makeLnd({}), skip_anchors_check: true}),
    description: 'Skipping the anchors check still checks upfront shutdown',
    error: closeError,
  },
  {
    args: makeArgs({lnd: makeLnd({...anchors, ...shutdown})}),
    description: 'An open is tried when the peer supports upfront shutdown',
    error: openError,
  },
  {
    args: makeArgs({lnd: makeLnd(shutdown), skip_anchors_check: true}),
    description: 'Checking upfront shutdown does not check skipped anchors',
    error: openError,
  },
  {
    args: makeArgs({cooperative_close_addresses: []}),
    description: 'No close address means upfront shutdown is not required',
    error: openError,
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(() => method(args), error, 'Got expected error');
  });
});

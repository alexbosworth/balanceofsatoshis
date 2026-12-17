const {deepEqual} = require('node:assert').strict;
const EventEmitter = require('node:events');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

// Colors are off when output is not to a terminal, so they are forced on
process.env.FORCE_COLOR = '1';

const {bold} = require('colorette');
const {dim} = require('colorette');
const {green} = require('colorette');

const {getInfoResponse} = require('./../fixtures');
const {getPeers} = require('./../../network');
const {listChannelsResponse} = require('./../fixtures');
const {pendingChannelsResponse} = require('./../fixtures');
const {versionInfoResponse} = require('./../fixtures');

const getInfoRes = () => JSON.parse(JSON.stringify(getInfoResponse));
const headings = ['Alias', 'Inbound', 'In Fee', 'Outbound'];

const makeArgs = overrides => {
  const args = {
    fs: {getFile: ({}, cbk) => cbk()},
    lnd: {
      chain: {
        registerBlockEpochNtfn: ({}) => {
          const emitter = new EventEmitter();

          emitter.cancel = () => {};

          process.nextTick(() => emitter.emit('error', 'err'));

          return emitter;
        },
      },
      default: {
        closedChannels: ({}, cbk) => cbk(null, {channels: []}),
        getInfo: ({}, cbk) => cbk(null, getInfoRes()),
        listChannels: ({}, cbk) => cbk(null, {channels: []}),
        listPeers: ({}, cbk) => cbk(null, {peers: []}),
        pendingChannels: ({}, cbk) => cbk(null, pendingChannelsResponse),
      },
      version: {
        getVersion: ({}, cbk) => cbk(null, versionInfoResponse),
      },
    },
    omit: [],
    tags: [],
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// The policies of a channel between nodes a and b
const getChanInfo = ({}, cbk) => cbk(null, {
  capacity: '1',
  chan_point: '1:1',
  channel_id: 1,
  node1_policy: {
    disabled: false,
    fee_base_msat: '1',
    fee_rate_milli_msat: '1',
    last_update: 1,
    max_htlc_msat: '1',
    min_htlc: '1',
    time_lock_delta: 1,
  },
  node1_pub: 'a',
  node2_policy: {
    disabled: false,
    fee_base_msat: '2',
    fee_rate_milli_msat: '2',
    last_update: 2,
    max_htlc_msat: '2',
    min_htlc: '2',
    time_lock_delta: 2,
  },
  node2_pub: 'b',
});

// A channel with peer b that has the same balance and reserve on both sides
const makeChannel = ({balance, capacity, reserve}) => ({
  active: true,
  alias_scids: [],
  capacity: capacity || '1',
  chan_id: '1',
  channel_point: '00:1',
  commit_fee: 1,
  commit_weight: 1,
  commitment_type: 'LEGACY',
  fee_per_kw: 1,
  local_balance: balance || 1,
  local_chan_reserve_sat: String(reserve === undefined ? 1 : reserve),
  local_constraints: {
    chan_reserve_sat: String(reserve === undefined ? 1 : reserve),
    csv_delay: 1,
    dust_limit_sat: '1',
    max_accepted_htlcs: 1,
    max_pending_amt_msat: '1',
    min_htlc_msat: '1',
  },
  num_updates: 1,
  pending_htlcs: [],
  private: false,
  remote_balance: balance || 1,
  remote_chan_reserve_sat: String(reserve === undefined ? 1 : reserve),
  remote_constraints: {
    chan_reserve_sat: String(reserve === undefined ? 1 : reserve),
    csv_delay: 1,
    dust_limit_sat: '1',
    max_accepted_htlcs: 1,
    max_pending_amt_msat: '1',
    min_htlc_msat: '1',
  },
  remote_pubkey: 'b',
  thaw_height: 0,
  total_satoshis_received: 1,
  total_satoshis_sent: 1,
  unsettled_balance: 1,
});

// A node with a channel with peer b
const makeLnd = overrides => {
  const lnd = makeArgs({}).lnd;

  const methods = {
    getChanInfo,
    getNodeInfo: ({}, cbk) => cbk(null, {
      node: {
        addresses: [],
        alias: 'alias',
        color: '#000000',
        features: {},
        last_update: 1,
        pub_key: 'b',
      },
      num_channels: 1,
      total_capacity: '1',
    }),
    listChannels: ({}, cbk) => cbk(null, {channels: [makeChannel({})]}),
  };

  Object.keys(overrides).forEach(k => methods[k] = overrides[k]);

  return {...lnd, default: {...lnd.default, ...methods}};
};

// A node where the channel with peer b has a balance and a reserve
const makeTable = ({balance, reserve}) => makeArgs({
  is_table: true,
  lnd: makeLnd({
    listChannels: ({}, cbk) => cbk(null, {
      channels: [makeChannel({balance, reserve, capacity: '1000000000'})],
    }),
  }),
});

// The table with the row of peer b
const makeRows = ({inbound, outbound}) => [
  headings.map(n => bold(n)),
  ['💀 alias', inbound, '0.00% (2)', outbound],
];

const tests = [
  {
    args: makeArgs({lnd: undefined}),
    description: 'Getting peers requires lnd',
    error: [400, 'ExpectedLndToGetPeers'],
  },
  {
    args: makeArgs({omit: undefined}),
    description: 'Getting peers requires an omit array',
    error: [400, 'ExpectedOmitArrayToGetPeers'],
  },
  {
    args: makeArgs({sort_by: []}),
    description: 'Getting peers requires only one sort factor',
    error: [400, 'SortingByMultipleFieldsNotSupported'],
  },
  {
    args: makeArgs({}),
    description: 'Getting peers with no channels returns nothing',
    expected: {peers: []},
  },
  {
    args: makeArgs({lnd: makeLnd({})}),
    description: 'Getting peers with a channel returns peers',
    expected: {
      peers: [{
        alias: 'alias',
        est_disk_usage_mb: undefined,
        fee_earnings: undefined,
        downtime_percentage: undefined,
        last_activity: undefined,
        inbound_fee_rate: '0.00% (2)',
        inbound_liquidity: 1,
        is_forwarding: undefined,
        is_inbound_disabled: undefined,
        is_offline: true,
        is_pending: undefined,
        is_private: undefined,
        is_small_max_htlc: undefined,
        is_thawing: undefined,
        outbound_liquidity: 1,
        public_key: 'b',
      }],
    },
  },
  {
    args: makeArgs({
      inbound_liquidity_below: 1000,
      lnd: makeLnd({
        getChanInfo: ({}, cbk) => cbk({details: 'edge not found'}),
      }),
      outbound_liquidity_below: 1000,
    }),
    description: 'Getting peers where a channel is missing returns peers',
    expected: {
      peers: [{
        alias: 'alias',
        est_disk_usage_mb: undefined,
        downtime_percentage: undefined,
        fee_earnings: undefined,
        last_activity: undefined,
        inbound_fee_rate: undefined,
        inbound_liquidity: 1,
        is_forwarding: undefined,
        is_inbound_disabled: undefined,
        is_offline: true,
        is_pending: undefined,
        is_private: undefined,
        is_small_max_htlc: undefined,
        is_thawing: undefined,
        outbound_liquidity: 1,
        public_key: 'b',
      }],
    },
  },
];

// Liquidity in the table stands out by how much of it is over the reserve
const tables = [
  {
    args: makeTable({balance: 4000000, reserve: 0}),
    description: 'Liquidity that is over the reserve stands out',
    expected: makeRows({
      inbound: green('0.04000000'),
      outbound: green('0.04000000'),
    }),
  },
  {
    args: makeTable({balance: 4000000, reserve: 4000000}),
    description: 'Liquidity that is all reserve is shown but does not',
    expected: makeRows({
      inbound: dim('0.04000000'),
      outbound: dim('0.04000000'),
    }),
  },
  {
    args: makeTable({balance: 4000000, reserve: 3500000}),
    description: 'Liquidity that is mostly reserve is shown plainly',
    expected: makeRows({inbound: '0.04000000', outbound: '0.04000000'}),
  },
];


tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(getPeers(args), error, 'Got expected error');
    } else {
      const {peers} = await getPeers(args);

      peers.forEach(n => delete n.first_connected);

      deepEqual(peers, expected.peers, 'Got expected peers');
    }

    return;
  });
});

tables.forEach(({args, description, expected}) => {
  return test(description, async () => {
    const {rows} = await getPeers(args);

    // A wide terminal has a public key column after the other columns
    const columns = rows.map(n => n.slice(Number(), headings.length));

    deepEqual(columns, expected, 'Got expected rows');

    return;
  });
});

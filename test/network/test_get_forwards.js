const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

// Colors are off when output is not to a terminal, so they are forced on
process.env.FORCE_COLOR = '1';

const {bold} = require('colorette');
const {dim} = require('colorette');
const {green} = require('colorette');

const {getForwards} = require('./../../network');
const {getInfoResponse} = require('./../fixtures');
const {getNodeInfoResponse} = require('./../fixtures');
const {listChannelsResponse} = require('./../fixtures');
const {versionInfoResponse} = require('./../fixtures');

const at = '1704283200';
const [channel] = listChannelsResponse.channels;
const fs = {getFile: (path, cbk) => cbk('err')};
const headings = ['Alias', 'Earned In', 'Earned Out', 'Inbound', 'Outbound'];

// A node that forwarded in and out of a channel with a balance on both sides
const makeLnd = ({balance, reserve}) => ({
  default: {
    closedChannels: ({}, cbk) => cbk(null, {channels: []}),
    forwardingHistory: ({}, cbk) => cbk(null, {
      forwarding_events: [{
        amt_in: '2',
        amt_in_msat: '2000',
        amt_out: '1',
        amt_out_msat: '1000',
        chan_id_in: channel.chan_id,
        chan_id_out: channel.chan_id,
        fee: '1',
        fee_msat: '1000',
        timestamp: at,
        timestamp_ns: `${at}000000000`,
      }],
      last_offset_index: '1',
    }),
    getInfo: ({}, cbk) => cbk(null, getInfoResponse),
    getNodeInfo: ({}, cbk) => cbk(null, getNodeInfoResponse),
    listChannels: ({}, cbk) => cbk(null, {
      channels: [{
        ...channel,
        capacity: '1000000000',
        local_balance: String(balance),
        local_chan_reserve_sat: String(reserve),
        local_constraints: {
          ...channel.local_constraints,
          chan_reserve_sat: String(reserve),
        },
        remote_balance: String(balance),
        remote_chan_reserve_sat: String(reserve),
        remote_constraints: {
          ...channel.remote_constraints,
          chan_reserve_sat: String(reserve),
        },
      }],
    }),
    pendingChannels: ({}, cbk) => cbk(null, {
      pending_closing_channels: [],
      pending_force_closing_channels: [],
      pending_open_channels: [],
      total_limbo_balance: '0',
      waiting_close_channels: [],
    }),
  },
  version: {getVersion: ({}, cbk) => cbk(null, versionInfoResponse)},
});

const makeArgs = overrides => {
  const args = {
    fs,
    is_table: true,
    lnd: makeLnd({balance: 4000000, reserve: 0}),
    tags: [],
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// The row of the peer: its alias, tiny earnings and liquidity
const makeExpected = ({inbound, outbound}) => ({
  rows: [
    headings.map(n => bold(n)),
    ['alias', dim('0.00000001'), dim('0.00000001'), inbound, outbound],
  ],
});

const tests = [
  {
    args: makeArgs({fs: undefined}),
    description: 'File system methods are required',
    error: [400, 'ExpectedFsMethodsToGetForwardingInformation'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedLndToGetForwardingInformation'],
  },
  {
    args: makeArgs({sort: 'sort'}),
    description: 'A known sort is required',
    error: [400, 'ExpectedKnownSortToSortForwards'],
  },
  {
    args: makeArgs({tags: undefined}),
    description: 'Tags are required',
    error: [400, 'ExpectedArrayOfTagsToGetForwardingRecords'],
  },
  {
    args: makeArgs({}),
    description: 'Liquidity that is over the reserve stands out',
    expected: makeExpected({
      inbound: green('0.04000000'),
      outbound: green('0.04000000'),
    }),
  },
  {
    args: makeArgs({lnd: makeLnd({balance: 4000000, reserve: 4000000})}),
    description: 'Liquidity that is all reserve is shown but does not',
    expected: makeExpected({
      inbound: dim('0.04000000'),
      outbound: dim('0.04000000'),
    }),
  },
  {
    args: makeArgs({lnd: makeLnd({balance: 4000000, reserve: 3500000})}),
    description: 'Liquidity that is mostly reserve is shown plainly',
    expected: makeExpected({inbound: '0.04000000', outbound: '0.04000000'}),
  },
  {
    args: makeArgs({lnd: makeLnd({balance: 5e8, reserve: 5e6})}),
    description: 'A lot of liquidity over the reserve stands out the most',
    expected: makeExpected({
      inbound: bold(green('5.00000000')),
      outbound: bold(green('5.00000000')),
    }),
  },
  {
    args: makeArgs({
      is_monochrome: true,
      lnd: makeLnd({balance: 4000000, reserve: 4000000}),
    }),
    description: 'No styles are applied in monochrome',
    expected: {
      rows: [
        headings,
        ['alias', '0.00000001', '0.00000001', '0.04000000', '0.04000000'],
      ],
    },
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(getForwards(args), error, 'Got expected error');
    } else {
      const {rows} = await getForwards(args);

      // A wide terminal has a public key column after the other columns
      const columns = rows.map(n => n.slice(Number(), headings.length));

      deepEqual({rows: columns}, expected, 'Got expected rows');
    }

    return;
  });
});

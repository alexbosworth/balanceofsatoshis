const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {formatTokens} = require('ln-sync');

// Charts segment by local days, so the fixture days are checked in UTC
process.env.TZ = 'UTC';

const {chanInfoResponse} = require('./../fixtures');
const {feeRateHeading} = require('./../../routing/constants');
const {feeRateTotalsHeading} = require('./../../routing/constants');
const {getFeesChart} = require('./../../routing');
const {getInfoResponse} = require('./../fixtures');
const {getNodeInfoResponse} = require('./../fixtures');
const {listChannelsResponse} = require('./../fixtures');
const {versionInfoResponse} = require('./../fixtures');

const fs = {getFile: ({}, cbk) => cbk('err')};

// File system methods for chain prices, which known prices do not need
const fiatFs = {
  getFile: (path, cbk) => cbk('err'),
  makeDirectory: (path, cbk) => cbk('err'),
  renameFile: (from, to, cbk) => cbk('err'),
  writeFile: (path, contents, cbk) => cbk('err'),
};

// A node that forwarded 2 BTC for a 1 BTC fee on a day with a known price
const fiatLnds = [{
  default: {
    closedChannels: ({}, cbk) => cbk(null, {channels: []}),
    forwardingHistory: ({index_offset}, cbk) => cbk(null, {
      // The forward is on the first page, the next page is empty
      forwarding_events: !!index_offset ? [] : [{
        amt_in: '300000000',
        amt_in_msat: '300000000000',
        amt_out: '200000000',
        amt_out_msat: '200000000000',
        chan_id_in: '1',
        chan_id_out: '2',
        fee: '100000000',
        fee_msat: '100000000000',
        timestamp: '1704283200',
        timestamp_ns: '1704283200000000000',
      }],
      last_offset_index: '1',
    }),
    getInfo: ({}, cbk) => cbk(null, getInfoResponse),
    listChannels: ({}, cbk) => cbk(null, {channels: []}),
  },
  version: {
    getVersion: ({}, cbk) => cbk(null, versionInfoResponse),
  },
}];

const lnds = [{
  default: {
    closedChannels: ({}, cbk) => cbk(null, {channels: []}),
    forwardingHistory: ({}, cbk) => cbk(null, {
      forwarding_events: [],
      last_offset_index: '0',
    }),
    getChanInfo: ({}, cbk) => cbk(null, chanInfoResponse),
    getNodeInfo: ({}, cbk) => cbk(null, getNodeInfoResponse),
    listChannels: ({}, cbk) => cbk(null, {channels: []}),
  },
  version: {
    getVersion: ({}, cbk) => cbk(null, versionInfoResponse),
  },
}];

// The node of a peer without an alias, so its public key is shown instead
const noAliasLnds = [{
  default: {
    closedChannels: ({}, cbk) => cbk(null, {channels: []}),
    forwardingHistory: ({}, cbk) => cbk(null, {
      forwarding_events: [],
      last_offset_index: '0',
    }),
    getNodeInfo: ({}, cbk) => {
      return cbk(null, {
        channels: [],
        node: {
          addresses: [],
          alias: '',
          color: '#000000',
          features: {},
          last_update: '1',
          pub_key: Buffer.alloc(33).toString('hex'),
        },
        num_channels: 1,
        total_capacity: '1',
      });
    },
    listChannels: ({}, cbk) => cbk(null, {channels: []}),
  },
  version: {
    getVersion: ({}, cbk) => cbk(null, versionInfoResponse),
  },
}];

// A node that forwarded out over a private channel with the peer
const privateLnds = [{
  default: {
    ...fiatLnds[0].default,
    getNodeInfo: noAliasLnds[0].default.getNodeInfo,
    listChannels: ({}, cbk) => cbk(null, {
      channels: [{
        ...listChannelsResponse.channels[0],
        chan_id: '2',
        private: true,
        remote_pubkey: Buffer.alloc(33).toString('hex'),
      }],
    }),
  },
  version: fiatLnds[0].version,
}];

// The week of the forward, which is charted over dates
const forwardWeek = {
  days: undefined,
  end_date: '2024-01-07',
  fs: fiatFs,
  lnds: fiatLnds,
  start_date: '2024-01-01',
};

const peer = Buffer.alloc(33).toString('hex');

// The fee rate of the forward in the week, 1 BTC paid to forward 2 BTC
const rate = '500000 (50.00%)';

// The 2 BTC amount has colors when colors are on, like in a terminal
const amount = formatTokens({tokens: 200000000}).display;

// The chart data as a string, and whether there is a description
const summary = ({data, description, rows, rows_summary, title}) => ({
  rows,
  title,
  data: data.join(','),
  is_described: !!description,
  totals: rows_summary,
});


const makeArgs = overrides => {
  const args = {fs, lnds, days: 7};

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {
    data: '0,0,0,0,0,0,0',
    is_described: true,
    rows: undefined,
    title: 'Routing fees earned',
    totals: undefined,
  };

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const tests = [
  {
    args: makeArgs({days: 1, lnds: undefined}),
    description: 'LND is required to get fees chart',
    error: [400, 'ExpectedLndToGetFeesChart'],
  },
  {
    args: makeArgs({days: [3, 5]}),
    description: 'A days count that is given more than once is rejected',
    error: [400, 'ExpectedSingleDaysCountToGetFeesChart'],
  },
  {
    args: makeArgs({days: 1}),
    description: 'Fee earnings chart data is returned',
    expected: makeExpected({
      data: '0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
    }),
  },
  {
    args: makeArgs({days: 100, lnds: noAliasLnds, via: peer}),
    description: 'No alias uses pubkey instead',
    expected: makeExpected({
      data: '0,0,0,0,0,0,0,0,0,0,0,0,0,0',
      title: 'Routing fees earned via 000000000000000000000000000000000000000000000000000000000000000000',
    }),
  },
  {
    args: makeArgs({}),
    description: 'Fee earnings chart data over a week is returned',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({days: 100, via: peer}),
    description: 'Fee earnings chart data via a peer is returned',
    expected: makeExpected({
      data: '0,0,0,0,0,0,0,0,0,0,0,0,0,0',
      title: 'Routing fees earned via alias',
    }),
  },
  {
    args: makeArgs({is_count: true, is_fiat: true}),
    description: 'Forwards count cannot be valued in fiat',
    error: [400, 'ExpectedEitherCountOrFiatForFeesChart'],
  },
  {
    args: makeArgs(forwardWeek),
    description: 'Fee earnings chart data is returned in tokens',
    expected: makeExpected({data: '0,0,100000000,0,0,0,0'}),
  },
  {
    args: makeArgs({...forwardWeek, is_fiat: true}),
    description: 'Fee earnings chart data is returned in fiat',
    expected: makeExpected({
      data: '0,0,42775.74,0,0,0,0',
      title: 'Routing fees earned (USD)',
    }),
  },
  {
    args: makeArgs({...forwardWeek, is_by_rate: true}),
    description: 'Forwards are returned in rows by the fee rate paid',
    expected: makeExpected({
      data: '0,0,100000000,0,0,0,0',
      rows: [
        feeRateHeading,
        ['500000', rate, rate, amount, '1.00000000', '1'],
      ],
      totals: [
        feeRateTotalsHeading,
        [rate, rate, amount, '1.00000000', '1'],
      ],
    }),
  },
  {
    args: makeArgs({...forwardWeek, is_by_rate: true, is_fiat: true}),
    description: 'Rows by the fee rate paid are returned in fiat',
    expected: makeExpected({
      data: '0,0,42775.74,0,0,0,0',
      rows: [
        feeRateHeading,
        ['500000', rate, rate, '85551.48 USD', '42775.74 USD', '1'],
      ],
      title: 'Routing fees earned (USD)',
      totals: [
        feeRateTotalsHeading,
        [rate, rate, '85551.48 USD', '42775.74 USD', '1'],
      ],
    }),
  },
  {
    args: makeArgs({is_by_rate: true}),
    description: 'No forwards return only the headings of the rate rows',
    expected: makeExpected({
      rows: [feeRateHeading],
      totals: [feeRateTotalsHeading, ['', '', ' ', '0.00000000', '0']],
    }),
  },
  {
    args: makeArgs({...forwardWeek, lnds: privateLnds, via: peer}),
    description: 'A forward over a private channel with a peer is counted',
    expected: makeExpected({
      data: '0,0,100000000,0,0,0,0',
      title: `Routing fees earned via ${peer}`,
    }),
  },
  {
    args: makeArgs({...forwardWeek, is_forwarded: true}),
    description: 'Forwarded amount chart data is returned in tokens',
    expected: makeExpected({
      data: '0,0,200000000,0,0,0,0',
      title: 'Forwarded amount',
    }),
  },
  {
    args: makeArgs({...forwardWeek, is_fiat: true, is_forwarded: true}),
    description: 'Forwarded amount chart data is returned in fiat',
    expected: makeExpected({
      data: '0,0,85551.48,0,0,0,0',
      title: 'Forwarded amount (USD)',
    }),
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(getFeesChart(args), error, 'Got expected error');
    } else {
      deepEqual(summary(await getFeesChart(args)), expected, 'Got chart');
    }

    return;
  });
});

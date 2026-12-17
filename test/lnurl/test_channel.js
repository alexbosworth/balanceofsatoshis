const {bech32} = require('bech32');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {getInfoResponse} = require('./../fixtures');
const method = require('./../../lnurl/channel');

const bech32CharLimit = 2000;
const wordsFor = url => bech32.toWords(Buffer.from(url, 'utf8'));

const encode = url => bech32.encode('lnurl', wordsFor(url), bech32CharLimit);

const makeArgs = overrides => {
  const args = {
    ask: () => {},
    lnd: {
      default: {
        getInfo: ({}, cbk) => cbk(null, getInfoResponse),
        listPeers: ({}, cbk) => cbk(null, {peers: []}),
      },
    },
    lnurl: encode('https://example.com/lnurl'),
    logger: {info: () => {}},
    request: ({timeout}, cbk) => cbk({timeout}),
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({lnurl: encode('not a url')}),
    description: 'The lnurl has to hold a valid URL',
    error: [400, 'ExpectedValidUrlInLnurlToRequestChannel'],
  },
  {
    args: makeArgs({lnurl: encode('http://example.com/lnurl')}),
    description: 'The lnurl has to hold a https URL',
    error: [400, 'ExpectedHttpsUrlInLnurlToRequestChannel'],
  },
  {
    args: makeArgs({}),
    description: 'A https URL is requested with a time limit',
    error: [503, 'FailureGettingLnurlDataFromUrl', {err: {timeout: 60000}}],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(method(args), error, 'Got expected error');

    return;
  });
});

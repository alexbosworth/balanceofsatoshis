const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const {spawnLightningCluster} = require('ln-docker-daemons');

const {removePeer} = require('./../../network');

const capacity = 1e6;
const size = 2;

// Removing a peer should close the channels with the peer
test(`Remove peer`, async () => {
  const logLines = [];

  // The channel with the peer is opened with the cluster
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [{lnd}] = nodes;

  try {
    await removePeer({
      lnd,
      addresses: [],
      ask: () => {},
      fs: {getFile: (path, cbk) => cbk()},
      logger: {info: line => logLines.push(line)},
      outpoints: [],
      request: () => {},
    });
  } catch (err) {
    deepEqual(err, null, 'Expected no error');
  }

  await kill({});
});

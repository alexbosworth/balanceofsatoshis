const {sortBy} = require('./../arrays');

const {abs} = Math;
const anchorShare = BigInt(100);
const binRatio = 1.03;
const {floor} = Math;
const {log} = Math;
const maxBinsApart = 2;
const maxGroups = 12;
const {min} = Math;
const sumOfBig = arr => arr.reduce((sum, n) => sum + BigInt(n), BigInt(0));

/** Group forwards by where the amounts forwarded concentrate in fee rate

  {
    forwards: [{
      mtokens: <Forwarded Millitokens String>
      rate: <Fee Rate Parts Per Million Number>
    }]
  }

  @returns
  {
    keys: [<Group Of Forward Number or Undefined When In No Group>]
  }
*/
module.exports = ({forwards}) => {
  const total = sumOfBig(forwards.map(n => n.mtokens));

  // Forwards are put in narrow bins by rate. A setting does not make one
  // rate, as a base fee adds more to the rate of a smaller forward. Forwards
  // that paid no fee are in a bin that is far away from every other bin
  const binned = forwards.map(forward => {
    const ratio = log(forward.rate) / log(binRatio);

    return !forward.rate ? -Infinity : floor(ratio);
  });

  const bins = Array.from(new Set(binned)).map(bin => {
    const inBin = forwards.filter((n, i) => binned[i] === bin);

    return {bin, mtokens: sumOfBig(inBin.map(n => n.mtokens))};
  });

  // Anchors are the bins that hold a real share of what was forwarded: a
  // group is made around anchors and not around a few small forwards
  const anchors = bins.filter(n => n.mtokens * anchorShare >= total);

  // Exit early when the forwards are spread too thin to have anchors: they
  // are a single group
  if (!anchors.length) {
    return {keys: forwards.map(() => Number())};
  }

  // A group starts with an anchor that is bins apart from the anchor before
  const starts = anchors.map((anchor, position) => {
    const last = anchors[position - [anchor].length];

    return {position, gap: !last ? Infinity : anchor.bin - last.bin};
  });

  const apart = starts.filter(n => n.gap > maxBinsApart);

  // When there are too many groups, only the widest gaps start a group
  const widest = sortBy({array: apart, attribute: 'gap'}).sorted;

  const kept = widest.slice(-maxGroups);

  const {sorted} = sortBy({array: kept, attribute: 'position'});

  // A group covers the bins from its first anchor to its last anchor
  const groups = sorted.map(({position}, key) => {
    const next = sorted[key + [position].length];

    const until = !next ? anchors.length : next.position;

    const [highest] = anchors.slice(position, until).reverse();

    return {key, from: anchors[position].bin, to: highest.bin};
  });

  // How many bins a bin is outside of a group
  const outside = (bin, group) => {
    // Exit early when the bin is in the group
    if (bin >= group.from && bin <= group.to) {
      return Number();
    }

    return min(abs(bin - group.from), abs(bin - group.to));
  };

  // A forward is in the group that its bin is in or is nearest to. A forward
  // that is far from every group is at an unusual rate and is in no group
  const keys = binned.map(bin => {
    const near = groups.map(group => ({
      distance: outside(bin, group),
      key: group.key,
    }));

    const [nearest] = sortBy({array: near, attribute: 'distance'}).sorted;

    return nearest.distance > maxBinsApart ? undefined : nearest.key;
  });

  return {keys};
};

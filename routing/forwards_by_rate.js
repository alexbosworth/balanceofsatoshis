const dynamicRateGroups = require('./dynamic_rate_groups');
const {sortBy} = require('./../arrays');

const asBig = n => BigInt(n);
const highShare = 99;
const hundred = BigInt(100);
const {isArray} = Array;
const lowShare = 1;
const medianShare = 50;
const rateDivisor = BigInt(1e6);
const sumOf = arr => arr.reduce((sum, n) => sum + n, Number());
const sumOfBig = arr => arr.reduce((sum, n) => sum + BigInt(n), BigInt(0));
const uniq = arr => Array.from(new Set(arr));

/** Group forwards by the fee rate that they paid

  {
    forwards: [{
      fee: <Fee Earned Amount Number>
      fee_mtokens: <Fee Earned Millitokens String>
      mtokens: <Forwarded Millitokens String>
      tokens: <Forwarded Amount Number>
    }]
  }

  @throws
  <Error>

  @returns
  {
    groups: [{
      count: <Forwards Count Number>
      fee: <Total Fee Earned Amount Number>
      fee_mtokens: <Total Fee Earned Millitokens String>
      [is_other]: <Group Is The Forwards That Are In No Other Group Bool>
      [max_rate]: <Highest Usual Fee Rate Of Group Parts Per Million Number>
      median_rate: <Median Fee Rate Of Group Parts Per Million Number>
      [min_rate]: <Lowest Usual Fee Rate Of Group Parts Per Million Number>
      mtokens: <Total Forwarded Millitokens String>
      tokens: <Total Forwarded Amount Number>
    }]
    [median_rate]: <Median Fee Rate Of Forwards Parts Per Million Number>
  }
*/
module.exports = args => {
  if (!isArray(args.forwards)) {
    throw new Error('ExpectedArrayOfForwardsToGroupByRate');
  }

  // The rate of a forward is its fee over the amount that it forwarded, in
  // parts per million. Its `fee` and `tokens` are only added up, in any unit.
  // A forward of nothing has no rate
  const rated = args.forwards.filter(n => !!asBig(n.mtokens)).map(forward => {
    const fee = asBig(forward.fee_mtokens);

    return {
      fee: forward.fee,
      fee_mtokens: forward.fee_mtokens,
      mtokens: forward.mtokens,
      rate: Number(fee * rateDivisor / asBig(forward.mtokens)),
      tokens: forward.tokens,
    };
  });

  const {sorted} = sortBy({array: rated, attribute: 'rate'});

  // The rate that a percentage of the amount forwarded paid or paid less
  // than. This is by amount: by count, small forwards that pay a base fee
  // would move it up
  const rateAt = (forwards, percentage) => {
    const total = sumOfBig(forwards.map(n => n.mtokens));

    // Shares are compared multiplied out, a division would round the share
    const share = total * BigInt(percentage);

    // Add up the forwards from the lowest rate until the share is reached
    const reached = forwards.reduce((sum, forward) => {
      // Exit early when the rate is already found
      if (sum.rate !== undefined) {
        return sum;
      }

      const mtokens = sum.mtokens + BigInt(forward.mtokens);

      const isReached = mtokens * hundred >= share;

      return {mtokens, rate: isReached ? forward.rate : undefined};
    },
    {mtokens: BigInt(0)});

    return reached.rate;
  };

  // Forwards are grouped by where the amounts concentrate in fee rate
  const {keys} = dynamicRateGroups({forwards: sorted});

  // Add up a set of forwards
  const summed = forwards => ({
    count: forwards.length,
    fee: sumOf(forwards.map(n => n.fee)),
    fee_mtokens: sumOfBig(forwards.map(n => n.fee_mtokens)).toString(),
    median_rate: rateAt(forwards, medianShare),
    mtokens: sumOfBig(forwards.map(n => n.mtokens)).toString(),
    tokens: sumOf(forwards.map(n => n.tokens)),
  });

  const sets = uniq(keys.filter(n => n !== undefined)).map(key => {
    return {key, forwards: sorted.filter((n, i) => keys[i] === key)};
  });

  // The rates of a group are those of nearly all its amount, so that a
  // small forward away from the rest does not widen them
  const groups = sets.map(({forwards}) => ({
    ...summed(forwards),
    max_rate: rateAt(forwards, highShare),
    min_rate: rateAt(forwards, lowShare),
  }));

  // The forwards at unusual rates are in no group and are added up together
  const rest = sorted.filter((n, i) => keys[i] === undefined);

  const other = !rest.length ? [] : [{...summed(rest), is_other: true}];

  return {
    groups: groups.concat(other),
    median_rate: rateAt(sorted, medianShare),
  };
};

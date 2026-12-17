const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncMap = require('async/map');
const {formatTokens} = require('ln-sync');
const {getChainTransactions} = require('ln-accounting');
const {getNetwork} = require('ln-sync');
const moment = require('moment');
const {returnResult} = require('asyncjs-util');

const feesForSegment = require('./fees_for_segment');
const {getFiatRates} = require('./../balances');

const daysBetween = (a, b) => moment(a).diff(b, 'days') + 1;
const daysPerWeek = 7;
const defaultDays = 60;
const fiatOfTokens = (cents, tokens) => tokens / 1e8 * cents / 100;
const isDate = n => /^\d{4}(-(0[1-9]|1[0-2]))?(-(0[1-9]|[12][0-9]|3[01]))?$/.test(n);
const flatten = arr => [].concat(...arr);
const {floor} = Math;
const formatFiat = (amount, fiat) => `${amount.toFixed(2)} ${fiat}`;
const hoursCount = (a, b) => moment(a).diff(b, 'hours') + 1;
const hoursPerDay = 24;
const {isArray} = Array;
const {isInteger} = Number;
const minChartDays = 4;
const maxChartDays = 90;
const {now} = Date;
const parseDate = n => Date.parse(n);

/** Get Blockchain fees paid

  {
    [days]: <Chain Fees Paid Over Days Count Number>
    [end_date]: <End Date YYYY-MM-DD String>
    [fs]: {
      getFile: <Read File Contents Function> (path, cbk) => {}
      makeDirectory: <Make Directory Function> (path, cbk) => {}
      renameFile: <Rename File Function> (from, to, cbk) => {}
      writeFile: <Write File Contents Function> (path, contents, cbk) => {}
    }
    [is_fiat]: <Value Chain Fees in Fiat Bool>
    is_monochrome: <Omit Colors Bool>
    lnds: [<Authenticated LND API Object>]
    [logger]: <Winston Logger Object>
    [start_date]: <Start Date YYYY-MM-DD String>
  }

  @returns via cbk or Promise
  {
    data: [<Chain Fee Tokens or Fiat Amount Number>]
    description: <Chart Description String>
    title: <Chart Title String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isArray(args.lnds) || !args.lnds.length) {
          return cbk([400, 'ExpectedLndToGetChainFeesChart']);
        }

        // A days option that is given more than once is not a number
        if (args.days !== undefined && !isInteger(args.days)) {
          return cbk([400, 'ExpectedSingleDaysCountToGetChainFeesChart']);
        }

        // Exit early when there is no end date and no start date
        if (!args.end_date && !args.start_date) {
          return cbk();
        }

        if (!!args.days) {
          return cbk([400, 'ExpectedEitherDaysOrDatesToGetChainFeesChart']);
        }

        if (!!args.end_date && !args.start_date) {
          return cbk([400, 'ExpectedStartDateToRangeToEndDateForChainChart']);
        }

        if (!isDate(args.start_date)) {
          return cbk([400, 'ExpectedValidDateTypeForChainFeeChartStartDate']);
        }

        if (!moment(args.start_date).isValid()) {
          return cbk([400, 'ExpectedValidEndDateForReceivedChartEndDate']);
        }

        if (parseDate(args.start_date) > now()) {
          return cbk([400, 'ExpectedPastStartDateToGetChainFeesChart']);
        }

        // Exit early when there is no end date
        if (!args.end_date) {
          return cbk();
        }

        if (args.start_date > args.end_date) {
          return cbk([400, 'ExpectedStartDateBeforeEndDateForChainFeesChart']);
        }

        if (!isDate(args.end_date)) {
          return cbk([400, 'ExpectedValidDateFormatForChainFeeChartEndDate']);
        }

        if (!moment(args.end_date).isValid()) {
          return cbk([400, 'ExpectedValidEndDateForChainFeeChartEndDate']);
        }

        if (parseDate(args.end_date) > now()) {
          return cbk([400, 'ExpectedPastEndDateToGetChainFeesChart']);
        }

        return cbk();
      },

      // End date for chain transactions
      end: ['validate', ({}, cbk) => {
        if (!args.end_date) {
          return cbk();
        }

        return cbk(null, moment(args.end_date).endOf('day'));
      }],

      // Calculate the start date
      start: ['validate', ({}, cbk) => {
        if (!!args.start_date) {
          return cbk(null, moment(args.start_date));
        }

        return cbk(null, moment().subtract(args.days || defaultDays, 'days'));
      }],

      // Determine how many days to chart over
      days: ['validate', ({}, cbk) => {
        // Exit early when not using a date range
        if (!args.start_date) {
          return cbk(null, args.days || defaultDays);
        }

        return cbk(null, daysBetween(args.end_date, args.start_date));
      }],

      // Segment measure
      measure: ['days', ({days}, cbk) => {
        if (days > maxChartDays) {
          return cbk(null, 'week');
        } else if (days < minChartDays) {
          return cbk(null, 'hour');
        } else {
          return cbk(null, 'day');
        }
      }],

      // Get chain transactions
      getTransactions: ['start', ({start}, cbk) => {
        return asyncMap(args.lnds, (lnd, cbk) => {
          return getNetwork({lnd}, (err, res) => {
            if (!!err) {
              return cbk(err);
            }

            return getChainTransactions({
              lnd,
              after: start.toISOString(),
              network: res.network,
            },
            cbk);
          });
        },
        (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          return cbk(null, flatten(res.map(({transactions}) => transactions)));
        });
      }],

      // Total number of segments
      segments: ['days', 'end', 'measure', ({days, end, measure}, cbk) => {
        switch (measure) {
        case 'hour':
          // Exit early when using full days
          if (!args.start_date) {
            return cbk(null, hoursPerDay * days);
          }

          return cbk(null, hoursCount(end, args.start_date));

        case 'week':
          return cbk(null, floor(days / daysPerWeek));

        default:
          return cbk(null, days);
        }
      }],

      // Filter the transactions by date
      transactions: [
        'end',
        'getTransactions',
        'start',
        ({end, getTransactions, start}, cbk) =>
      {
        const transactions = getTransactions.filter(tx => {
          // Exit early when no fee was paid
          if (!tx.is_confirmed || !tx.fee) {
            return false;
          }

          // Exit early when the transaction is before the range start
          if (moment(tx.created_at).isBefore(start)) {
            return false;
          }

          // Exit early when the transaction is after the range end
          if (!!end && moment(tx.created_at).isAfter(end, 'day')) {
            return false;
          }

          return true;
        });

        return cbk(null, transactions);
      }],

      // Get the fiat rates at the times of the transactions
      getRates: ['transactions', ({transactions}, cbk) => {
        // Exit early when chain fees are not valued in fiat
        if (!args.is_fiat) {
          return cbk();
        }

        return getFiatRates({
          dates: transactions.map(n => n.created_at),
          fs: args.fs,
          lnds: args.lnds,
          logger: args.logger,
        },
        cbk);
      }],

      // Transactions with fees in fiat when valued in fiat
      valued: ['getRates', 'transactions', ({getRates, transactions}, cbk) => {
        // Exit early when chain fees are not valued in fiat
        if (!getRates) {
          return cbk(null, transactions);
        }

        return cbk(null, transactions.map((transaction, i) => {
          const {cents} = getRates.rates[i];

          return {
            created_at: transaction.created_at,
            fee: fiatOfTokens(cents, transaction.fee),
          };
        }));
      }],

      // Total paid
      total: ['valued', ({valued}, cbk) => {
        const paid = valued.reduce((sum, {fee}) => sum + fee, Number());

        return cbk(null, paid);
      }],

      // Payments activity aggregated
      sum: [
        'end',
        'measure',
        'segments',
        'valued',
        ({end, measure, segments, valued}, cbk) =>
      {
        return cbk(null, feesForSegment({
          measure,
          segments,
          end: !!end ? end.toISOString() : undefined,
          forwards: valued,
        }));
      }],

      // Summary description of the chain fees paid
      description: [
        'end',
        'getRates',
        'measure',
        'start',
        'sum',
        'total',
        asyncify(({end, getRates, measure, start, sum, total}) =>
      {
        const duration = `Chain fees paid in ${sum.fees.length} ${measure}s`;
        const since = `from ${start.calendar().toLowerCase()}`;
        const to = !!end ? ` to ${end.calendar().toLowerCase()}` : '';

        // Exit early when the total is a fiat amount
        if (!!getRates) {
          const paid = formatFiat(total, getRates.fiat);

          return `${duration} ${since}${to}. Total: ${paid}`;
        }

        const {display} = formatTokens({
          is_monochrome: args.is_monochrome,
          tokens: total,
        });

        return `${duration} ${since}${to}. Total: ${display}`;
      })],

      // Fees paid
      data: [
        'description',
        'getRates',
        'sum',
        ({description, getRates, sum}, cbk) =>
      {
        const data = sum.fees;

        // Fiat amounts are labeled with their fiat
        const fiat = !!getRates ? ` (${getRates.fiat})` : '';

        return cbk(null, {data, description, title: `Chain fees paid${fiat}`});
      }],
    },
    returnResult({reject, resolve, of: 'data'}, cbk));
  });
};

const asyncAuto = require('async/auto');
const asyncMap = require('async/map');
const {getPayment} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const {isArray} = Array;
const notFound = 404;

/** Check that a payment of a swap to recover was made from this node

  {
    ids: [<Swap Payment Hash Hex String>]
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
  }

  @returns via cbk or Promise
  {
    is_started: <A Swap Payment Is Paid Or In Flight From This Node Bool>
  }
*/
module.exports = ({ids, lnd, logger}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isArray(ids)) {
          return cbk([400, 'ExpectedPaymentIdsToCheckSwapPayments']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedLndToCheckSwapPayments']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedLoggerToCheckSwapPayments']);
        }

        return cbk();
      },

      // Look for the payments in the payments of this node
      getPayments: ['validate', ({}, cbk) => {
        return asyncMap(ids, (id, cbk) => {
          return getPayment({id, lnd}, (err, res) => {
            // Exit early when the payment was never made
            if (isArray(err) && err.slice().shift() === notFound) {
              return cbk(null, {is_started: false});
            }

            if (!!err) {
              return cbk(err);
            }

            // A payment that is paid or in flight started the swap
            return cbk(null, {is_started: !res.is_failed});
          });
        },
        cbk);
      }],

      // A swap is started when one of its payments was made
      started: ['getPayments', ({getPayments}, cbk) => {
        const isStarted = getPayments.some(n => n.is_started);

        // Exit early when a payment started the swap
        if (isStarted) {
          return cbk(null, {is_started: isStarted});
        }

        // The payments of a swap can be made from another wallet, which is
        // not seen here, so the swap is not stopped: there is only a warning
        logger.info({
          continuing_in_case_swap_was_paid_from_another_wallet: true,
          no_swap_payments_made_from_this_node: true,
        });

        return cbk(null, {is_started: isStarted});
      }],
    },
    returnResult({reject, resolve, of: 'started'}, cbk));
  });
};

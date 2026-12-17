const asyncAuto = require('async/auto');
const {getChannels} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const keyOf = (channel, htlc) => `${channel.id}/${htlc.payment}`;

/** Get the keys of the incoming HTLCs that are pending on the channels

  {
    lnd: <Authenticated LND API Object>
  }

  @returns via cbk or Promise
  {
    keys: [<Inbound Channel Id and Payment Index Key String>]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToGetPendingHtlcKeys']);
        }

        return cbk();
      },

      // Get the channels with their pending HTLCs
      getChannels: ['validate', ({}, cbk) => {
        return getChannels({lnd: args.lnd}, cbk);
      }],

      // Keys are made like the keys of held parts: channel id/payment index
      keys: ['getChannels', ({getChannels}, cbk) => {
        const keys = getChannels.channels.map(channel => {
          return channel.pending_payments
            .filter(n => !n.is_outgoing)
            .map(htlc => keyOf(channel, htlc));
        });

        return cbk(null, {keys: keys.flat()});
      }],
    },
    returnResult({reject, resolve, of: 'keys'}, cbk));
  });
};

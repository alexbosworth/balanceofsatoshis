const asyncAuto = require('async/auto');
const asyncDoUntil = require('async/doUntil');
const {returnResult} = require('asyncjs-util');

const restartDelayMs = 1000 * 30;

/** Poll for updates to a Telegram bot until the bot is stopped

  {
    bot: <Telegram Bot Object>
    logger: <Winston Logger Object>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.bot) {
          return cbk([400, 'ExpectedTelegramBotToPollForUpdates']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedLoggerToPollForUpdates']);
        }

        return cbk();
      },

      // Poll for updates, polling that fails is started again after a delay
      poll: ['validate', ({}, cbk) => {
        return asyncDoUntil(cbk => {
          // Polling goes on until the bot is stopped
          return args.bot.start().then(() => cbk(null, true), err => {
            // Telegram ends polling when it does not take the API key, or
            // when the key is used to poll for updates somewhere else
            args.logger.error({telegram_polling_failure: err});

            return setTimeout(() => cbk(null, false), restartDelayMs);
          });
        },
        (isStopped, cbk) => cbk(null, isStopped),
        cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};

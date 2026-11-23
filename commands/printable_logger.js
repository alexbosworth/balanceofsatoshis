const printableOutput = require('./printable_output');

/** Get a logger that removes terminal control characters from what it logs

  {
    logger: <Winston Logger Object>
  }

  @returns
  {
    logger: <Printable Output Logger Object>
  }
*/
module.exports = ({logger}) => {
  // The colors that are used in output are not control characters to remove
  const printable = output => {
    return printableOutput({output, is_keeping_colors: true}).printable;
  };

  return {
    logger: {
      debug: (...output) => logger.debug(...output.map(printable)),
      error: (...output) => logger.error(...output.map(printable)),
      info: (...output) => logger.info(...output.map(printable)),
      levels: logger.levels,
      transports: logger.transports,
      warn: (...output) => logger.warn(...output.map(printable)),
    },
  };
};

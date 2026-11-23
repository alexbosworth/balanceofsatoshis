const asEscape = n => `\\u${n.charCodeAt().toString(16).padStart(4, '0')}`;
const {stringify} = JSON;
const unprintable = /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const spacer = '  ';

/** Return an output result to a logger in a promise

  {
    logger: {
      error: <Log Error Function>
      info: <Log Info Function>
    }
    reject: <Reject Function>
    resolve: <Resolve Function>
  }

  @returns
  <Standard Callback Function> (err, res) => {}
*/
module.exports = ({logger, reject, resolve}) => {
  return (err, res) => {
    if (!!err) {
      logger.error(err);

      return reject();
    }

    const json = stringify(res, null, spacer);

    // Exit early when there is no result value to output as JSON
    if (json === undefined) {
      return resolve();
    }

    // Control characters are escaped so that the values are not changed
    logger.info(json.replace(unprintable, asEscape));

    return resolve();
  };
};

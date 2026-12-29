// One-time manual send of the Solaire stock image (Dec 29, 4 PM). Sends once only, then does nothing; removed right after.
const S = require("./stock-update");
const O = require("./once");
exports.handler = async (event) => {
  if (!(await O.claim(event, "stock-update once " + __filename))) return { statusCode: 200, body: "already sent" };
  return S.handler({ ...(event || {}), queryStringParameters: { test: "1" } });
};

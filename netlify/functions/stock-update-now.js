// Send the Solaire stock image right now (manual test of the scheduled stock-update). Only posts to the Cash Count Updates group.
const S = require("./stock-update");
exports.handler = (event) => S.handler({ ...(event || {}), queryStringParameters: { ...((event && event.queryStringParameters) || {}), test: "1" } });

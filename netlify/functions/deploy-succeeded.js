// Runs after every successful deploy. It used to hold one-time re-posts (e.g. the Dec 11 Solaire "Handover OK"), but because
// it runs on EVERY deploy, a re-post repeated each time new code was pushed (Dec 11, 11:06 AM and 12:03 PM). It now does
// nothing. A one-time post must not be put here again unless it also checks that it was already sent.
exports.handler = async () => ({ statusCode: 200, body: "nothing to do" });

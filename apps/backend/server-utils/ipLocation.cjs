// "City, Country" for the events log (audit P-02). Off unless ENABLE_IP_GEOLOCATION=true.
// When on, each address is looked up at most once a day (it was looked up for every logged
// action), and private or local addresses are never sent out.

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;

const PRIVATE = [
  /^0\.0\.0\.0$/, /^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./,
  /^::1$/, /^::$/, /^f[cd][0-9a-f]{2}:/i, /^fe80:/i, /^::ffff:(127|10|192\.168)\./i,
];
const isPrivateAddress = (ip) => !ip || PRIVATE.some((re) => re.test(String(ip).trim()));

function createIpLocator({ enabled, lookup, now = () => Date.now() }) {
  const cache = new Map();
  return async function locate(ip) {
    if (!enabled || isPrivateAddress(ip)) return 'Local/Unknown';
    const hit = cache.get(ip);
    if (hit && hit.expires > now()) return hit.value;
    let value = 'Unknown';
    try {
      value = (await lookup(ip)) || 'Unknown';
    } catch (error) {
      console.warn('IP geolocation failed:', error.message);
    }
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
    cache.set(ip, { value, expires: now() + DAY_MS });
    return value;
  };
}

module.exports = { createIpLocator, isPrivateAddress };

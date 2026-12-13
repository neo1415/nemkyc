/**
 * The one place provider prices live (Naira).
 *
 * - NIN (Datapro) and CAC (VerifyData): NIN_VERIFICATION_COST / CAC_VERIFICATION_COST, default ₦100.
 * - Document AI: DOCUMENT_AI_COST_PER_PAGE, no default (see documentAiUsage.cjs).
 * - LEGACY_TARIFF: the price older usage rows were written with before they stored their own cost;
 *   used only to read those rows, never to price a new call.
 *
 * Usage rows store the cost of the call when it is made (apiUsageTracker.callCost), so a tariff
 * change applies from then on and never rewrites history. Nothing else in the backend may hard-code
 * a price: the provider clients, the cache and the bulk "cost saved" figures all read it from here.
 */

const LEGACY_TARIFF = Object.freeze({ datapro: 100, verifydata: 100 });

/**
 * Load API costs from environment variables with defaults
 * @returns {Object} Cost configuration
 */
// A configured price, or the default when it is unset or not a number. 0 is a valid price.
const price = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

function loadCostConfig() {
  return {
    NIN: price(process.env.NIN_VERIFICATION_COST, 100), // Datapro NIN lookup
    BVN: price(process.env.BVN_VERIFICATION_COST, 50),
    CAC: price(process.env.CAC_VERIFICATION_COST, 100), // VerifyData CAC lookup
    currency: process.env.COST_CURRENCY || 'NGN'
  };
}

/**
 * Format currency value according to currency code
 * @param {number} amount - The amount to format
 * @param {string} currency - Currency code (e.g., 'NGN', 'USD')
 * @returns {string} Formatted currency string
 */
function formatCurrency(amount, currency) {
  // Handle invalid amounts
  if (typeof amount !== 'number' || isNaN(amount)) {
    amount = 0;
  }

  // Round to 2 decimal places
  const rounded = Math.round(amount * 100) / 100;

  // Format based on currency
  switch (currency) {
    case 'NGN':
      return `₦${rounded.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'USD':
      return `$${rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'EUR':
      return `€${rounded.toLocaleString('en-EU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'GBP':
      return `£${rounded.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    default:
      return `${currency} ${rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}

/**
 * Calculate estimated cost for verification batch
 * @param {Object} counts - Breakdown of identity types to verify
 * @param {number} counts.nin - Number of NIN verifications (default: 0)
 * @param {number} counts.bvn - Number of BVN verifications (default: 0)
 * @param {number} counts.cac - Number of CAC verifications (default: 0)
 * @returns {Object} Cost estimate with total and breakdown
 * @property {number} totalCost - Total cost in configured currency
 * @property {string} currency - Currency code
 * @property {string} formattedTotal - Formatted total cost string
 * @property {Object} breakdown - Cost per identity type
 * @property {number} breakdown.nin - Cost for NIN verifications
 * @property {number} breakdown.bvn - Cost for BVN verifications
 * @property {number} breakdown.cac - Cost for CAC verifications
 * @property {Object} formattedBreakdown - Formatted cost strings per identity type
 */
function calculateCost(counts = {}) {
  // Load cost configuration
  const config = loadCostConfig();

  // Extract counts with defaults
  const ninCount = parseInt(counts.nin) || 0;
  const bvnCount = parseInt(counts.bvn) || 0;
  const cacCount = parseInt(counts.cac) || 0;

  // Validate counts are non-negative
  if (ninCount < 0 || bvnCount < 0 || cacCount < 0) {
    throw new Error('Identity counts must be non-negative');
  }

  // Calculate costs per identity type
  const ninCost = ninCount * config.NIN;
  const bvnCost = bvnCount * config.BVN;
  const cacCost = cacCount * config.CAC;

  // Calculate total
  const totalCost = ninCost + bvnCost + cacCost;

  return {
    totalCost,
    currency: config.currency,
    formattedTotal: formatCurrency(totalCost, config.currency),
    breakdown: {
      nin: ninCost,
      bvn: bvnCost,
      cac: cacCost
    },
    formattedBreakdown: {
      nin: formatCurrency(ninCost, config.currency),
      bvn: formatCurrency(bvnCost, config.currency),
      cac: formatCurrency(cacCost, config.currency)
    }
  };
}

/** Price of one billable lookup for a provider ('datapro' -> NIN, 'verifydata' -> CAC), else 0. */
function providerTariff(apiProvider) {
  const config = loadCostConfig();
  if (apiProvider === 'datapro') return config.NIN;
  if (apiProvider === 'verifydata') return config.CAC;
  return 0;
}

/** Price of one billable lookup by identity type ('NIN' | 'CAC' | 'BVN'); NIN when unknown. */
function identityTariff(verificationType) {
  const config = loadCostConfig();
  return config[String(verificationType || '').toUpperCase()] || config.NIN;
}

module.exports = {
  LEGACY_TARIFF,
  providerTariff,
  identityTariff,
  calculateCost,
  formatCurrency,
  loadCostConfig
};

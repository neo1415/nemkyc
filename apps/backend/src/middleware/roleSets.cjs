// Which roles each API guard admits (audit L-13). Kept free of dependencies so the frontend's
// access table (src/config/staffAccess.ts) can be checked against it in a test.
const ROLE_SETS = Object.freeze({
  superAdmin: Object.freeze(['super admin']),
  admin: Object.freeze(['admin', 'super admin']),
  compliance: Object.freeze(['compliance', 'admin', 'super admin']),
  claims: Object.freeze(['claims', 'compliance', 'admin', 'super admin']),
  brokerOrAdmin: Object.freeze(['broker', 'compliance', 'admin', 'super admin']),
});

module.exports = { ROLE_SETS };

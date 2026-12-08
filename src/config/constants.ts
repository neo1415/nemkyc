/**
 * Application Constants
 * Centralized configuration for the application
 */

// API Configuration
// ✅ Default to localhost for development, production URL should be in .env.production
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

// Environment
export const IS_PRODUCTION = import.meta.env.VITE_NODE_ENV === 'production';
export const IS_DEVELOPMENT = import.meta.env.VITE_NODE_ENV === 'development';

// API Endpoints
export const API_ENDPOINTS = {
  // Auth
  CSRF_TOKEN: '/csrf-token',
  EXCHANGE_TOKEN: '/api/exchange-token',
  REGISTER: '/api/register',
  
  // Forms
  SUBMIT_FORM: '/api/submit-form',
  FORMS: '/api/forms',
  
  // Email
  SEND_TO_USER: '/send-to-user',
  SEND_TO_ADMIN_CLAIMS: '/send-to-admin-and-claims',
  SEND_TO_ADMIN_COMPLIANCE: '/send-to-admin-and-compliance',
  
  // Events
  EVENTS_LOGS: '/api/events-logs',
  
  // MFA
  MFA_STATUS: '/api/auth/mfa-status',
} as const;

// Request Configuration
export const REQUEST_CONFIG = {
  TIMEOUT: 30000, // 30 seconds
  MAX_RETRIES: 3,
  RETRY_DELAY: 1000, // 1 second
} as const;

// File Upload Configuration
// The single source of truth lives in ./filePolicy.ts; this re-export keeps the
// historical import path working.
export { FILE_UPLOAD } from './filePolicy';

// Form Configuration
export const FORM_CONFIG = {
  AUTO_SAVE_DELAY: 1000, // 1 second
  // Saved form drafts are deleted this many days after the last change (owner decision pending).
  DRAFT_EXPIRY_DAYS: 30,
} as const;

// Admin Roles
export const ADMIN_ROLES = ['super admin', 'admin', 'compliance', 'claims'] as const;

// Role Mappings
export const ROLE_MAPPINGS = {
  'superadmin': 'super admin',
  'super-admin': 'super admin',
  'super_admin': 'super admin',
  'super admin': 'super admin',
  'admin': 'admin',
  'compliance': 'compliance',
  'claims': 'claims',
  'default': 'default',
  'user': 'default',
  'regular': 'default',
} as const;

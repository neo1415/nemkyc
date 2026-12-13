/**
 * Identity Collection System Types
 * 
 * This module contains all TypeScript interfaces for the Identity Collection System
 * which enables NEM Insurance to collect missing NIN/CAC information from legacy customers.
 * 
 * Key design: Dynamic schema support - accepts any CSV/Excel structure and preserves
 * all original columns while adding verification tracking.
 */

// ========== Status Enums ==========

/**
 * Status of an identity entry
 */
export type EntryStatus = 
  | 'pending'              // Entry created, no link sent yet
  | 'link_sent'            // Verification link sent via email
  | 'verified'             // Identity verified successfully
  | 'verification_failed'  // Verification failed due to field mismatch
  | 'failed'               // Verification failed after max attempts
  | 'email_failed';        // Email sending failed

/**
 * Type of identity verification requested
 */
export type VerificationType = 'NIN' | 'CAC';

/**
 * Type of activity log action
 */
export type ActivityAction = 
  | 'list_created'
  | 'list_deleted'
  | 'links_sent'
  | 'link_resent'
  | 'verification_success'
  | 'verification_failed'
  | 'export_generated';

/**
 * Type of actor performing an action
 */
export type ActorType = 'admin' | 'customer' | 'system';

// ========== Firestore Document Interfaces ==========

/**
 * Identity list document stored in Firestore
 * Collection: identity-lists
 * 
 * Represents an uploaded file converted to a customer list.
 * Preserves the original schema (column names) for dynamic table display.
 */
export interface IdentityList {
  id: string;
  name: string;                  // Admin-provided name for the list
  
  // Schema info (preserves original file structure)
  columns: string[];             // Original column names in order
  emailColumn: string;           // Which column contains email addresses
  nameColumns?: NameColumns;     // Auto-detected name columns
  policyColumn?: string;         // Auto-detected policy number column
  
  // Template info
  listType?: ListType;           // Type of list (individual, corporate, flexible)
  uploadMode?: UploadMode;       // Upload mode used (template, flexible)
  
  // Statistics
  totalEntries: number;
  verifiedCount: number;
  pendingCount: number;
  failedCount: number;
  linkSentCount: number;
  
  // Metadata
  createdBy: string;             // Admin UID
  createdAt: Date;
  updatedAt: Date;
  originalFileName: string;
}

/**
 * Identity entry document stored in Firestore
 * Collection: identity-entries
 * 
 * Represents a single row from the uploaded file.
 * The `data` field contains ALL original columns dynamically.
 */
export interface IdentityEntry {
  id: string;
  listId: string;                // Reference to parent list
  
  // Original data (dynamic - all columns from uploaded file)
  data: Record<string, any>;     // { "Column A": "value", "Column B": "value", ... }
  
  // Extracted fields
  email: string;                 // From the detected/selected email column
  displayName?: string;          // Combined name from name columns
  policyNumber?: string;         // Extracted policy number if available (required for IES integration)
  
  // Enhanced identity fields (Requirement 18)
  // Stored encrypted. The API returns them masked, last four characters only ("*******8901").
  // The same columns inside `data` are masked too (audit S-10).
  bvn?: string;                  // Bank Verification Number (required for Individual)
  nin?: string;                  // National Identification Number (optional - pre-filled or verified)
  cac?: string;                  // Corporate Affairs Commission number (optional - pre-filled or verified)
  
  // Corporate-specific fields (Requirement 18)
  registrationNumber?: string;   // Company registration number (required for Corporate)
  registrationDate?: string;     // Company registration date (required for Corporate)
  businessAddress?: string;      // Company business address (required for Corporate)
  
  // Verification tracking
  verificationType?: VerificationType;
  status: EntryStatus;
  
  // Verification link. The token itself is never sent to the browser (audit S-10).
  tokenExpiresAt?: Date;
  
  // Verification results (appended data)
  cacCompanyName?: string;       // Verified company name for CAC
  verifiedAt?: Date;
  
  // Verification details (Requirement 18.9)
  verificationDetails?: {
    fieldsValidated: string[];   // Which fields were checked during verification
    failedFields?: string[];     // Which fields didn't match (for debugging)
    failureReason?: string;      // Human-readable error message
  };
  
  // Tracking
  linkSentAt?: Date;
  resendCount: number;
  verificationAttempts: number;
  lastAttemptAt?: Date;
  lastAttemptError?: string;
  
  // Duplicate tracking (Requirement 1.3, 1.4)
  isDuplicateOf?: string;        // Entry ID of original verification if this is a duplicate
  duplicateDetectedAt?: Date;    // When the duplicate was detected
  duplicateSkippedBy?: string;   // User ID who triggered the operation that skipped this duplicate
  skipReason?: string;           // Reason for skipping (e.g., 'already_verified', 'invalid_format')
  skipDetails?: {                // Additional context for skip
    originalListId?: string;     // List ID where original verification occurred
    originalListName?: string;   // Name of the list where original verification occurred
    originalVerificationDate?: Date; // When the original verification happened
    originalBroker?: string;     // Broker who performed original verification
    originalResult?: any;        // Original verification result data
  };
  
  // Metadata
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Activity log entry document stored in Firestore
 * Collection: identity-logs
 */
export interface ActivityLog {
  id: string;
  listId: string;
  entryId?: string;              // Optional - for entry-specific actions
  
  action: ActivityAction;
  
  details: {
    // Common fields
    count?: number;              // For bulk actions (e.g., "sent 50 emails")
    email?: string;              // For individual actions
    error?: string;              // For failures
    verificationType?: VerificationType;
    
    // List creation fields
    name?: string;               // List name
    entryCount?: number;         // Number of entries
    columns?: string[];          // Column names
    emailColumn?: string;        // Email column name
    originalFileName?: string;   // Original file name
    createdBy?: string;          // Admin email who created
    
    // List deletion fields
    entriesDeleted?: number;     // Number of entries deleted
    deletedBy?: string;          // Admin email who deleted
    
    // Links sent fields
    totalSelected?: number;      // Total entries selected
    sent?: number;               // Successfully sent count
    failed?: number;             // Failed count
    sentBy?: string;             // Admin email who sent
    
    // Resend fields
    resendCount?: number;        // Number of times resent
    resentBy?: string;           // Admin email who resent
    
    // Export fields
    exportedBy?: string;         // Admin email who exported
    filename?: string;           // Export filename
    
    // Verification fields
    attemptsRemaining?: number;  // Remaining verification attempts
  };
  
  actorType: ActorType;
  actorId?: string;              // Admin UID or customer IP
  
  timestamp: Date;
  ipAddress?: string;
}

// ========== Frontend/API Interfaces ==========

/**
 * Summary view of a list for the dashboard
 */
export interface ListSummary {
  id: string;
  name: string;
  listType?: ListType;           // Type of list (individual, corporate, flexible) - optional for backward compatibility
  totalEntries: number;
  verifiedCount: number;
  pendingCount: number;
  failedCount: number;
  linkSentCount: number;
  progress: number;              // Percentage (0-100)
  createdAt: Date;
  originalFileName: string;
}

/**
 * Full list details including schema
 */
export interface ListDetails extends IdentityList {
  // Inherited from IdentityList
}

/**
 * Public entry info returned to customers via token validation
 */
export interface PublicEntryInfo {
  name?: string;                 // Extracted from data if available
  policyNumber?: string;         // Extracted from data if available
  verificationType: VerificationType;
  expiresAt: Date;
  // Enhanced fields for field-level validation display (Requirement 20.1, 20.2, 20.4, 20.5)
  firstName?: string;            // For NIN verification
  lastName?: string;             // For NIN verification
  email?: string;                // For NIN verification
  dateOfBirth?: string;          // For NIN verification
  companyName?: string;          // For CAC verification
  registrationNumber?: string;   // For CAC verification
  registrationDate?: string;     // For CAC verification
}

/**
 * Result of file parsing
 */
export interface FileParseResult {
  columns: string[];             // All column names in order
  rows: Record<string, any>[];   // All rows with original data
  detectedEmailColumn: string | null;  // Auto-detected email column or null
  detectedNameColumns?: NameColumns;   // Auto-detected name columns
  detectedPolicyColumn?: string | null; // Auto-detected policy column
  detectedBVNColumn?: string | null;    // Auto-detected BVN column (Requirement 18.10)
  detectedRegistrationNumberColumn?: string | null; // Auto-detected registration number column (Requirement 18.10)
  detectedRegistrationDateColumn?: string | null;   // Auto-detected registration date column (Requirement 18.10)
  detectedBusinessAddressColumn?: string | null;    // Auto-detected business address column (Requirement 18.10)
  detectedFileType?: FileType;   // Auto-detected file type (corporate/individual)
  totalRows: number;
  dataQualityWarnings?: DataQualityWarning[]; // Warnings about data formatting corrections (Requirement 28)
}

/**
 * Data quality warning for Excel formatting issues
 * Requirements: 28.1, 28.2
 */
export interface DataQualityWarning {
  type: 'date_converted' | 'phone_corrected';
  column: string;
  rowIndex: number;
  originalValue: any;
  correctedValue: any;
  message: string;
}

/**
 * Auto-detected name columns from file parsing
 * Used to build displayName for each entry
 */
export interface NameColumns {
  firstName?: string;            // Column name for first name
  middleName?: string;           // Column name for middle name
  lastName?: string;             // Column name for last name
  fullName?: string;             // Column name for full/combined name
  insured?: string;              // Column name for insured name
  companyName?: string;          // Column name for company/corporate name
}

/**
 * File type detection result
 * Corporate files have company names, directors, etc.
 * Individual files have first/last names
 */
export type FileType = 'corporate' | 'individual' | 'unknown';

/**
 * Upload mode for file processing
 * Template mode enforces specific column requirements
 * Flexible mode accepts any structure (legacy behavior)
 */
export type UploadMode = 'template' | 'flexible';

/**
 * List type for template-based uploads
 * Determines which template schema was used
 */
export type ListType = 'individual' | 'corporate' | 'flexible';

/**
 * Template validation result
 */
export interface TemplateValidationResult {
  valid: boolean;
  detectedType?: 'individual' | 'corporate';
  missingColumns: string[];
  errors: string[];
}

// ========== API Request/Response Types ==========

/**
 * Request body for creating a new list
 */
export interface CreateListRequest {
  name: string;
  columns: string[];
  emailColumn: string;
  entries: Record<string, any>[];
  originalFileName: string;
  listType?: ListType;           // Type of list (individual, corporate, flexible)
  uploadMode?: UploadMode;       // Upload mode used (template, flexible)
}

/**
 * Response from list creation
 */
export interface CreateListResponse {
  listId: string;
  entryCount: number;
}

/**
 * Query parameters for listing entries
 */
export interface ListEntriesQuery {
  status?: EntryStatus;
  search?: string;
  page?: number;
  limit?: number;
}

/**
 * Response from listing entries
 */
export interface ListEntriesResponse {
  entries: IdentityEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * Request body for sending verification links
 */
export interface SendLinksRequest {
  entryIds: string[];
  verificationType: VerificationType;
}

/**
 * Response from sending verification links
 */
export interface SendLinksResponse {
  sent: number;
  failed: number;
  errors: SendError[];
}

/**
 * Error details for failed email sends
 */
export interface SendError {
  entryId: string;
  email: string;
  error: string;
}

/**
 * Response from resending a verification link
 */
export interface ResendLinkResponse {
  success: boolean;
  newExpiresAt: Date;
  resendCount: number;
  warning?: string;              // Warning if resendCount > 3
}

/**
 * Response from token validation
 */
export interface TokenValidationResponse {
  valid: boolean;
  entryInfo?: PublicEntryInfo;
  expired?: boolean;
  used?: boolean;
}

/**
 * Request body for verification submission
 */
export interface VerificationSubmitRequest {
  identityNumber: string;
  companyName?: string;          // Required for CAC verification
}

/**
 * Response from verification submission
 */
export interface VerificationSubmitResponse {
  success: boolean;
  error?: string;
  attemptsRemaining?: number;
}

/**
 * Query parameters for activity logs
 */
export interface ListActivityQuery {
  action?: ActivityAction;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

/**
 * Response from listing activity logs
 */
export interface ListActivityResponse {
  logs: ActivityLog[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ========== Email Template Types ==========

/**
 * Data for verification email template (new Identity Collection System)
 */
export interface VerificationEmailData {
  recipientName?: string;        // From entry data if available
  verificationUrl: string;
  expirationDate: string;
  verificationType: VerificationType;
}

/**
 * Data for legacy remediation email template
 * Used by the original remediation system with policy/broker info
 */
export interface LegacyVerificationEmailData {
  customerName: string;
  policyNumber: string;
  brokerName: string;
  verificationUrl: string;
  expirationDate: string;
}

// ========== Legacy Type Aliases (for backward compatibility) ==========
// These can be removed once all code is migrated

export type RemediationBatchStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';
export type RemediationRecordStatus = EntryStatus | 'email_sent' | 'link_expired' | 'review_required' | 'approved' | 'rejected';
export type IdentityType = 'individual' | 'corporate';

export interface RemediationBatch extends Omit<IdentityList, 'columns' | 'emailColumn'> {
  status: RemediationBatchStatus;
  description?: string;
  expirationDays: number;
  totalRecords: number;
  pendingCount: number;
  emailSentCount: number;
  verifiedCount: number;
  failedCount: number;
  reviewRequiredCount: number;
}

export interface RemediationRecord extends Omit<IdentityEntry, 'data' | 'nin' | 'cac' | 'cacCompanyName' | 'status'> {
  status: RemediationRecordStatus;
  batchId: string;
  customerName: string;
  phone?: string;
  policyNumber: string;
  brokerName: string;
  identityType: IdentityType;
  existingName?: string;
  existingDob?: string;
  tokenUsedAt?: Date;
  emailSentAt?: Date;
  emailError?: string;
  submittedIdentityNumber?: string;
  submittedCompanyName?: string;
  verificationResponse?: Record<string, unknown>;
  nameMatchScore?: number;
  reviewedBy?: string;
  reviewedAt?: Date;
  reviewComment?: string;
}

export interface BatchSummary extends ListSummary {
  status: RemediationBatchStatus;
  /** The remediation API sends the record count as `totalRecords`. */
  totalRecords: number;
  reviewRequiredCount?: number;
  emailSentCount?: number;
  /** How many days an emailed link works. */
  expirationDays?: number;
}

export interface PublicRecordInfo extends PublicEntryInfo {
  customerName: string;
  policyNumber: string;
  brokerName: string;
  identityType: IdentityType;
}

/** One row of an uploaded remediation spreadsheet, after checking (BatchUploadDialog). */
export interface ParsedUploadRow {
  customerName: string;
  email: string;
  phone?: string;
  policyNumber: string;
  brokerName: string;
  identityType: IdentityType;
  existingName?: string;
  existingDob?: string;
  isValid: boolean;
  errors: string[];
  rowNumber: number;
}

/** Actions written to the remediation audit log by `apps/backend/src/routes/remediation.cjs`. */
export type AuditLogAction =
  | 'batch_created' | 'batch_deleted' | 'emails_sent' | 'link_generated' | 'link_resent'
  | 'verification_attempted' | 'verification_success' | 'verification_failed'
  | 'record_approved' | 'record_rejected' | 'export_generated';

export type AuditActorType = 'admin' | 'customer' | 'system';

export interface RemediationAuditLog {
  id: string;
  action: AuditLogAction;
  actorType: AuditActorType;
  actorId?: string;
  batchId?: string;
  recordId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  timestamp: unknown;
}

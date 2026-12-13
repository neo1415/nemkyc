/**
 * Property-Based Tests for File Parser
 * 
 * Feature: identity-remediation
 * Property 1: Column Preservation
 * Property 2: Email Auto-Detection
 * 
 * Tests that the file parser correctly:
 * - Preserves all original column names in their exact order
 * - Auto-detects email columns by finding columns containing "email" (case-insensitive)
 * 
 * **Validates: Requirements 1.2, 1.3**
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { detectEmailColumn } from '../../utils/fileParser';

describe('Feature: identity-remediation, Property 1: Column Preservation', () => {
  /**
   * Property: Column Order Preservation
   * For any array of column names, detectEmailColumn should not modify the original array
   */
  it('should not modify the original columns array', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 50 }), { minLength: 1, maxLength: 20 }),
        (columns) => {
          const originalColumns = [...columns];
          detectEmailColumn(columns);
          
          // Original array should be unchanged
          expect(columns).toEqual(originalColumns);
          expect(columns.length).toBe(originalColumns.length);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Column Names Preserved Exactly
   * For any column names including special characters, the detection should work
   * without altering the column names
   */
  it('should preserve column names with special characters', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ minLength: 1, maxLength: 30 }),
          { minLength: 1, maxLength: 15 }
        ),
        (columns) => {
          const originalColumns = [...columns];
          detectEmailColumn(columns);
          
          // Each column name should be exactly preserved
          for (let i = 0; i < columns.length; i++) {
            expect(columns[i]).toBe(originalColumns[i]);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Empty Array Handling
   * For an empty columns array, detectEmailColumn should return null
   */
  it('should return null for empty columns array', () => {
    const result = detectEmailColumn([]);
    expect(result).toBeNull();
  });
});

describe('Feature: identity-remediation, Property 2: Email Auto-Detection', () => {
  /**
   * Property: Exact "email" Match Detection (Case-Insensitive)
   * For any columns array containing a column that is exactly "email" (any case),
   * that column should be detected
   */
  it('should detect exact "email" column regardless of case', () => {
    const emailVariants = ['email', 'Email', 'EMAIL', 'eMail', 'eMAIL', 'EmAiL'];
    
    fc.assert(
      fc.property(
        fc.constantFrom(...emailVariants),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('email')), { minLength: 0, maxLength: 10 }),
        fc.integer({ min: 0, max: 10 }),
        (emailColumn, otherColumns, insertPosition) => {
          // Insert email column at a random position
          const columns = [...otherColumns];
          const pos = Math.min(insertPosition, columns.length);
          columns.splice(pos, 0, emailColumn);
          
          const detected = detectEmailColumn(columns);
          
          // Should detect the email column
          expect(detected).toBe(emailColumn);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Columns Starting/Ending with "email" Detection
   * For any column starting or ending with "email" (case-insensitive),
   * it should be detected if no exact match exists
   */
  it('should detect columns starting or ending with "email"', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('email_address', 'Email_Address', 'EMAIL_ID', 'user_email', 'User_Email', 'customerEmail', 'primary_email'),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('email')), { minLength: 0, maxLength: 10 }),
        (emailColumn, otherColumns) => {
          const columns = [emailColumn, ...otherColumns];
          
          const detected = detectEmailColumn(columns);
          
          // Should detect the email column
          expect(detected).toBe(emailColumn);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Columns Containing "email" Detection
   * For any column containing "email" (case-insensitive),
   * it should be detected if no exact or prefix/suffix match exists
   */
  it('should detect columns containing "email" anywhere', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('contact_email_address', 'myEmailField', 'the_EMAIL_column', 'xemailx'),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('email')), { minLength: 0, maxLength: 10 }),
        (emailColumn, otherColumns) => {
          const columns = [emailColumn, ...otherColumns];
          
          const detected = detectEmailColumn(columns);
          
          // Should detect the email column
          expect(detected).toBe(emailColumn);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: First Email Column Detection (Left to Right)
   * For any columns array with multiple email-containing columns,
   * the first one (leftmost) should be detected
   */
  it('should detect the first email column when multiple exist', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('email', 'Email', 'EMAIL'),
        fc.constantFrom('secondary_email', 'backup_email', 'other_email'),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('email')), { minLength: 0, maxLength: 5 }),
        (firstEmail, secondEmail, otherColumns) => {
          // First email column should be detected
          const columns = [firstEmail, ...otherColumns, secondEmail];
          
          const detected = detectEmailColumn(columns);
          
          expect(detected).toBe(firstEmail);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Exact Match Priority
   * For any columns array with both exact "email" and partial matches,
   * the exact match should be prioritized
   */
  it('should prioritize exact "email" match over partial matches', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('email', 'Email', 'EMAIL'),
        fc.constantFrom('email_address', 'user_email', 'contact_email'),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('email')), { minLength: 0, maxLength: 5 }),
        (exactEmail, partialEmail, otherColumns) => {
          // Put partial match first, exact match later
          const columns = [partialEmail, ...otherColumns, exactEmail];
          
          const detected = detectEmailColumn(columns);
          
          // Should detect the exact match, not the partial
          expect(detected).toBe(exactEmail);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: No Email Column Returns Null
   * For any columns array without any column containing "email",
   * detectEmailColumn should return null
   */
  it('should return null when no email column exists', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ minLength: 1, maxLength: 30 }).filter(s => !s.toLowerCase().includes('email')),
          { minLength: 1, maxLength: 15 }
        ),
        (columns) => {
          const detected = detectEmailColumn(columns);
          
          expect(detected).toBeNull();
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Detected Column Exists in Original Array
   * For any columns array, if a column is detected, it must exist in the original array
   */
  it('should only return columns that exist in the input array', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 30 }), { minLength: 1, maxLength: 15 }),
        (columns) => {
          const detected = detectEmailColumn(columns);
          
          if (detected !== null) {
            expect(columns).toContain(detected);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Detection is Deterministic
   * For any columns array, calling detectEmailColumn multiple times
   * should always return the same result
   */
  it('should return consistent results for the same input', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 30 }), { minLength: 1, maxLength: 15 }),
        (columns) => {
          const result1 = detectEmailColumn(columns);
          const result2 = detectEmailColumn(columns);
          const result3 = detectEmailColumn(columns);
          
          expect(result1).toBe(result2);
          expect(result2).toBe(result3);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Start/End Priority Over Contains
   * For columns where one starts/ends with "email" and another just contains it,
   * the start/end match should be prioritized
   */
  it('should prioritize columns starting/ending with "email" over those just containing it', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('email_address', 'user_email', 'emailField'),
        fc.constantFrom('myemailcontact', 'xemailx', 'theemailfield'),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('email')), { minLength: 0, maxLength: 5 }),
        (startEndEmail, containsEmail, otherColumns) => {
          // Put contains match first, start/end match later
          const columns = [containsEmail, ...otherColumns, startEndEmail];
          
          const detected = detectEmailColumn(columns);
          
          // Should detect the start/end match, not the contains match
          expect(detected).toBe(startEndEmail);
        }
      ),
      { numRuns: 100 }
    );
  });
});


import { detectFileType, detectNameColumns, buildDisplayName, isEmptyValue, getCleanValue } from '../../utils/fileParser';

describe('Feature: identity-remediation, Property 3: File Type Detection (Corporate vs Individual)', () => {
  /**
   * Property: Corporate File Detection
   * Files with director columns, company name, RC number should be detected as corporate
   */
  it('should detect corporate files by director columns', () => {
    const corporateColumns = [
      ['Director 1', 'Director 2', 'Company Name', 'Email'],
      ['director_name', 'director_1', 'company', 'email'],
      ['DIRECTOR', 'RC Number', 'Business Name', 'contact_email'],
    ];
    
    for (const columns of corporateColumns) {
      const result = detectFileType(columns);
      expect(result).toBe('corporate');
    }
  });

  it('should detect corporate files by company name columns', () => {
    const corporateColumns = [
      ['Company Name', 'Registration Number', 'Email'],
      ['company_name', 'cac_number', 'email'],
      ['CompanyName', 'RC_Number', 'contact'],
    ];
    
    for (const columns of corporateColumns) {
      const result = detectFileType(columns);
      expect(result).toBe('corporate');
    }
  });

  /**
   * Property: Individual File Detection
   * Files with firstName, lastName, middleName should be detected as individual
   */
  it('should detect individual files by first/last name columns', () => {
    const individualColumns = [
      ['First Name', 'Last Name', 'Email', 'Policy Number'],
      ['firstName', 'lastName', 'middleName', 'email'],
      ['first_name', 'surname', 'other_name', 'contact_email'],
      ['FIRST', 'LAST', 'MIDDLE', 'EMAIL'],
    ];
    
    for (const columns of individualColumns) {
      const result = detectFileType(columns);
      expect(result).toBe('individual');
    }
  });

  /**
   * Property: Unknown File Type
   * Files without clear indicators should return 'unknown'
   */
  it('should return unknown for ambiguous files', () => {
    const ambiguousColumns = [
      ['Name', 'Email', 'Phone'],
      ['Insured', 'Policy', 'Amount'],
      ['ID', 'Value', 'Date'],
    ];
    
    for (const columns of ambiguousColumns) {
      const result = detectFileType(columns);
      expect(result).toBe('unknown');
    }
  });

  /**
   * Property: Corporate Score Beats Individual Score
   * When both indicators exist, the higher score wins
   */
  it('should prioritize corporate when corporate indicators are stronger', () => {
    // Director + Company Name = 6 points corporate
    // vs just "name" which doesn't score for individual
    const columns = ['Director 1', 'Company Name', 'Name', 'Email'];
    const result = detectFileType(columns);
    expect(result).toBe('corporate');
  });

  it('should prioritize individual when individual indicators are stronger', () => {
    // First Name + Last Name + Middle Name = 8 points individual
    // vs just "business" = 1 point corporate
    const columns = ['First Name', 'Last Name', 'Middle Name', 'Business Type', 'Email'];
    const result = detectFileType(columns);
    expect(result).toBe('individual');
  });
});

describe('Feature: identity-remediation, Property 4: Name Column Detection by File Type', () => {
  /**
   * Property: Corporate files should detect companyName
   */
  it('should detect companyName for corporate files', () => {
    const columns = ['Director 1', 'Company Name', 'Email', 'RC Number'];
    const fileType = detectFileType(columns);
    const nameColumns = detectNameColumns(columns, fileType);
    
    expect(fileType).toBe('corporate');
    expect(nameColumns.companyName).toBe('Company Name');
    expect(nameColumns.firstName).toBeUndefined();
    expect(nameColumns.lastName).toBeUndefined();
  });

  it('should use insured as companyName for corporate files', () => {
    const columns = ['Director 1', 'Insured', 'Email', 'RC Number'];
    const fileType = detectFileType(columns);
    const nameColumns = detectNameColumns(columns, fileType);
    
    expect(fileType).toBe('corporate');
    expect(nameColumns.companyName).toBe('Insured');
  });

  /**
   * Property: Individual files should detect firstName/lastName
   */
  it('should detect firstName/lastName for individual files', () => {
    const columns = ['First Name', 'Middle Name', 'Last Name', 'Email', 'Policy'];
    const fileType = detectFileType(columns);
    const nameColumns = detectNameColumns(columns, fileType);
    
    expect(fileType).toBe('individual');
    expect(nameColumns.firstName).toBe('First Name');
    expect(nameColumns.middleName).toBe('Middle Name');
    expect(nameColumns.lastName).toBe('Last Name');
    expect(nameColumns.companyName).toBeUndefined();
  });

  /**
   * Property: Unknown files should fall back to individual detection
   */
  it('should detect name columns for unknown file types', () => {
    const columns = ['Name', 'Email', 'Phone'];
    const fileType = detectFileType(columns);
    const nameColumns = detectNameColumns(columns, fileType);
    
    expect(fileType).toBe('unknown');
    expect(nameColumns.fullName).toBe('Name');
  });
});

describe('Feature: identity-remediation, Property 5: N/A and Empty Value Handling', () => {
  /**
   * Property: N/A values should be treated as empty
   */
  it('should treat N/A as empty', () => {
    expect(isEmptyValue('N/A')).toBe(true);
    expect(isEmptyValue('n/a')).toBe(true);
    expect(isEmptyValue('NA')).toBe(true);
    expect(isEmptyValue('na')).toBe(true);
    expect(isEmptyValue('-')).toBe(true);
    expect(isEmptyValue('nil')).toBe(true);
    expect(isEmptyValue('none')).toBe(true);
    expect(isEmptyValue('')).toBe(true);
    expect(isEmptyValue(null)).toBe(true);
    expect(isEmptyValue(undefined)).toBe(true);
  });

  it('should not treat actual values as empty', () => {
    expect(isEmptyValue('John')).toBe(false);
    expect(isEmptyValue('Doe')).toBe(false);
    expect(isEmptyValue('ABC Company')).toBe(false);
    expect(isEmptyValue('0')).toBe(false);
  });

  /**
   * Property: getCleanValue should return null for empty values
   */
  it('should return null for empty values', () => {
    expect(getCleanValue('N/A')).toBeNull();
    expect(getCleanValue('n/a')).toBeNull();
    expect(getCleanValue('')).toBeNull();
    expect(getCleanValue(null)).toBeNull();
  });

  it('should return trimmed value for non-empty values', () => {
    expect(getCleanValue('  John  ')).toBe('John');
    expect(getCleanValue('Doe')).toBe('Doe');
  });

  /**
   * Property: buildDisplayName should skip N/A middle names
   */
  it('should skip N/A middle names when building display name', () => {
    const nameColumns = {
      firstName: 'First Name',
      middleName: 'Middle Name',
      lastName: 'Last Name'
    };
    
    // With N/A middle name
    const entry1 = { 'First Name': 'John', 'Middle Name': 'N/A', 'Last Name': 'Doe' };
    expect(buildDisplayName(entry1, nameColumns)).toBe('John Doe');
    
    // With actual middle name
    const entry2 = { 'First Name': 'John', 'Middle Name': 'Michael', 'Last Name': 'Doe' };
    expect(buildDisplayName(entry2, nameColumns)).toBe('John Michael Doe');
    
    // With empty middle name
    const entry3 = { 'First Name': 'John', 'Middle Name': '', 'Last Name': 'Doe' };
    expect(buildDisplayName(entry3, nameColumns)).toBe('John Doe');
  });

  /**
   * Property: buildDisplayName should work with companyName for corporate
   */
  it('should use companyName for corporate entries', () => {
    const nameColumns = {
      companyName: 'Company Name'
    };
    
    const entry = { 'Company Name': 'ABC Corporation Ltd' };
    expect(buildDisplayName(entry, nameColumns)).toBe('ABC Corporation Ltd');
  });

  it('should return undefined when no name is available', () => {
    const nameColumns = {
      firstName: 'First Name',
      lastName: 'Last Name'
    };
    
    const entry = { 'First Name': 'N/A', 'Last Name': '' };
    expect(buildDisplayName(entry, nameColumns)).toBeUndefined();
  });
});

describe('Feature: identity-remediation, Property 16: Template Validation - Individual', () => {
  /**
   * Property: Individual Template with All Required Columns
   * For any file with all 7 required Individual template columns,
   * validation must pass
   * 
   * **Validates: Requirements 15.1, 15.5, 15.8**
   */
  it('should validate successfully when all required Individual columns are present', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          ['title', 'first name', 'last name', 'phone number', 'email', 'address', 'gender', 'date of birth', 'policy number', 'bvn'],
          ['Title', 'First Name', 'Last Name', 'Phone Number', 'Email', 'Address', 'Gender', 'Date of Birth', 'Policy Number', 'BVN'],
          ['TITLE', 'FIRST NAME', 'LAST NAME', 'PHONE NUMBER', 'EMAIL', 'ADDRESS', 'GENDER', 'DATE OF BIRTH', 'POLICY NUMBER', 'BVN'],
          ['title', 'firstName', 'lastName', 'phoneNumber', 'email', 'address', 'gender', 'dateOfBirth', 'policyNumber', 'bvn'],
          ['Title', 'First_Name', 'Last_Name', 'Phone_Number', 'Email', 'Address', 'Gender', 'Date_Of_Birth', 'Policy_Number', 'BVN']
        ),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('company')), { minLength: 0, maxLength: 5 }),
        (requiredColumns, optionalColumns) => {
          const columns = [...requiredColumns, ...optionalColumns];
          const result = validateIndividualTemplate(columns);
          
          expect(result.valid).toBe(true);
          expect(result.detectedType).toBe('individual');
          expect(result.missingColumns).toHaveLength(0);
          expect(result.errors).toHaveLength(0);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Individual Template with Missing Required Columns
   * For any file missing one or more required Individual columns,
   * validation must fail and list the missing columns
   * 
   * **Validates: Requirements 15.8, 15.9**
   */
  it('should fail validation when required Individual columns are missing', () => {
    // The columns the template marks required (title, address and BVN are optional now).
    const requiredColumns = INDIVIDUAL_TEMPLATE.required;
    
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.shuffledSubarray(requiredColumns, { minLength: 0, maxLength: requiredColumns.length - 1 }),
        (numToRemove, columnsToKeep) => {
          // Ensure we're actually removing at least one column
          if (columnsToKeep.length === requiredColumns.length) {
            columnsToKeep = columnsToKeep.slice(0, -1);
          }
          
          const result = validateIndividualTemplate(columnsToKeep);
          
          expect(result.valid).toBe(false);
          expect(result.detectedType).toBe('individual');
          expect(result.missingColumns.length).toBeGreaterThan(0);
          expect(result.errors.length).toBeGreaterThan(0);
          
          // Verify that all missing columns are actually required
          for (const missing of result.missingColumns) {
            expect(requiredColumns).toContain(missing);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Individual Template Column Name Variations
   * For any valid column name variations (spaces, underscores, case),
   * validation should recognize them as matching
   * 
   * **Validates: Requirements 15.5**
   */
  it('should recognize column name variations for Individual template', () => {
    const variations = [
      ['title', 'first name', 'last name', 'phone number', 'email', 'address', 'gender', 'date of birth', 'policy number', 'bvn'],
      ['Title', 'First Name', 'Last Name', 'Phone Number', 'Email', 'Address', 'Gender', 'Date of Birth', 'Policy Number', 'BVN'],
      ['TITLE', 'FIRST_NAME', 'LAST_NAME', 'PHONE_NUMBER', 'EMAIL', 'ADDRESS', 'GENDER', 'DATE_OF_BIRTH', 'POLICY_NUMBER', 'BVN'],
      ['title', 'firstName', 'lastName', 'phoneNumber', 'email', 'address', 'gender', 'dateOfBirth', 'policyNumber', 'bvn'],
      ['Title', 'First-Name', 'Last-Name', 'Phone-Number', 'Email', 'Address', 'Gender', 'Date-Of-Birth', 'Policy-Number', 'BVN']
    ];
    
    for (const columns of variations) {
      const result = validateIndividualTemplate(columns);
      
      expect(result.valid).toBe(true);
      expect(result.detectedType).toBe('individual');
      expect(result.missingColumns).toHaveLength(0);
    }
  });

  /**
   * Property: Individual Template with Optional Columns
   * For any file with all required columns plus optional columns,
   * validation must pass
   * 
   * **Validates: Requirements 15.1, 15.2**
   */
  it('should validate successfully with optional Individual columns', () => {
    const requiredColumns = ['title', 'first name', 'last name', 'phone number', 'email', 'address', 'gender', 'date of birth', 'policy number', 'bvn'];
    const optionalColumns = INDIVIDUAL_TEMPLATE.optional;
    
    fc.assert(
      fc.property(
        fc.shuffledSubarray(optionalColumns, { minLength: 0, maxLength: optionalColumns.length }),
        (selectedOptional) => {
          const columns = [...requiredColumns, ...selectedOptional];
          const result = validateIndividualTemplate(columns);
          
          expect(result.valid).toBe(true);
          expect(result.detectedType).toBe('individual');
          expect(result.missingColumns).toHaveLength(0);
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: identity-remediation, Property 17: Template Validation - Corporate', () => {
  /**
   * Property: Corporate Template with All Required Columns
   * For any file with all 5 required Corporate template columns,
   * validation must pass
   * 
   * **Validates: Requirements 15.3, 15.6, 15.8**
   */
  it('should validate successfully when all required Corporate columns are present', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          ['company name', 'company address', 'email address', 'company type', 'phone number', 'policy number', 'registration number', 'registration date', 'business address'],
          ['Company Name', 'Company Address', 'Email Address', 'Company Type', 'Phone Number', 'Policy Number', 'Registration Number', 'Registration Date', 'Business Address'],
          ['COMPANY NAME', 'COMPANY ADDRESS', 'EMAIL ADDRESS', 'COMPANY TYPE', 'PHONE NUMBER', 'POLICY NUMBER', 'REGISTRATION NUMBER', 'REGISTRATION DATE', 'BUSINESS ADDRESS'],
          ['companyName', 'companyAddress', 'emailAddress', 'companyType', 'phoneNumber', 'policyNumber', 'registrationNumber', 'registrationDate', 'businessAddress'],
          ['Company_Name', 'Company_Address', 'Email_Address', 'Company_Type', 'Phone_Number', 'Policy_Number', 'Registration_Number', 'Registration_Date', 'Business_Address']
        ),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.toLowerCase().includes('first') && !s.toLowerCase().includes('last')), { minLength: 0, maxLength: 5 }),
        (requiredColumns, optionalColumns) => {
          const columns = [...requiredColumns, ...optionalColumns];
          const result = validateCorporateTemplate(columns);
          
          expect(result.valid).toBe(true);
          expect(result.detectedType).toBe('corporate');
          expect(result.missingColumns).toHaveLength(0);
          expect(result.errors).toHaveLength(0);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Corporate Template with Missing Required Columns
   * For any file missing one or more required Corporate columns,
   * validation must fail and list the missing columns
   * 
   * **Validates: Requirements 15.8, 15.9**
   */
  it('should fail validation when required Corporate columns are missing', () => {
    // Company address, registration number and business address are optional now.
    const requiredColumns = CORPORATE_TEMPLATE.required;
    
    fc.assert(
      fc.property(
        fc.shuffledSubarray(requiredColumns, { minLength: 0, maxLength: requiredColumns.length - 1 }),
        (columnsToKeep) => {
          // Ensure we're actually removing at least one column
          if (columnsToKeep.length === requiredColumns.length) {
            columnsToKeep = columnsToKeep.slice(0, -1);
          }
          
          const result = validateCorporateTemplate(columnsToKeep);
          
          expect(result.valid).toBe(false);
          expect(result.detectedType).toBe('corporate');
          expect(result.missingColumns.length).toBeGreaterThan(0);
          expect(result.errors.length).toBeGreaterThan(0);
          
          // Verify that all missing columns are actually required
          for (const missing of result.missingColumns) {
            expect(requiredColumns).toContain(missing);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Corporate Template Column Name Variations
   * For any valid column name variations (spaces, underscores, case),
   * validation should recognize them as matching
   * 
   * **Validates: Requirements 15.6**
   */
  it('should recognize column name variations for Corporate template', () => {
    const variations = [
      ['company name', 'company address', 'email address', 'company type', 'phone number', 'policy number', 'registration number', 'registration date', 'business address'],
      ['Company Name', 'Company Address', 'Email Address', 'Company Type', 'Phone Number', 'Policy Number', 'Registration Number', 'Registration Date', 'Business Address'],
      ['COMPANY_NAME', 'COMPANY_ADDRESS', 'EMAIL_ADDRESS', 'COMPANY_TYPE', 'PHONE_NUMBER', 'POLICY_NUMBER', 'REGISTRATION_NUMBER', 'REGISTRATION_DATE', 'BUSINESS_ADDRESS'],
      ['companyName', 'companyAddress', 'emailAddress', 'companyType', 'phoneNumber', 'policyNumber', 'registrationNumber', 'registrationDate', 'businessAddress'],
      ['Company-Name', 'Company-Address', 'Email-Address', 'Company-Type', 'Phone-Number', 'Policy-Number', 'Registration-Number', 'Registration-Date', 'Business-Address']
    ];
    
    for (const columns of variations) {
      const result = validateCorporateTemplate(columns);
      
      expect(result.valid).toBe(true);
      expect(result.detectedType).toBe('corporate');
      expect(result.missingColumns).toHaveLength(0);
    }
  });
});

describe('Feature: identity-remediation, Property 18: List Type Auto-Detection', () => {
  /**
   * Property: Auto-detect Individual Template
   * For any file with Individual template indicators (first name, last name, gender),
   * the system must detect it as Individual type
   * 
   * **Validates: Requirements 15.5, 15.7**
   */
  it('should auto-detect Individual template from column patterns', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          ['title', 'first name', 'last name', 'phone number', 'email', 'address', 'gender', 'policy number', 'bvn'],
          ['Title', 'First Name', 'Last Name', 'Phone Number', 'Email', 'Address', 'Gender', 'Date of Birth', 'Policy Number', 'BVN'],
          ['first name', 'last name', 'email', 'phone number', 'address', 'gender', 'title', 'occupation', 'policy number', 'bvn']
        ),
        (columns) => {
          const result = detectTemplateType([...columns]);
          
          expect(result.detectedType).toBe('individual');
          
          // If all required columns are present, validation should pass
          const hasAllRequired = INDIVIDUAL_TEMPLATE.required
            .every(required => columns.some(col => col.toLowerCase().replace(/[_\s-]/g, '') === required.replace(/[_\s-]/g, '')));
          
          if (hasAllRequired) {
            expect(result.valid).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Auto-detect Corporate Template
   * For any file with Corporate template indicators (company name, company type),
   * the system must detect it as Corporate type
   * 
   * **Validates: Requirements 15.6, 15.7**
   */
  it('should auto-detect Corporate template from column patterns', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          ['company name', 'company address', 'email address', 'company type', 'phone number', 'policy number', 'registration number', 'registration date', 'business address'],
          ['Company Name', 'Company Address', 'Email Address', 'Company Type', 'Phone Number', 'RC Number', 'Policy Number', 'Registration Number', 'Registration Date', 'Business Address'],
          ['company name', 'company type', 'email address', 'phone number', 'company address', 'director 1', 'policy number', 'registration number', 'registration date', 'business address']
        ),
        (columns) => {
          const result = detectTemplateType([...columns]);
          
          expect(result.detectedType).toBe('corporate');
          
          // If all required columns are present, validation should pass
          const hasAllRequired = ['company name', 'company address', 'email address', 'company type', 'phone number', 'policy number', 'registration number', 'registration date', 'business address']
            .every(required => columns.some(col => col.toLowerCase().replace(/[_\s-]/g, '') === required.replace(/[_\s-]/g, '')));
          
          if (hasAllRequired) {
            expect(result.valid).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Prioritize Individual over Corporate when Individual indicators present
   * For any file with first name/last name/gender but no company type,
   * Individual should be detected
   * 
   * **Validates: Requirements 15.7**
   */
  it('should prioritize Individual when Individual indicators are present without company type', () => {
    const columns = ['first name', 'last name', 'email', 'phone number', 'address', 'gender', 'title'];
    const result = detectTemplateType([...columns]);
    
    // Should detect as Individual because it has first/last name and gender
    expect(result.detectedType).toBe('individual');
  });

  /**
   * Property: Prioritize Corporate when company type is present
   * For any file with company name AND company type,
   * Corporate should be detected
   * 
   * **Validates: Requirements 15.7**
   */
  it('should prioritize Corporate when company type is present', () => {
    const columns = ['company name', 'company type', 'email address', 'phone number', 'company address'];
    const result = detectTemplateType([...columns]);
    
    expect(result.detectedType).toBe('corporate');
  });

  /**
   * Property: Return best match when neither template is complete
   * For any file that doesn't fully match either template,
   * return the one with fewer missing columns
   * 
   * **Validates: Requirements 15.7**
   */
  it('should return template with fewer missing columns when neither is complete', () => {
    // Has 3 Individual columns but only 1 Corporate column
    const columns1 = ['first name', 'last name', 'email', 'phone number'];
    const result1 = detectTemplateType(columns1);
    expect(result1.detectedType).toBe('individual');
    expect(result1.valid).toBe(false);
    
    // Has 3 Corporate columns but only 1 Individual column
    const columns2 = ['company name', 'company address', 'email address', 'phone number'];
    const result2 = detectTemplateType(columns2);
    expect(result2.detectedType).toBe('corporate');
    expect(result2.valid).toBe(false);
  });

  /**
   * Property: Validation errors list missing columns
   * For any invalid template, the errors array must contain information
   * about missing columns
   * 
   * **Validates: Requirements 15.9**
   */
  it('should list missing columns in validation errors', () => {
    fc.assert(
      fc.property(
        fc.shuffledSubarray(['first name', 'last name', 'email'], { minLength: 1, maxLength: 3 }),
        (partialColumns) => {
          const result = detectTemplateType(partialColumns);
          
          if (!result.valid) {
            expect(result.errors.length).toBeGreaterThan(0);
            expect(result.missingColumns.length).toBeGreaterThan(0);
            
            // Error message should mention missing columns
            const errorMessage = result.errors[0];
            expect(errorMessage).toContain('Missing required columns');
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Feature: identity-remediation, Property 20: Backward Compatibility', () => {
  /**
   * Property: Flexible Mode Accepts Any Structure
   * For any arbitrary column structure, the system should accept it
   * when not in template validation mode
   * 
   * **Validates: Requirements 15.10**
   */
  it('should accept any column structure in flexible mode', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ minLength: 1, maxLength: 30 }),
          { minLength: 1, maxLength: 20 }
        ),
        (columns) => {
          // In flexible mode, we just parse without validation
          // The parseFile functions don't enforce template validation
          // They only detect email and name columns
          
          const emailColumn = detectEmailColumn(columns);
          const fileType = detectFileType(columns);
          const nameColumns = detectNameColumns(columns, fileType);
          
          // These should never throw errors, regardless of structure
          expect(emailColumn === null || typeof emailColumn === 'string').toBe(true);
          expect(['corporate', 'individual', 'unknown']).toContain(fileType);
          expect(typeof nameColumns).toBe('object');
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Template Validation is Opt-In
   * For any file, template validation only occurs when explicitly called
   * The basic parsing functions (detectEmailColumn, detectNameColumns) work
   * independently of template validation
   * 
   * **Validates: Requirements 15.10**
   */
  it('should allow parsing without template validation', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ minLength: 1, maxLength: 30 }),
          { minLength: 1, maxLength: 15 }
        ),
        (columns) => {
          // These functions should work regardless of template compliance
          const emailColumn = detectEmailColumn(columns);
          const fileType = detectFileType(columns);
          const nameColumns = detectNameColumns(columns, fileType);
          
          // Should not throw errors
          expect(() => detectEmailColumn(columns)).not.toThrow();
          expect(() => detectFileType(columns)).not.toThrow();
          expect(() => detectNameColumns(columns, fileType)).not.toThrow();
          
          // Template validation is separate and opt-in
          const templateResult = validateTemplate(columns);
          expect(typeof templateResult.valid).toBe('boolean');
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property: Non-Template Files Still Work
   * For any file that doesn't match either template,
   * the system should still parse it successfully in flexible mode
   * 
   * **Validates: Requirements 15.10**
   */
  it('should successfully parse non-template files', () => {
    const nonTemplateColumns = [
      ['Name', 'Email', 'Phone', 'Policy'],
      ['Customer', 'Contact', 'ID', 'Status'],
      ['Insured', 'Policy Number', 'Email', 'Amount'],
      ['Field1', 'Field2', 'Field3', 'Field4']
    ];
    
    for (const columns of nonTemplateColumns) {
      // These should all work without errors
      const emailColumn = detectEmailColumn(columns);
      const fileType = detectFileType(columns);
      const nameColumns = detectNameColumns(columns, fileType);
      
      // Should detect email if present
      if (columns.some(col => col.toLowerCase().includes('email'))) {
        expect(emailColumn).not.toBeNull();
      }
      
      // Should detect file type (even if unknown)
      expect(['corporate', 'individual', 'unknown']).toContain(fileType);
      
      // Should detect name columns if present
      expect(typeof nameColumns).toBe('object');
    }
  });

  /**
   * Property: Template Validation Doesn't Break Existing Functionality
   * For any columns array, calling validateTemplate should not affect
   * the results of other detection functions
   * 
   * **Validates: Requirements 15.10**
   */
  it('should not affect other detection functions when template validation is used', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.string({ minLength: 1, maxLength: 30 }),
          { minLength: 1, maxLength: 15 }
        ),
        (columns) => {
          // Get results before template validation
          const emailBefore = detectEmailColumn(columns);
          const fileTypeBefore = detectFileType(columns);
          const nameColumnsBefore = detectNameColumns(columns, fileTypeBefore);
          
          // Call template validation
          validateTemplate(columns);
          
          // Get results after template validation
          const emailAfter = detectEmailColumn(columns);
          const fileTypeAfter = detectFileType(columns);
          const nameColumnsAfter = detectNameColumns(columns, fileTypeAfter);
          
          // Results should be identical
          expect(emailAfter).toBe(emailBefore);
          expect(fileTypeAfter).toBe(fileTypeBefore);
          expect(nameColumnsAfter).toEqual(nameColumnsBefore);
        }
      ),
      { numRuns: 100 }
    );
  });
});

import { validateIndividualTemplate, validateCorporateTemplate, detectTemplateType, validateTemplate, INDIVIDUAL_TEMPLATE, CORPORATE_TEMPLATE } from '../../utils/fileParser';


describe('Feature: identity-remediation, Property 28: Excel Data Formatting Preservation', () => {
  /**
   * Property 28: Excel Data Formatting Preservation
   * 
   * For any Excel file with:
   * - Date columns containing Excel serial numbers (e.g., 29224)
   * - Phone columns containing 10-digit numbers without leading zeros
   * 
   * The parser should:
   * - Convert Excel serial dates to DD/MM/YYYY format
   * - Add leading zeros to 10-digit phone numbers
   * - Preserve the corrected formatting
   * 
   * **Validates: Requirements 28.1, 28.2, 28.3, 28.4, 28.5, 28.6, 28.9, 28.10**
   */
  
  it('should convert Excel serial dates to DD/MM/YYYY format', async () => {
    const { excelSerialToDate } = await import('../../utils/fileParser');
    
    fc.assert(
      fc.property(
        // Generate Excel serial numbers for dates between 1980 and 2024
        // Excel serial 29221 = 1980-01-01, 45292 = 2024-01-01
        fc.integer({ min: 29221, max: 45292 }),
        (serial) => {
          const formatted = excelSerialToDate(serial);
          
          // Should be in DD/MM/YYYY format
          expect(formatted).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
          
          // Parse the formatted date
          const [day, month, year] = formatted.split('/').map(Number);
          
          // Validate date components
          expect(day).toBeGreaterThanOrEqual(1);
          expect(day).toBeLessThanOrEqual(31);
          expect(month).toBeGreaterThanOrEqual(1);
          expect(month).toBeLessThanOrEqual(12);
          expect(year).toBeGreaterThanOrEqual(1980);
          expect(year).toBeLessThanOrEqual(2024);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('should detect date columns by name patterns', async () => {
    const { isDateColumn } = await import('../../utils/fileParser');
    
    const dateColumnNames = [
      'Date of Birth',
      'date_of_birth',
      'DOB',
      'Registration Date',
      'registration_date',
      'Incorporation Date',
      'Expiry Date',
      'Created Date',
      'Updated Date'
    ];
    
    const nonDateColumnNames = [
      'Name',
      'Email',
      'Phone',
      'Address',
      'Company'
    ];
    
    // All date column names should be detected
    dateColumnNames.forEach(col => {
      expect(isDateColumn(col)).toBe(true);
    });
    
    // Non-date columns should not be detected
    nonDateColumnNames.forEach(col => {
      expect(isDateColumn(col)).toBe(false);
    });
  });

  it('should format date values in date columns', async () => {
    const { formatDateValue } = await import('../../utils/fileParser');
    
    // Test with Excel serial number in a date column
    const dateSerial = 29224; // Should be 04/01/1980
    const formatted = formatDateValue(dateSerial, 'Date of Birth');
    expect(formatted).toBe('04/01/1980');
    
    // Test with non-serial value in date column (should be unchanged)
    const textDate = '01/04/1980';
    const unchanged = formatDateValue(textDate, 'Date of Birth');
    expect(unchanged).toBe(textDate);
    
    // Test with serial in non-date column (should be unchanged)
    const serialInNonDate = formatDateValue(29224, 'Name');
    expect(serialInNonDate).toBe(29224);
  });

  it('should add leading zero to 10-digit phone numbers', async () => {
    const { formatPhoneValue } = await import('../../utils/fileParser');
    
    fc.assert(
      fc.property(
        // Generate 10-digit phone numbers (Nigerian format without leading 0)
        fc.integer({ min: 7000000000, max: 9999999999 }),
        (phoneNumber) => {
          const phoneStr = String(phoneNumber);
          const formatted = formatPhoneValue(phoneStr, 'Phone Number');
          
          // Should have 11 digits
          expect(formatted).toHaveLength(11);
          
          // Should start with 0
          expect(formatted).toMatch(/^0\d{10}$/);
          
          // Should be the original number with 0 prepended
          expect(formatted).toBe('0' + phoneStr);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('should detect phone columns by name patterns', async () => {
    const { isPhoneColumn } = await import('../../utils/fileParser');
    
    const phoneColumnNames = [
      'Phone',
      'phone',
      'Phone Number',
      'phone_number',
      'Mobile',
      'mobile',
      'Telephone',
      'telephone',
      'Contact',
      'contact',
      'Cell'
    ];
    
    const nonPhoneColumnNames = [
      'Name',
      'Email',
      'Address',
      'Date of Birth'
    ];
    
    // All phone column names should be detected
    phoneColumnNames.forEach(col => {
      expect(isPhoneColumn(col)).toBe(true);
    });
    
    // Non-phone columns should not be detected
    nonPhoneColumnNames.forEach(col => {
      expect(isPhoneColumn(col)).toBe(false);
    });
  });

  it('should preserve 11-digit phone numbers starting with 0', async () => {
    const { formatPhoneValue } = await import('../../utils/fileParser');
    
    fc.assert(
      fc.property(
        // Generate 11-digit phone numbers starting with 0
        fc.integer({ min: 7000000000, max: 9999999999 }),
        (phoneNumber) => {
          const validPhone = '0' + String(phoneNumber);
          const formatted = formatPhoneValue(validPhone, 'Phone Number');
          
          // Should remain unchanged
          expect(formatted).toBe(validPhone);
          expect(formatted).toHaveLength(11);
          expect(formatted).toMatch(/^0\d{10}$/);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('should handle phone numbers with non-digit characters', async () => {
    const { formatPhoneValue } = await import('../../utils/fileParser');
    
    const testCases = [
      { input: '0708-927-3645', expected: '07089273645' },
      { input: '(070) 8927-3645', expected: '07089273645' },
      { input: '+234 708 927 3645', expected: '2347089273645' },
      { input: '708 927 3645', expected: '07089273645' }, // 10 digits, should add 0
    ];
    
    testCases.forEach(({ input, expected }) => {
      const formatted = formatPhoneValue(input, 'Phone Number');
      expect(formatted).toBe(expected);
    });
  });

  it('should generate data quality warnings for corrected values', async () => {
    const { validateDataQuality } = await import('../../utils/fileParser');
    
    const columns = ['Name', 'Date of Birth', 'Phone Number'];
    
    const originalRows = [
      { 'Name': 'John Doe', 'Date of Birth': 29224, 'Phone Number': 7089273645 },
      { 'Name': 'Jane Smith', 'Date of Birth': 29225, 'Phone Number': 8012345678 }
    ];
    
    const formattedRows = [
      { 'Name': 'John Doe', 'Date of Birth': '04/01/1980', 'Phone Number': '07089273645' },
      { 'Name': 'Jane Smith', 'Date of Birth': '05/01/1980', 'Phone Number': '08012345678' }
    ];
    
    const warnings = validateDataQuality(originalRows, formattedRows, columns);
    
    // Should have warnings for both date and phone corrections
    expect(warnings.length).toBeGreaterThan(0);
    
    // Check for date conversion warnings
    const dateWarnings = warnings.filter(w => w.type === 'date_converted');
    expect(dateWarnings.length).toBe(2);
    expect(dateWarnings[0].column).toBe('Date of Birth');
    expect(dateWarnings[0].originalValue).toBe(29224);
    expect(dateWarnings[0].correctedValue).toBe('04/01/1980');
    
    // Check for phone correction warnings
    const phoneWarnings = warnings.filter(w => w.type === 'phone_corrected');
    expect(phoneWarnings.length).toBe(2);
    expect(phoneWarnings[0].column).toBe('Phone Number');
    expect(phoneWarnings[0].originalValue).toBe(7089273645);
    expect(phoneWarnings[0].correctedValue).toBe('07089273645');
  });

  it('should not generate warnings for unchanged values', async () => {
    const { validateDataQuality } = await import('../../utils/fileParser');
    
    const columns = ['Name', 'Email'];
    
    const originalRows = [
      { 'Name': 'John Doe', 'Email': 'john@example.com' }
    ];
    
    const formattedRows = [
      { 'Name': 'John Doe', 'Email': 'john@example.com' }
    ];
    
    const warnings = validateDataQuality(originalRows, formattedRows, columns);
    
    // Should have no warnings since nothing changed
    expect(warnings.length).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { isSerialNumberField } from '../serialNumberField';

describe('isSerialNumberField', () => {
  it('matches row-number columns', () => {
    for (const key of ['sn', 'SN', 'S/N', 'serialNumber', 'rowNumber']) expect(isSerialNumberField({ key })).toBe(true);
    expect(isSerialNumberField({ key: 'col1', label: 'S/N' })).toBe(true);
    expect(isSerialNumberField({ key: 'col1', label: 'Serial Number' })).toBe(true);
  });

  it('keeps real answers whose names merely contain "sn" or "serial"', () => {
    for (const key of ['witnessName', 'employersName', 'agentsName', 'businessNature', 'otherOwnersName', 'intPassNo', 'engineSerialNo'])
      expect(isSerialNumberField({ key, label: key })).toBe(false);
    expect(isSerialNumberField({ key: 'chassis', label: 'Chassis serial number' })).toBe(false);
  });
});

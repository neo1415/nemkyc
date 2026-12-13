/**
 * Departments offered when staff are added. The list lives in one file that the backend reads too:
 * apps/backend/src/config/staffDepartments.json. Edit it there.
 */
import departmentsFile from '../../apps/backend/src/config/staffDepartments.json';

export const STAFF_DEPARTMENTS: readonly string[] = departmentsFile.departments;

/** The department a role most often sits in, used as the dialog's starting choice. */
export function defaultDepartmentFor(role: string): string {
  if (role === 'compliance') return 'Compliance';
  if (role === 'claims') return 'Claims';
  return '';
}

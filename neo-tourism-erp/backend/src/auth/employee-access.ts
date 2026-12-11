export const employeeAccessSelect = {
  archivedAt: true,
  employmentStatus: true,
  erpAccountDisabled: true,
} as const;

export function employeeAccessBlocked(
  employee:
    | {
        archivedAt: Date | null;
        employmentStatus: string;
        erpAccountDisabled: boolean;
      }
    | null
    | undefined,
) {
  return Boolean(
    employee &&
    (employee.archivedAt ||
      employee.erpAccountDisabled ||
      employee.employmentStatus === 'INACTIVE' ||
      employee.employmentStatus === 'TERMINATED'),
  );
}

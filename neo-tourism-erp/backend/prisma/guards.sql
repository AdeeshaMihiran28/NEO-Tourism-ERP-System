-- Partial unique guards Prisma cannot express in schema.prisma.
-- Re-run after every `migrate dev` via `npm run db:guards` because drift
-- reconciliation drops them (they exist in the DB but not in the schema).
CREATE UNIQUE INDEX IF NOT EXISTS "AttendanceWorkSession_one_open_per_attendance"
ON "AttendanceWorkSession"("attendanceId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "AttendanceBreak_one_open_per_attendance"
ON "AttendanceBreak"("attendanceId") WHERE "endedAt" IS NULL;

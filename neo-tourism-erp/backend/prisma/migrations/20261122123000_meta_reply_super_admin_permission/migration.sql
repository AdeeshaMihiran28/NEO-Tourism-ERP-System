INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role."name" = 'SUPER_ADMIN'
  AND permission."code" = 'meta.message.reply'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

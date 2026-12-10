-- The bundled demo account used credentials shown on the login page.
UPDATE "User" SET "passwordHash" = ''
WHERE "uid" = 1 AND "id" = '3346743c-4031-4d8a-9aae-41bcf89caa5f';

DELETE FROM "Session"
WHERE "userId" IN (
    SELECT "id" FROM "User"
    WHERE "uid" = 1 AND "id" = '3346743c-4031-4d8a-9aae-41bcf89caa5f'
);

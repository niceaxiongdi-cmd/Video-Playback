ALTER TABLE "User" DROP CONSTRAINT "User_contact_required";
ALTER TABLE "User" ADD CONSTRAINT "User_contact_required" CHECK (
  ("status" = 'CLOSED' AND "email" IS NULL AND "phone" IS NULL)
  OR ("status" <> 'CLOSED' AND ("email" IS NOT NULL OR "phone" IS NOT NULL))
);

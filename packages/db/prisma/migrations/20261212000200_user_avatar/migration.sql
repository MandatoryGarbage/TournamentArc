-- Custom avatars (ADR-0006): a nullable column and its foreign key, nothing existing is touched, so it is
-- safe to run against the code already deployed (ADR-0004). ON DELETE SET NULL because the purge job
-- deletes the Image row of a removed avatar.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "avatarImageId" TEXT;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_avatarImageId_fkey" FOREIGN KEY ("avatarImageId") REFERENCES "Image"("id") ON DELETE SET NULL ON UPDATE CASCADE;

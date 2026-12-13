-- Images (ADR-0006): every upload, kept as WebP sizes in the bucket. A new type and a new table with
-- foreign keys to "User", and nothing existing is touched, so it is safe to run against the code
-- already deployed (ADR-0004).

-- CreateEnum
CREATE TYPE "ImageKind" AS ENUM ('AVATAR', 'EVENT_BANNER', 'EVENT_LOGO', 'DESCRIPTION');

-- CreateTable
CREATE TABLE "Image" (
    "id" TEXT NOT NULL,
    "kind" "ImageKind" NOT NULL,
    "uploadedById" TEXT,
    "variants" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "takenDownById" TEXT,

    CONSTRAINT "Image_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Image_uploadedById_createdAt_idx" ON "Image"("uploadedById", "createdAt");

-- CreateIndex
CREATE INDEX "Image_removedAt_idx" ON "Image"("removedAt");

-- AddForeignKey
ALTER TABLE "Image" ADD CONSTRAINT "Image_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Image" ADD CONSTRAINT "Image_takenDownById_fkey" FOREIGN KEY ("takenDownById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

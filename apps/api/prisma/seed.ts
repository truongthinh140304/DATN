import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function normalizePlate(raw: string): string {
  return raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s.\-\u2010-\u2015]/gu, "");
}

async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@example.com";
  const userEmail = process.env.SEED_USER_EMAIL ?? "user@example.com";
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? "Admin12345!";
  const userPassword = process.env.SEED_USER_PASSWORD ?? "User12345!";

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: { fullName: "Quản trị viên", role: "ADMIN" },
    create: {
      email: adminEmail,
      fullName: "Quản trị viên",
      role: "ADMIN",
      passwordHash: await bcrypt.hash(adminPassword, 12),
    },
  });

  const user = await prisma.user.upsert({
    where: { email: userEmail },
    update: { fullName: "Nguyễn Văn An", role: "USER" },
    create: {
      email: userEmail,
      fullName: "Nguyễn Văn An",
      role: "USER",
      passwordHash: await bcrypt.hash(userPassword, 12),
    },
  });

  const demoPlate = "30A-12345";
  await prisma.vehicle.upsert({
    where: { plateNormalized: normalizePlate(demoPlate) },
    update: { type: "CAR" },
    create: {
      ownerId: user.id,
      plateNumber: demoPlate,
      plateNormalized: normalizePlate(demoPlate),
      type: "CAR",
      brand: "Toyota",
      color: "Trắng",
    },
  });

  await prisma.parkingLot.upsert({
    where: { id: "11111111-1111-4111-8111-111111111111" },
    update: {
      hourlyRate: 20000,
      overstayRatePerHour: 30000,
      gracePeriodMinutes: 10,
      earlyCheckInMinutes: 10,
      paymentHoldMinutes: 10,
    },
    create: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Bãi đỗ ô tô thông minh · Cổng chính",
      address: "Khuôn viên bãi xe mô hình IoT ESP32-CAM",
      description:
        "Bãi giữ xe ô tô đặt chỗ trực tuyến, thanh toán SePay VietQR và mở barie tự động bằng ESP32-CAM.",
      capacity: 20,
      hourlyRate: 20000,
      overstayRatePerHour: 30000,
      gracePeriodMinutes: 10,
      earlyCheckInMinutes: 10,
      paymentHoldMinutes: 10,
    },
  });

  console.log(`Seeded demo data. Admin=${admin.email}, User=${user.email}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

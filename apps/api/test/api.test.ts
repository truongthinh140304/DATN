import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { env } from "../src/config/env.js";
import { prisma } from "../src/config/prisma.js";

const runDbTests =
  process.env.RUN_DB_TESTS === "true" ? describe : describe.skip;

const testEmails = ["user-test@example.com", "admin-test@example.com"];

async function cleanupTestData() {
  await prisma.gateCommand.deleteMany({
    where: { gateId: "gate-test-01" },
  });
  await prisma.gateEvent.deleteMany({
    where: { gateId: "gate-test-01" },
  });
  await prisma.payment.deleteMany({
    where: { user: { email: { in: testEmails } } },
  });
  await prisma.auditLog.deleteMany({
    where: { actor: { email: { in: testEmails } } },
  });
  await prisma.parkingSession.deleteMany({
    where: { user: { email: { in: testEmails } } },
  });
  await prisma.reservation.deleteMany({
    where: {
      OR: [
        { user: { email: { in: testEmails } } },
        { lot: { name: "Lot Test" } },
      ],
    },
  });
  await prisma.vehicle.deleteMany({
    where: { plateNormalized: { in: ["30A99999", "30A88888"] } },
  });
  await prisma.parkingLot.deleteMany({ where: { name: "Lot Test" } });
  await prisma.user.deleteMany({ where: { email: { in: testEmails } } });
}

runDbTests("smart parking SePay + ESP32 gate barrier API", () => {
  let userToken = "";
  let adminToken = "";
  let vehicleId1 = "";
  let vehicleId2 = "";
  let lotId = "";
  let bookingPaymentCode = "";
  let bookingAmount = 0;

  beforeAll(cleanupTestData);
  afterAll(cleanupTestData);

  it("registers normal users without admin self-grant", async () => {
    const res = await request(app).post("/api/auth/register").send({
      email: "user-test@example.com",
      password: "User12345!",
      fullName: "User Test",
      role: "ADMIN",
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("USER");
    userToken = res.body.accessToken;
  });

  it("requires admin role for user management", async () => {
    const forbidden = await request(app)
      .get("/api/users")
      .set("Authorization", `Bearer ${userToken}`);
    expect(forbidden.status).toBe(403);

    await request(app).post("/api/auth/register").send({
      email: "admin-test@example.com",
      password: "Admin12345!",
      fullName: "Admin Seed",
    });
    await prisma.user.update({
      where: { email: "admin-test@example.com" },
      data: { role: "ADMIN" },
    });
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin-test@example.com", password: "Admin12345!" });
    adminToken = login.body.accessToken;

    const ok = await request(app)
      .get("/api/users")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ok.status).toBe(200);
  });

  it("creates car vehicles and lot with hourly & overstay pricing", async () => {
    const v1 = await request(app)
      .post("/api/vehicles")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ plateNumber: "30a-999.99", type: "CAR" });
    expect(v1.status).toBe(201);
    expect(v1.body.vehicle.plateNormalized).toBe("30A99999");
    vehicleId1 = v1.body.vehicle.id;

    const duplicate = await request(app)
      .post("/api/vehicles")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ plateNumber: "30A99999", type: "CAR" });
    expect(duplicate.status).toBe(409);

    const v2 = await request(app)
      .post("/api/vehicles")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ plateNumber: "30A-88888", type: "CAR" });
    expect(v2.status).toBe(201);
    vehicleId2 = v2.body.vehicle.id;

    const lot = await request(app)
      .post("/api/parking/lots")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Lot Test",
        address: "Campus Gate",
        capacity: 1,
        hourlyRate: 20000,
        overstayRatePerHour: 30000,
        gracePeriodMinutes: 10,
      });
    expect(lot.status).toBe(201);
    expect(lot.body.lot.capacity).toBe(1);
    lotId = lot.body.lot.id;
  });

  it("creates PENDING unpaid reservation, blocks unpaid gate entry, then confirms via SePay webhook", async () => {
    const first = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ vehicleId: vehicleId1, lotId, durationHours: 1 });
    expect(first.status).toBe(201);
    expect(first.body.reservation.status).toBe("PENDING");
    expect(first.body.reservation.paymentStatus).toBe("UNPAID");
    expect(first.body.payment.amount).toBe(20000);
    bookingPaymentCode = first.body.payment.paymentCode;
    bookingAmount = first.body.payment.amount;

    const second = await request(app)
      .post("/api/reservations")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ vehicleId: vehicleId2, lotId, durationHours: 1 });
    expect(second.status).toBe(409);

    // Gate must DENY entry before SePay payment!
    const deniedUnpaid = await request(app)
      .post("/api/gate/scan")
      .set("x-vision-api-key", env.VISION_API_KEY)
      .send({
        gateId: "gate-test-01",
        lotId,
        plateRaw: "30A-99999",
        ocrConfidence: 0.95,
        plateSamples: 3,
      });
    expect(deniedUnpaid.status).toBe(200);
    expect(deniedUnpaid.body).toMatchObject({
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "payment_required",
    });

    // SePay Webhook pays exact amount -> confirms reservation & issues receipt!
    const webhook = await request(app)
      .post("/api/payments/sepay/webhook")
      .set("Authorization", `Apikey ${env.SEPAY_WEBHOOK_API_KEY}`)
      .send({
        id: Date.now(),
        gateway: "MBBank",
        accountNumber: env.SEPAY_ACCOUNT_NUMBER,
        code: bookingPaymentCode,
        content: `${bookingPaymentCode} thanh toan`,
        transferType: "in",
        transferAmount: bookingAmount,
      });
    expect(webhook.status).toBe(200);
    expect(webhook.body.outcome).toBe("booking_paid");
    expect(webhook.body.receiptNumber).toMatch(/^BL-/);
  });

  it("automates gate entry, cooldown, overstay block, and SePay penalty auto-open", async () => {
    const entryTime = new Date();
    const allowEntry = await request(app)
      .post("/api/gate/scan")
      .set("x-vision-api-key", env.VISION_API_KEY)
      .send({
        gateId: "gate-test-01",
        lotId,
        plateRaw: "30A-99999",
        ocrConfidence: 0.95,
        plateSamples: 3,
        timestamp: entryTime.toISOString(),
      });
    expect(allowEntry.status).toBe(200);
    expect(allowEntry.body).toMatchObject({
      direction: "ENTRY",
      decision: "ALLOW",
      barrierAction: "OPEN",
      businessMutated: true,
    });

    // 2 hours later (1 hour past 1h booking + 10m grace) -> overstay blocked!
    const overstayExit = await request(app)
      .post("/api/gate/scan")
      .set("x-vision-api-key", env.VISION_API_KEY)
      .send({
        gateId: "gate-test-01",
        lotId,
        plateRaw: "30A-99999",
        ocrConfidence: 0.95,
        plateSamples: 3,
        timestamp: new Date(entryTime.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      });
    expect(overstayExit.status).toBe(200);
    expect(overstayExit.body).toMatchObject({
      direction: "EXIT",
      decision: "DENY",
      barrierAction: "STAY_CLOSED",
      reason: "overstay_payment_required",
      overstayFee: 30000,
    });

    // Pay penalty via SePay webhook -> auto-queues OPEN gate command!
    const penaltyWebhook = await request(app)
      .post("/api/payments/sepay/webhook")
      .set("Authorization", `Apikey ${env.SEPAY_WEBHOOK_API_KEY}`)
      .send({
        id: Date.now() + 1,
        gateway: "MBBank",
        code: overstayExit.body.paymentCode,
        transferType: "in",
        transferAmount: overstayExit.body.overstayFee,
      });
    expect(penaltyWebhook.status).toBe(200);
    expect(penaltyWebhook.body.outcome).toBe("penalty_paid_auto_open");

    const claim = await request(app)
      .post("/api/gate/commands/claim")
      .set("x-vision-api-key", env.VISION_API_KEY)
      .send({ gateId: "gate-test-01" });
    expect(claim.status).toBe(200);
    expect(claim.body.command.command).toBe("OPEN");
  });
});
